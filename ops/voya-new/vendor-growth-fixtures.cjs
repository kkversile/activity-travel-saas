const { createServer } = require('node:http');
const { createHash, createHmac, randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');

const siteBase = 'http://127.0.0.1:3311/voya-new';
const secret = 'fixture-only-razorpay-secret';
const hook = 'fixture-only-webhook-secret';
const orders = new Map();
const payments = new Map();
const refunds = new Map();
const dns = new Map();
const cashfree = new Map();
const payu = new Map();
const merchantId = () => BigInt('0x' + randomBytes(8).toString('hex')).toString();
const sha512 = fields => createHash('sha512').update(fields.join('|')).digest('hex');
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
    const rawBody = Buffer.concat(chunks).toString();
    const body = !rawBody ? {} : req.headers['content-type'] === 'application/x-www-form-urlencoded' ?
      Object.fromEntries(new URLSearchParams(rawBody)) : JSON.parse(rawBody);
    const path = url.pathname;
    if (path === '/web-fixture/dns') {
      if (req.method === 'POST') {
        dns.set(body.domain, body.records);
        return response(200, {});
      }
      return response(200, dns.get(url.searchParams.get('domain')) ?? [[],[]]);
    }
    if (path.startsWith('/web-fixture/google/')) return response(200, {name:'QA Munnar place', rating:4.6, count:212});
    if (path === '/web-fixture/suggest') return response(200, {description:'Book a guided sunrise trek in Munnar.', ai:true});
    if (path.startsWith('/cashfree/pg/')) {
      if (req.headers['x-client-id'] !== 'cashfree_fixture' || req.headers['x-client-secret'] !== 'fixture-cashfree-secret') return response(401, {});
      assert.equal(req.headers['x-api-version'], '2026-01-01');
      if (path === '/cashfree/pg/orders' && req.method === 'POST') {
        assert.equal(req.headers['x-idempotency-key'], body.order_id);
        assert.match(body.customer_details.customer_phone, /^9[0-9]{9}$/);
        const row = { ...body, payment_session_id: 'session_' + body.order_id, payments: [], refunds: [] };
        cashfree.set(row.order_id, row);
        return response(200, row);
      }
      const [,id, operation] = path.match(/^\/cashfree\/pg\/orders\/([^/]+)(?:\/(payments|refunds))?$/) || [];
      const row = cashfree.get(id);
      if (!row) return response(404, { code: 'order_not_found' });
      if (operation === 'payments') return response(200, row.payments);
      if (operation === 'refunds') {
        if (req.method === 'GET') return response(200, row.refunds);
        assert.match(req.headers['x-idempotency-key'], /^[0-9a-f-]{36}$/);
        assert.equal(req.headers['x-idempotency-key'].replace(/-/g, ''), body.refund_id);
        assert.equal(body.refund_note, 'SUCCESS');
        assert(!row.refunds.some(refund => refund.refund_id === body.refund_id));
        const refund = { ...body, cf_refund_id: merchantId(), cf_payment_id: row.payments[0].cf_payment_id, refund_status: 'SUCCESS' };
        row.refunds.push(refund);
        return response(200, refund);
      }
    }
    if (path === '/payu/merchant/postservice.php') {
      if (body.key !== 'payu_fixture' || body.hash !== sha512([body.key, body.command, body.var1, 'fixture-payu-salt'])) return response(200, {status: 0});
      if (body.command === 'verify_payment') return response(200, { status: 1,
        transaction_details: { [body.var1]: payu.get(body.var1)?.payment ?? { status: 'Not Found' } } });
      const row = [...payu.values()].find(item => item.payment.mihpayid === body.var1);
      assert(row);
      if (body.command === 'check_action_status') return response(200, { status: 1,
        transaction_details: { [body.var1]: Object.fromEntries(row.refunds.map(refund => [refund.request_id, refund])) } });
      if (body.command === 'cancel_refund_transaction') {
        assert.match(body.var2, /^[a-zA-Z0-9]{1,23}$/);
        assert(!row.refunds.some(refund => refund.token === body.var2));
        const request_id = merchantId();
        row.refunds.push({ request_id, token: body.var2, amt: body.var3, action: 'refund', status: 'success' });
        return response(200, { status: 1, request_id });
      }
    }
    if (path === '/test/cashfree/capture') {
      const row = cashfree.get(body.order);
      assert(row);
      row.payments.push({ order_id: body.order, cf_payment_id: merchantId(), payment_status: 'SUCCESS',
        payment_amount: row.order_amount, payment_currency: 'INR' });
      return response(200, {});
    }
    if (path === '/test/payu/capture') {
      const fields = body.fields;
      const salt = 'fixture-payu-salt';
      assert.equal(fields.hash, sha512([fields.key, fields.txnid, fields.amount, fields.productinfo, fields.firstname,
        fields.email, ...Array(10).fill(''), salt]));
      payu.set(fields.txnid, { refunds: [], payment: { mihpayid: merchantId(), txnid: fields.txnid,
        amt: fields.amount, net_amount_debit: fields.amount, status: 'success', unmappedstatus: 'captured' } });
      const result = { ...fields, status: 'success' };
      result.hash = sha512([salt, result.status, ...Array(10).fill(''), result.email, result.firstname, result.productinfo, result.amount, result.txnid, result.key]);
      return response(200, result);
    }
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
