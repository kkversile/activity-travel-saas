const { createServer } = require('node:http');
const { createHmac, randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');

const siteBase = 'http://127.0.0.1:3311/voya-new';
const secret = 'fixture-only-razorpay-secret';
const hook = 'fixture-only-webhook-secret';
const orders = new Map();
const payments = new Map();
const refunds = new Map();
const published = [];
const mail = new Map();
const ids = (prefix) => prefix + randomBytes(8).toString('hex');
const hmac = (value, key) => createHmac('sha256', key).update(value).digest('hex');

const program = createServer(async (req, res) => {
  const response = (status, payload) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(payload)); };
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
    const path = url.pathname;
    if (path.startsWith('/razorpay') && req.headers.authorization !== 'Basic ' + Buffer.from('rzp_test_fixture:' + secret).toString('base64')) return response(401, {});
    if (path === '/razorpay/v1/orders') {
      if (req.method === 'GET') return response(200, { items: [...orders.values()] });
      const row = { id: ids('order_'), amount: body.amount, currency: body.currency, receipt: body.receipt };
      orders.set(row.id, row);
      return response(201, row);
    }
    if (/^\/razorpay\/v1\/orders\/[^/]+\/payments$/.test(path)) {
      const orderId = path.split('/')[4];
      return response(200, { items: [...payments.values()].filter(payment => payment.order_id === orderId) });
    }
    if (/^\/razorpay\/v1\/payments\/[^/]+$/.test(path)) {
      const payment = payments.get(path.split('/').at(-1));
      return response(payment ? 200 : 404, payment ?? {});
    }
    if (path.endsWith('/refunds')) return response(200, { items: refunds.get(path.split('/')[4]) ?? [] });
    if (path.endsWith('/refund')) {
      const paymentId = path.split('/')[4];
      assert.equal(req.headers['x-refund-idempotency'], body.receipt);
      const list = refunds.get(paymentId) ?? [];
      const refund = list.find(row => row.receipt === body.receipt) || { id: ids('rfnd_'), receipt: body.receipt, amount: body.amount, status: 'processed' };
      if (!list.includes(refund)) list.push(refund);
      refunds.set(paymentId, list);
      return response(200, refund);
    }
    if (path === '/test/mail') {
      if (req.method === 'POST') {
        assert(body.to.endsWith('@example.invalid'));
        assert(body.text.includes(siteBase + '/manage-booking#'));
        const deliveries = mail.get(body.orderId) || [];
        deliveries.push(body);
        mail.set(body.orderId, deliveries);
        return response(200, { delivered: true });
      }
      return response(200, mail.get(url.searchParams.get('order')) || []);
    }
    if (path === '/test/capture' && req.method === 'POST') {
      const order = orders.get(body.order);
      assert(order);
      const payment = { id: ids('pay_'), order_id: order.id, amount: order.amount + (body.amountAdjustment || 0),
        currency: order.currency, status: 'captured', amount_refunded: body.amountRefunded ?? 0 };
      payments.set(payment.id, payment);
      const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: payment } } });
      return response(200, { razorpay_payment_id: payment.id, razorpay_signature: hmac(order.id + '|' + payment.id, secret),
        webhook: raw, webhookSignature: hmac(raw, hook) });
    }
    if (path === '/social/authorize') {
      const redirect = new URL(url.searchParams.get('redirect_uri'));
      assert(redirect.href.startsWith(siteBase + '/api/vendor/social/oauth/'));
      redirect.searchParams.set('state', url.searchParams.get('state'));
      redirect.searchParams.set('code', 'fixture-code');
      res.writeHead(303, { Location: redirect.href });
      res.end();
      return;
    }
    if (path === '/social/targets') {
      assert.equal(body.code, 'fixture-code');
      return response(200, [{ id: 'test_' + body.provider, name: 'QA ' + body.provider, credentials: { access: 'fixture-provider-token' } }]);
    }
    if (path === '/social/caption') return response(200, { caption: 'Explore ' + body.activity + ' on your next day out.' });
    if (path === '/test/refund-list') return response(200, refunds.get(url.searchParams.get('payment')) ?? []);
    if (path === '/social/publish') {
      assert.equal(req.headers.authorization, 'Bearer fixture-provider-token');
      const result = { ...body, id: ids('post_') };
      published.push(result);
      return response(200, { id: result.id });
    }
    if (path === '/test/posted') return response(200, published);
    return response(404, { error: 'Unrecognized fixture resource' });
  } catch {
    return response(400, { error: 'Fixture request failed' });
  }
});
program.listen(4767, '127.0.0.1', () => console.log('Voya New fixtures on loopback 4767'));
