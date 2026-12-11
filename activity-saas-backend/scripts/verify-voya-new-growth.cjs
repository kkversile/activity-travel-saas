// Run with the dedicated Voya New acceptance database and loopback provider fixtures.
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { encryptSecret } = require('../dist/common/secret-crypto');
const { newStaffAuthenticator, staffTotp } = require('../dist/auth/staff-totp');

const target = new URL(process.env.DATABASE_URL);
assert.equal(target.host, '127.0.0.1:55437');
assert.equal(target.pathname, '/voya_new_local');
const db = new PrismaClient();
const base = 'http://127.0.0.1:3311/voya-new/api';
const fixture = 'http://127.0.0.1:4767';
const createdStaff = [];
const tag = Date.now().toString(36);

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
async function loginStaff(staffRole) {
  const password = randomBytes(24).toString('base64url');
  const secret = newStaffAuthenticator();
  const email = 'qa-growth-' + randomUUID() + '@example.invalid';
  const row = await db.user.create({ data: { email, fullName: 'QA ' + staffRole, role: 'ADMIN', staffRole,
    passwordHash: await bcrypt.hash(password, 12), authenticator: { create: { secret: encryptSecret(secret), lastCounter: 0 } } } });
  createdStaff.push(row.id);
  const { staffChallenge } = await api('/auth/login', { body: { email, password } });
  const code = staffTotp(secret, Math.floor(Date.now() / 30000));
  return (await api('/auth/staff/verify', { body: { challengeId: staffChallenge.id, code } })).accessToken;
}
async function waitUntil(check, label, timeout = 60000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
  throw new Error(label);
}

