// Run with the dedicated Voya New acceptance database and loopback provider fixtures.
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const target = new URL(process.env.DATABASE_URL);
assert.equal(target.host, '127.0.0.1:55437');
assert.equal(target.pathname, '/voya_new_local');
const db = new PrismaClient();
const base = 'http://127.0.0.1:3311/voya-new/api';
const fixture = 'http://127.0.0.1:4767';
const tag = Date.now().toString(36);
const provider = process.argv[2] ?? 'RAZORPAY';
assert(['RAZORPAY','CASHFREE','PAYU'].includes(provider));

async function api(path, options = {}) {
  const { token, body, method = body ? 'POST' : 'GET', status, headers = {} } = options;
  const result = await fetch(base + path, { method,
    headers: { ...(body && !(body instanceof FormData) && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }), ...headers },
    ...(body && { body: body instanceof FormData || typeof body === 'string' ? body : JSON.stringify(body) }),
  });
  const payload = await result.json();
  if (status) assert.equal(result.status, status, path + ' ' + JSON.stringify(payload));
  else assert(result.ok, path + ' ' + result.status + ' ' + JSON.stringify(payload));
  return payload;
}
async function waitUntil(check, label, timeout = 60000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw new Error(label);
}


async function check() {
  const {accessToken: token} = await api('/auth/login',{body:{email:'vendor@voya.demo',password:process.env.DEMO_PASSWORD}});
  const settings = await api('/vendor/website',{token});
  const product = settings.products.find(row => row.name === 'Sunrise Trek to Top Station');
  assert(product?.price > 0);
  const siteSlug = 'mountain-' + tag;
  const draft = { slug: siteSlug, title: 'Munnar sunrise treks', template: 'Adventure', colour: '#0d5e55',
    tagline: 'Sunrise treks and guided walks in Munnar', about: 'Blue Mountain Adventures · Munnar',
    description: 'Book a guided sunrise trek.', contact: 'Munnar, Kerala', faq: 'Bring water and walking shoes.',
    policies: 'Review the cancellation terms for your departure.', phone: '+919000000002', whatsapp: true, google: true, placeId: 'qa_munnar',
    logo: 'data:image/png;base64,' + (await sharp({create:{width:8,height:8,channels:3,background:'#0d5e55'}}).png().toBuffer()).toString('base64'),
    productIds: [product.id], version: settings.version };
  const suggestion = await api('/vendor/website/suggest', { token, body: { productIds: draft.productIds } });
  assert.equal(suggestion.ai,true);
  assert(suggestion.description.length > 0 && suggestion.description.length <= 160);
  assert.equal((await api('/vendor/website/address?slug=admin', {token})).available, false);
  await api('/vendor/website', {token,method:'PATCH',body:{...draft,logo:'data:image/webp;base64,AAAA'},status:400});
  const saved = await api('/vendor/website', { token, method: 'PATCH', body: draft });
  assert.equal(saved.draft.slug, siteSlug);
  const credentials = {
    RAZORPAY: { keyId: 'rzp_test_fixture', secret: 'fixture-only-razorpay-secret', webhookSecret: 'fixture-only-webhook-secret' },
    CASHFREE: { keyId: 'cashfree_fixture', secret: 'fixture-cashfree-secret' },
    PAYU: { keyId: 'payu_fixture', secret: 'fixture-payu-salt' },
  }[provider];
  const gateway = await api('/vendor/website/gateway', { token, body: { ...credentials, provider, mode: 'TEST' } });
  assert.equal(gateway.gateway.provider, provider);
  assert.equal(gateway.gateway.mode, 'TEST');
  assert(!JSON.stringify(gateway).includes('fixture-only'));
  let published = await api('/vendor/website/publish', { token, body: { ...draft, version: saved.version } });
  const publicRoute = '/storefront/sites/' + siteSlug;
  assert.equal((await api(publicRoute)).products[0].id, product.id);
  await api(publicRoute + '/products/' + randomUUID() + '/departures?date=2026-12-15', { status: 404 });
  const route = publicRoute + '/products/' + product.id;

  const live = await api(publicRoute);
  assert.equal(live.faq,draft.faq);
  assert.equal(live.phone,draft.phone);
  assert.match(live.logo,/^data:image\/webp;base64,/);
  assert.equal((await api(publicRoute + '/google')).rating,4.6);
  if (settings.root) {
    const domain = 'www.' + siteSlug + '.example.com';
    const endpoint = '/storefront/domain?domain=' + domain;
    await api('/vendor/website/domain', {token,body:{domain}});
    const pending = await api('/vendor/website', {token});
    assert.equal(pending.domainVerified,false);
    await api(endpoint,{status:404});
    const createDns = async tokenValue => fetch(fixture + '/web-fixture/dns',{
      method:'POST',body:JSON.stringify({domain,records:[['sites.'+settings.root+'.'],[[tokenValue]]]})
    });
    assert((await createDns('wrong-token')).ok);
    assert.equal((await api('/vendor/website/domain',{token,body:{domain}})).domainVerified,false);
    assert((await createDns(pending.domainToken)).ok);
    assert.equal((await api('/vendor/website/domain',{token,body:{domain}})).domainVerified,true);
    assert.equal((await api(endpoint)).slug,siteSlug);
    assert.equal((await api('/storefront/domain?domain='+siteSlug+'.'+settings.root)).slug,siteSlug);
    assert.equal((await api('/storefront/domain?domain=www.unlisted.example.com',{status:404})).statusCode,404);
    const response = await fetch(base + '/storefront/page?domain=' + domain);
    assert(response.ok);
    const html = await response.text();
    assert(html.includes('<title>'+draft.title+'</title>') && html.includes('https://'+domain));
    assert.match(response.headers.get('content-security-policy'),/test\.payu\.in/);
    await api('/vendor/website/domain',{token,body:{domain:''}});
    await api(endpoint,{status:404});
    console.log('DNS ownership, approved hosts, crawler metadata, logo, Google and AI passed.');
  }
  const visitor = randomUUID();
  for(let i=0;i<2;i++) await api(publicRoute+'/visits',{body:{visitor,source:'instagram'}});
  const next = await api('/vendor/website',{token,method:'PATCH',body:{...draft,tagline:'Unpublished',version:published.version}});
  assert.equal((await api(publicRoute)).tagline,draft.tagline);
  assert.equal(next.stats.visitors,(settings.stats?.visitors || 0)+1);
  await api('/vendor/website/publish',{token,body:draft,status:409});
  await api('/vendor/website/unpublish',{token,body:{}});
  await api(publicRoute,{status:404});
  const current = await api('/vendor/website',{token});
  await api('/vendor/website/publish',{token,body:{...draft,version:current.version}});
  console.log('Draft isolation, publication, address validation, duplicate visits and unpublish passed.');
  const dates = await db.serviceSession.findMany({ where: { serviceDate: { gte: new Date(Date.now() + 2 * 86400_000) },
    status: 'OPEN', scheduleTemplate: { variant: { productId: product.id } } },
    distinct: ['serviceDate'], orderBy: { serviceDate: 'asc' }, take: 15, select: { serviceDate: true } });
  let options, day;
  for (const row of dates) {
    day = row.serviceDate.toISOString().slice(0, 10);
    options = await api(route + '/departures?date=' + day);
    if (options.length) break;
  }
  assert(options?.length, 'No QA departure available');
  const slot = options[0];
  const selection = { ratePlanId: slot.ratePlanId, sessionId: slot.id,
    travellers: [{ travellerType: 'ADULT', quantity: 1, fullName: 'QA Website Guest', age: 34, isLead: true }],
    guestRestrictionsAcknowledged: true };
  const quoted = await api(route + '/quote', {body: selection});
  const answer = question => question.type === 'NUMBER' ? 42 : question.type === 'BOOLEAN' ? true :
    question.type === 'SELECT' ? question.options[0] : question.code === 'mobile' ? '+919000000001' : 'QA Website Guest';
  selection.bookingAnswers = Object.fromEntries(quoted.questions.filter(item => !item.appliesPerTraveller).map(item => [item.code, answer(item)]));
  selection.travellers[0].answers = Object.fromEntries(quoted.questions.filter(item => item.appliesPerTraveller).map(item => [item.code, answer(item)]));
  const checkout = { ...selection, customerName: 'QA Website Guest', customerEmail: 'qa-growth@example.invalid',
    expectedContext: quoted.context, acceptPolicy: true, ...(provider !== 'RAZORPAY' && { paymentPhone: '9000000123' }), attempt: randomUUID() };
  const order = await api(route + '/checkout', { body: checkout });
  const replay = await api(route + '/checkout', { body: checkout });
  assert.equal(order.id, replay.id);
  await api('/storefront/checkout/' + order.id, { status: 404 });
  const statusHeaders = { 'X-Checkout-Token': order.statusToken };
  if (provider === 'RAZORPAY') {
  const receipt = (await fetch(fixture + '/test/capture', { method: 'POST', body: JSON.stringify({ order: order.providerOrderId }) })).json();
  const captured = await receipt;
  const proof = { providerPaymentId: captured.razorpay_payment_id, signature: captured.razorpay_signature };
  await api('/storefront/checkout/' + order.id + '/verify', { headers: statusHeaders, body: { ...proof, signature: '0'.repeat(64) }, status: 401 });
  const confirmed = await api('/storefront/checkout/' + order.id + '/verify', { headers: statusHeaders, body: proof });
  assert.equal(confirmed.status, 'CONFIRMED');
  const replayHook = gateway.gateway.webhookUrl.replace('http://127.0.0.1:3311/voya-new/api', '');
  await api(replayHook, { headers: { 'X-Razorpay-Signature': captured.webhookSignature }, body: captured.webhook });
  } else if (provider === 'CASHFREE') {
    assert(order.paymentSession);
    const captured = await fetch(fixture + '/test/cashfree/capture', {
      method: 'POST', body: JSON.stringify({order: order.providerOrderId}),
    });
    assert(captured.ok);
  } else {
    const captured = await fetch(fixture + '/test/payu/capture', {method:'POST', body:JSON.stringify(order.payu)});
    assert(captured.ok);
    const fields = await captured.json();
    const callback = async body => fetch(order.payu.fields.surl, {
      method: 'POST', headers: {'Content-Type':'application/x-www-form-urlencoded'}, body: new URLSearchParams(body),
    });
    assert.equal((await callback({...fields, hash:'0'.repeat(128)})).status,401);
    assert.equal((await callback(fields)).status,200);
    assert.equal((await callback(fields)).status,200);
  }
  await waitUntil(async () => {
    const status = await api('/storefront/checkout/' + order.id + '/refresh', {headers:statusHeaders,body:{}});
    return status.status === 'CONFIRMED';
  }, 'Payment did not confirm');
  const savedOrder = await db.vendorWebsiteOrder.findUniqueOrThrow({ where: { id: order.id },
    include: { booking: { include: { economicsSnapshot: true, operationalSnapshot: true, inventoryAllocations: true, fulfilment: true, financialEvents: true } } } });
  assert.equal(savedOrder.booking.channel, 'VENDOR_WEBSITE');

  assert.equal(savedOrder.booking.inventoryAllocations.length,1);
  assert.equal(savedOrder.booking.economicsSnapshot.voyaRevenue.toNumber(),0);
  const paid = await api('/vendor/website',{token});
  assert.equal(paid.stats.bookings,(settings.stats?.bookings || 0)+1);
  console.log('Quote, hold, payment, signature rejection, replay, inventory and zero commission passed.');
  // The refund must still use the merchant that captured the payment after disconnecting it.
  await api('/vendor/website/gateway/disconnect',{token,body:{}});
  const manage = '/storefront/checkout/' + order.id + '/cancellation';
  const preview = await api(manage,{headers:statusHeaders});
  assert(preview.eligible && Number(preview.refundEntitlement) > 0);
  await api(manage,{headers:statusHeaders,body:{expectedFingerprint:preview.cancellationFingerprint}});
  await waitUntil(async () => (await api('/storefront/checkout/' + order.id,{headers:statusHeaders})).cancellation.financialState === 'REFUNDED','Refund pending',90000);
  const after = await api('/vendor/website',{token});
  assert.equal(Math.round((paid.stats.receipts-after.stats.receipts)*100),Math.round(Number(preview.refundEntitlement)*100));
  console.log('Cancellation, refund, and net receipts passed.',provider,siteSlug);
}
check().catch(e=>{ console.error(e); process.exitCode=1; }).finally(()=>db.$disconnect());