async function website(token, tenantId) {
  const settings = await api('/vendor/website', { token });
  const product = await db.product.findFirstOrThrow({ where: { tenantId, status: 'LIVE', currentRevision: { productName: { startsWith: 'QA Munnar museum visit with transfers' } } },
    orderBy: { createdAt: 'desc' }, select: { id: true, currentRevision: { select: { productName: true } } } });
  const siteSlug = 'qa-growth-' + tag;
  const draft = { slug: siteSlug, title: 'QA Storefront', template: 'Classic', colour: '#0d5e55', tagline: 'QA activities',
    about: 'Synthetic acceptance site.', description: '', productIds: [product.id], version: settings.version };
  const saved = await api('/vendor/website', { token, method: 'PATCH', body: draft });
  assert.equal(saved.draft.slug, siteSlug);
  const gateway = await api('/vendor/website/gateway', { token, body: { keyId: 'rzp_test_fixture', secret: 'fixture-only-razorpay-secret',
    webhookSecret: 'fixture-only-webhook-secret' } });
  assert.equal(gateway.gateway.mode, 'TEST');
  assert(!JSON.stringify(gateway).includes('fixture-only'));
  await api('/vendor/website/publish', { token, body: { ...draft, version: saved.version } });
  const publicRoute = '/storefront/sites/' + siteSlug;
  assert.equal((await api(publicRoute)).products[0].id, product.id);
  await api(publicRoute + '/products/' + randomUUID() + '/departures?date=2026-12-15', { status: 404 });
  const route = publicRoute + '/products/' + product.id;
  const dates = await db.serviceSession.findMany({ where: { serviceDate: { gte: new Date(Date.now() + 86400_000) },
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
    guestRestrictionsAcknowledged: true, pickupDetails: { address: 'QA Hotel', landmark: 'Gate', phone: '+919000000001' } };
  const quoted = await api(route + '/quote', { body: selection });
  assert(quoted.amount > 0);
  const answer = question => question.type === 'NUMBER' ? 42 : question.type === 'BOOLEAN' ? true :
    question.type === 'SELECT' ? question.options[0] : question.code === 'mobile' ? '+919000000001' : 'QA Website Guest';
  selection.bookingAnswers = Object.fromEntries(quoted.questions.filter(item => !item.appliesPerTraveller).map(item => [item.code, answer(item)]));
  selection.travellers[0].answers = Object.fromEntries(quoted.questions.filter(item => item.appliesPerTraveller).map(item => [item.code, answer(item)]));
  const checkout = { ...selection, customerName: 'QA Website Guest', customerEmail: 'qa-growth@example.invalid',
    expectedContext: quoted.context, acceptPolicy: true, attempt: randomUUID() };
  const order = await api(route + '/checkout', { body: checkout });
  const replay = await api(route + '/checkout', { body: checkout });
  assert.equal(order.id, replay.id);
  await api('/storefront/checkout/' + order.id, { status: 404 });
  const receipt = (await fetch(fixture + '/test/capture', { method: 'POST', body: JSON.stringify({ order: order.providerOrderId }) })).json();
  const captured = await receipt;
  const statusHeaders = { 'X-Checkout-Token': order.statusToken };
  const proof = { providerPaymentId: captured.razorpay_payment_id, signature: captured.razorpay_signature };
  await api('/storefront/checkout/' + order.id + '/verify', { headers: statusHeaders, body: { ...proof, signature: '0'.repeat(64) }, status: 401 });
  const confirmed = await api('/storefront/checkout/' + order.id + '/verify', { headers: statusHeaders, body: proof });
  assert.equal(confirmed.status, 'CONFIRMED');
  const replayHook = gateway.gateway.webhookUrl.replace('http://127.0.0.1:3311/voya-new/api', '');
  await api(replayHook, { headers: { 'X-Razorpay-Signature': captured.webhookSignature }, body: captured.webhook });
  const savedOrder = await db.vendorWebsiteOrder.findUniqueOrThrow({ where: { id: order.id },
    include: { booking: { include: { economicsSnapshot: true, inventoryAllocations: true, fulfilment: true, financialEvents: true } } } });
  assert.equal(savedOrder.booking.channel, 'VENDOR_WEBSITE');
  assert.equal(savedOrder.booking.inventoryAllocations.length, 1);
  assert.equal(savedOrder.booking.financialEvents.length, 0);
  assert.equal(savedOrder.booking.economicsSnapshot.voyaRevenue.toNumber(), 0);
  assert(savedOrder.booking.fulfilment);
  console.log('Guest website published, paid checkout confirmed once, inventory allocated and voucher workflow queued. No Voya settlement was created.');
  const laterQuote = await api(route + '/quote', { body: selection });
  const late = await api(route + '/checkout', { body: { ...checkout, expectedContext: laterQuote.context, attempt: randomUUID() } });
  await db.vendorWebsiteOrder.update({ where: { id: late.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const lateProof = await (await fetch(fixture + '/test/capture', { method: 'POST', body: JSON.stringify({ order: late.providerOrderId }) })).json();
  await api(replayHook, { headers: { 'X-Razorpay-Signature': lateProof.webhookSignature }, body: lateProof.webhook });
  await waitUntil(async () => (await db.vendorWebsiteOrder.findUniqueOrThrow({ where: { id: late.id } })).status === 'REFUNDED', 'Late capture was not refunded');
  assert.equal((await db.vendorWebsiteOrder.findUniqueOrThrow({ where: { id: late.id } })).bookingId, null);
  console.log('Late capture was refunded by the payment worker without allocating a booking.');
  const manualQuote = await api(route + '/quote', { body: selection });
  const manual = await api(route + '/checkout', { body: { ...checkout, expectedContext: manualQuote.context, attempt: randomUUID() } });
  const manualProof = await (await fetch(fixture + '/test/capture', { method: 'POST',
    body: JSON.stringify({ order: manual.providerOrderId, amountRefunded: 100 }) })).json();
  await api(replayHook, { headers: { 'X-Razorpay-Signature': manualProof.webhookSignature }, body: manualProof.webhook });
  const review = await db.vendorWebsiteOrder.findUniqueOrThrow({ where: { id: manual.id } });
  assert.equal(review.status, 'REFUND_REVIEW');
  assert.equal(review.bookingId, null);
  console.log('A captured payment already partially refunded by the merchant was flagged for review without creating a booking.');
  return { bookingCode: confirmed.booking.bookingCode, siteSlug, productTitle: product.currentRevision.productName, day };
}

async function social(token) {
  const channels = ['FACEBOOK', 'INSTAGRAM', 'GOOGLE_BUSINESS', 'YOUTUBE'];
  const accounts = {};
  for (const provider of channels) {
    const { url } = await api('/vendor/social/oauth/' + provider, { token, body: {} });
    const consent = await fetch(url, { redirect: 'manual' });
    assert.equal(consent.status, 303);
    const response = await fetch(consent.headers.get('location'), { redirect: 'manual' });
    assert.equal(response.status, 303);
    const state = new URL(response.headers.get('location')).hash.split('=')[1];
    assert(state, provider + ' fixture authorization callback did not return a selection');
    const selection = await api('/vendor/social/oauth-selection?state=' + state, { token });
    assert.equal(selection.provider, provider);
    assert.equal(selection.targets.length, 1);
    const body = { state, externalId: selection.targets[0].id };
    accounts[provider] = await api('/vendor/social/connections', { token, body });
    await api('/vendor/social/connections', { token, body, status: 404 });
  }
  assert(!JSON.stringify(await api('/vendor/social', { token })).includes('fixture-provider-token'));
  const prepared = [];
  for (const [targets, bytes, mime] of [
    [['FACEBOOK', 'GOOGLE_BUSINESS'], null, null],
    [['INSTAGRAM'], Buffer.from([255, 216, 255, 217]), 'image/jpeg'],
    [['YOUTUBE'], Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 109, 112, 52, 50]), 'video/mp4'],
  ]) {
    let mediaAssetId;
    if (bytes) {
      const data = new FormData();
      data.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), mime === 'image/jpeg' ? 'qa.jpg' : 'qa.mp4');
      mediaAssetId = (await api('/vendor/social/attachments', { token, body: data })).id;
    }
    const draft = await api('/vendor/social/posts', { token, body: { caption: 'QA scheduled social post ' + tag, mediaAssetId } });
    const body = { scheduledAt: new Date(Date.now() + 60_000).toISOString(), connectionIds: targets.map(provider => accounts[provider].id) };
    const scheduled = await api('/vendor/social/posts/' + draft.id + '/schedule', { token, body });
    assert.equal(scheduled.deliveries.length, targets.length);
    await api('/vendor/social/posts/' + draft.id + '/schedule', { token, body, status: 409 });
    prepared.push(draft.id);
  }
  await db.vendorSocialDelivery.updateMany({ where: { postId: { in: prepared } }, data: { nextAttempt: new Date(Date.now() - 1000) } });
  await waitUntil(async () => await db.vendorSocialDelivery.count({ where: { postId: { in: prepared }, status: 'POSTED' } }) === 4, 'Social deliveries did not post');
  const deliveries = (await (await fetch(fixture + '/test/posted')).json()).filter(row => row.caption.endsWith(tag));
  assert.equal(deliveries.length, 4);
  console.log('All four OAuth connections and scheduled provider deliveries completed through the isolated fixture.');
}

async function support(vendor, bookingCode) {
  const staff = await loginStaff('SUPPLY');
  const qc = await loginStaff('QC');
  const ticket = await api('/vendor/support/tickets', { token: vendor, body: { topic: 'BOOKING', subject: 'QA support ' + tag,
    body: 'Please check my direct booking.', bookingCode } });
  assert.equal(ticket.status, 'OPEN');
  assert(ticket.bookingId);
  await api('/admin/support/tickets/' + ticket.id, { token: qc, status: 403 });
  const first = await api('/admin/support/tickets/' + ticket.id, { token: staff, method: 'PATCH',
    body: { body: 'I checked the booking.', status: 'WAITING_VENDOR' } });
  assert.equal(first.status, 'WAITING_VENDOR');
  await api('/admin/support/tickets/' + ticket.id, { token: staff, method: 'PATCH', body: { status: 'RESOLVED' } });
  const archived = await api('/vendor/support/tickets?status=RESOLVED', { token: vendor });
  assert(archived.some(row => row.id === ticket.id));
  const reopened = await api('/vendor/support/tickets/' + ticket.id + '/replies', { token: vendor, body: { body: 'One more question.' } });
  assert.equal(reopened.status, 'OPEN');
  assert.equal(reopened.messages.length, 3);
  assert.equal(reopened.messages[1].fromStaff, true);
  console.log('Vendor ticket linked to the booking, restricted from QC, answered, resolved, shown in history and reopened.');
}

async function main() {
  const auth = await api('/auth/login', { body: { email: 'vendor@voya.demo', password: process.env.DEMO_PASSWORD } });
  assert(auth.accessToken);
  const site = await website(auth.accessToken, auth.user.tenantId);
  await social(auth.accessToken);
  await support(auth.accessToken, site.bookingCode);
  if (process.env.VOYA_GROWTH_QA_RESULT) require('node:fs').writeFileSync(process.env.VOYA_GROWTH_QA_RESULT, JSON.stringify(site));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (createdStaff.length) await db.user.updateMany({ where: { id: { in: createdStaff } }, data: { active: false } });
  await db.$disconnect();
});
