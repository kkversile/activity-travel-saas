// Run with the dedicated Voya New acceptance database and loopback provider fixtures.
const assert = require('node:assert/strict');
const { createHash, randomUUID, randomBytes } = require('node:crypto');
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
const createdBenchmarks = [];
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

const guestPath = '/storefront/manage-booking';
async function guestLink(orderId, code) {
  let mails;
  await waitUntil(async () => {
    mails = await (await fetch(fixture + '/test/mail?order=' + orderId)).json();
    return mails.length;
  }, 'The confirmation email did not arrive');
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'qa-growth@example.invalid');
  assert(mails[0].subject.includes(code));
  const url = new URL(mails[0].text.split('\n').find(line => line.startsWith('http')));
  assert.equal(url.pathname, '/voya-new/manage-booking');
  assert(!url.search);
  assert.match(url.hash, /^#[A-Za-z0-9_-]{43}$/);
  const key = url.hash.slice(1);
  await waitUntil(async () => Boolean((await db.vendorWebsiteManageLink.findUniqueOrThrow({ where: { orderId } })).deliveredAt), 'Email delivery was not recorded');
  const grant = await db.vendorWebsiteManageLink.findUniqueOrThrow({ where: { orderId } });
  assert.equal(grant.tokenHash, createHash('sha256').update(key).digest('hex'));
  assert.equal(grant.pendingToken, null);
  return { 'X-Booking-Manage-Token': key };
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
  let published = await api('/vendor/website/publish', { token, body: { ...draft, version: saved.version } });
  const publicRoute = '/storefront/sites/' + siteSlug;
  assert.equal((await api(publicRoute)).products[0].id, product.id);
  await api(publicRoute + '/products/' + randomUUID() + '/departures?date=2026-12-15', { status: 404 });
  const route = publicRoute + '/products/' + product.id;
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
    guestRestrictionsAcknowledged: true, pickupDetails: { address: 'QA Hotel', landmark: 'Gate', phone: '+919000000001', postalCode: '685612' } };
  const revenue = await loginStaff('REVENUE');
  const internal = { ratePlanId: slot.ratePlanId, serviceDate: day, units: 1, travellers: [{ travellerType: 'ADULT', quantity: 1 }] };
  const boosted = await api('/admin/commercial/quote', { token: revenue, body: { ...internal, channel: 'VOYA_AGENT' } });
  const retail = await api('/admin/commercial/quote', { token: revenue, body: { ...internal, channel: 'VOYA_WEB' } });
  assert(boosted.commissionBoostPoints > 0 && Number(boosted.agentBoostDiscount) > 0);
  assert.equal(boosted.supplier.vendorPayable, retail.supplier.vendorPayable);
  assert.equal(retail.agentBoostDiscount, '0.00');
  console.log('A dated boost lowers the agent quote while preserving the effective vendor payout across channel quotes.');
  const baseline = await api(route + '/quote', { body: selection });
  if (baseline.pickup?.pricedByPostalCode) {
    assert.equal(baseline.pickupOption, 'STANDARD');
    assert.equal(baseline.pickupFee, undefined);
    const distant = await api(route + '/quote', { body: { ...selection, pickupOption: 'STANDARD', pickupDetails: { ...selection.pickupDetails, postalCode: '685561' } } });
    assert.equal(distant.pickupOption, 'DISTANT');
    assert.equal(distant.pickupFee, '180.00');
    assert.equal(distant.amount, baseline.amount + 18000);
    assert.equal(distant.ticketAmount, baseline.ticketAmount);
    const unavailable = await api(route + '/quote', { body: { ...selection, pickupDetails: { ...selection.pickupDetails, postalCode: '689999' } } });
    assert.match(unavailable.pickupIssue, /Pickup is unavailable/);
  }
  const benchmark = await installBenchmark(product.id, slot.ratePlanId, tenantId, day);
  const blocked = await api('/vendor/website/publish', { token, body: {
    ...draft, tagline: 'This conflicting revision must not go live', version: published.version,
  }, status: 409 });
  const parity = blocked.message && typeof blocked.message === 'object' ? blocked.message : blocked;
  assert.equal(parity.code, 'WEBSITE_PRICE_PARITY');
  const conflict = parity.details.find(item => item.ratePlanId === slot.ratePlanId && item.channel.startsWith('MMT_QA_'));
  assert.equal(conflict.productId, product.id);
  assert.equal(conflict.channelPrice, '1050.00');
  assert(conflict.serviceDate >= day);
  assert(Number(conflict.websitePrice) < Number(conflict.channelPrice));
  assert.equal((await api(publicRoute)).tagline, draft.tagline);
  published = await api('/vendor/website', { token, method: 'PATCH', body: { ...draft, version: published.version } });
  const compared = await api(route + '/quote', { body: selection });
  assert.equal(compared.amount, 105000);
  assert(compared.amount > baseline.amount);
  await db.distributionChannel.update({ where: { id: benchmark }, data: { active: false } });
  await api('/vendor/website/publish', { token, body: { ...draft, version: published.version } });
  console.log('Publishing listed the conflicting rate, kept the live snapshot, allowed drafts and succeeded after the channel rate was disabled.');
  const standardQuote = await api(route + '/quote', { body: selection });
  assert.equal(standardQuote.amount, baseline.amount);
  assert.notEqual(standardQuote.context, compared.context);
  if (baseline.pickup?.pricedByPostalCode) selection.pickupDetails.postalCode = '685561';
  const quoted = await api(route + '/quote', { body: selection });
  console.log('Storefront observes comparable channel prices and refreshes the checkout quote when they change.');
  assert(quoted.amount > 0);
  const answer = question => question.type === 'NUMBER' ? 42 : question.type === 'BOOLEAN' ? true :
    question.type === 'SELECT' ? question.options[0] : question.code === 'mobile' ? '+919000000001' : 'QA Website Guest';
  selection.bookingAnswers = Object.fromEntries(quoted.questions.filter(item => !item.appliesPerTraveller).map(item => [item.code, answer(item)]));
  selection.travellers[0].answers = Object.fromEntries(quoted.questions.filter(item => item.appliesPerTraveller).map(item => [item.code, answer(item)]));
  const checkout = { ...selection, customerName: 'QA Website Guest', customerEmail: 'qa-growth@example.invalid',
    expectedContext: quoted.context, acceptPolicy: true, attempt: randomUUID() };
  if (baseline.pickup?.pricedByPostalCode) {
    assert.equal(quoted.amount, standardQuote.amount + 18000);
    await api(route + '/checkout', { body: { ...checkout, expectedContext: standardQuote.context }, status: 409 });
    const outsideZone = { ...checkout.pickupDetails, postalCode: '689999' };
    const blockedQuote = await api(route + '/quote', { body: { ...selection, pickupDetails: outsideZone } });
    await api(route + '/checkout', { body: { ...checkout, pickupDetails: outsideZone, expectedContext: blockedQuote.context }, status: 400 });
  }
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
    include: { booking: { include: { economicsSnapshot: true, operationalSnapshot: true, inventoryAllocations: true, fulfilment: true, financialEvents: true } } } });
  assert.equal(savedOrder.booking.channel, 'VENDOR_WEBSITE');
  if (baseline.pickup?.pricedByPostalCode) {
    const snapshot = savedOrder.booking.operationalSnapshot;
    assert.equal(snapshot.pickupSnapshot.supplied.postalCode, '685561');
    assert.equal(snapshot.pickupSnapshot.supplied.option, 'DISTANT');
    assert.deepEqual(snapshot.addOns.filter(row => row.id === 'distant-pickup').map(row => row.amount), ['180.00']);
    console.log('The website matched the address PIN, stopped a stale or unserved quote, and saved one distant pickup fee on capture.');
  }
  assert.equal(savedOrder.booking.inventoryAllocations.length, 1);
  assert.equal(savedOrder.booking.financialEvents.length, 0);
  assert.equal(savedOrder.booking.economicsSnapshot.voyaRevenue.toNumber(), 0);
  assert(savedOrder.booking.fulfilment);
  const managed = await guestLink(order.id, confirmed.booking.bookingCode);
  await api(guestPath, { status: 404 });
  await api(guestPath, { headers: { 'X-Booking-Manage-Token': order.statusToken }, status: 404 });
  await api(guestPath, { headers: { 'X-Booking-Manage-Token': randomBytes(32).toString('base64url') }, status: 404 });
  const status = await fetch(base + guestPath, { headers: managed });
  assert.equal(status.headers.get('cache-control'), 'no-store');
  const guestBooking = await status.json();
  assert.equal(guestBooking.bookingCode, confirmed.booking.bookingCode);
  assert.equal(guestBooking.productName, product.currentRevision.productName);
  assert(!JSON.stringify(guestBooking).includes('QA Website Guest'));
  const grant = await db.vendorWebsiteManageLink.findUniqueOrThrow({ where: { orderId: order.id } });
  await db.vendorWebsiteManageLink.update({ where: { orderId: order.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  await api(guestPath, { headers: managed, status: 404 });
  await db.vendorWebsiteManageLink.update({ where: { orderId: order.id }, data: { expiresAt: grant.expiresAt } });
  await waitUntil(async () => (await api(guestPath, { headers: managed })).voucherAvailable, 'Guest voucher did not become available', 90000);
  const pdf = await fetch(base + guestPath + '/voucher', { headers: managed });
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
  assert.equal((await fetch(base + guestPath + '/voucher')).status, 404);
  await api(replayHook, { headers: { 'X-Razorpay-Signature': captured.webhookSignature }, body: captured.webhook });
  assert.equal((await (await fetch(fixture + '/test/mail?order=' + order.id)).json()).length, 1);
  console.log('Paid confirmation issued one private email link. A valid grant opened the booking and voucher, and missing, unrelated and expired tokens were rejected.');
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
  await db.bookingSnapshot.update({ where: { bookingId: savedOrder.booking.id }, data: { cancellationPolicySnapshot: [
    { kind: 'THRESHOLD_REFUND', rules: [{ unit: 'hours', value: 1, refundPct: 50 }], finalRefundPct: 0 },
  ] } });
  const manage = '/storefront/checkout/' + order.id + '/cancellation';
  await api(manage, { status: 404 });
  const preview = await api(guestPath + '/cancellation', { headers: managed });
  assert(preview.eligible);
  assert.equal(Number(preview.refundEntitlement), order.amount / 200);
  await api(manage, { headers: statusHeaders, body: { expectedFingerprint: '0'.repeat(64) }, status: 409 });
  await Promise.all([1, 2].map(() => api(guestPath + '/cancellation', { headers: managed, body: { expectedFingerprint: preview.cancellationFingerprint } })));
  await waitUntil(async () => (await api('/storefront/checkout/' + order.id, { headers: statusHeaders })).cancellation?.financialState === 'REFUNDED', 'The partial guest refund did not settle');
  const refunds = await (await fetch(fixture + '/test/refund-list?payment=' + captured.razorpay_payment_id)).json();
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].amount, order.amount / 2);
  assert.equal((await api(guestPath, { headers: managed })).cancellation.financialState, 'REFUNDED');
  assert.equal((await fetch(base + guestPath + '/voucher', { headers: managed })).status, 404);
  const cancelled = await db.booking.findUniqueOrThrow({ where: { id: savedOrder.booking.id }, include: { inventoryAllocations: true, fulfilment: true, cancellation: true } });
  assert.equal(cancelled.cancellation.initiator, 'GUEST');
  assert.equal(cancelled.fulfilment.status, 'VOIDED');
  assert(cancelled.inventoryAllocations.every(row => row.status === 'RELEASED'));
  console.log('Guest cancelled with a frozen 50% policy. Razorpay received one refund and inventory and voucher were released.');
  const vendorQuote = await api(route + '/quote', { body: selection });
  const vendorOrder = await api(route + '/checkout', { body: { ...checkout, expectedContext: vendorQuote.context, attempt: randomUUID() } });
  const vendorReceipt = await (await fetch(fixture + '/test/capture', { method: 'POST', body: JSON.stringify({ order: vendorOrder.providerOrderId }) })).json();
  await api(replayHook, { headers: { 'X-Razorpay-Signature': vendorReceipt.webhookSignature }, body: vendorReceipt.webhook });
  const paid = await db.vendorWebsiteOrder.findUniqueOrThrow({ where: { id: vendorOrder.id } });
  assert(paid.bookingId);
  await api('/vendor/bookings/' + paid.bookingId + '/cancellation', { token, body: { reasonCategory: 'VENDOR_OPERATIONAL', reason: 'QA vendor cancellation.' } });
  await waitUntil(async () => (await db.refund.findFirst({ where: { bookingId: paid.bookingId } }))?.status === 'CONFIRMED', 'The vendor cancellation did not refund');
  assert.equal((await db.refund.findFirstOrThrow({ where: { bookingId: paid.bookingId } })).amount.mul(100).toNumber(), vendorOrder.amount);
  console.log('Vendor cancellation issued a full refund to the original payment.');
  const weatherQuote = await api(route + '/quote', { body: selection });
  const weatherOrder = await api(route + '/checkout', { body: { ...checkout, expectedContext: weatherQuote.context, attempt: randomUUID() } });
  const weatherReceipt = await (await fetch(fixture + '/test/capture', { method: 'POST', body: JSON.stringify({ order: weatherOrder.providerOrderId }) })).json();
  await api(replayHook, { headers: { 'X-Razorpay-Signature': weatherReceipt.webhookSignature }, body: weatherReceipt.webhook });
  const weatherBooking = await db.booking.findFirstOrThrow({ where: { websiteOrder: { id: weatherOrder.id } } });
  await db.bookingSnapshot.update({ where: { bookingId: weatherBooking.id }, data: { cancellationPolicySnapshot: [
    { kind: 'THRESHOLD_REFUND', rules: [], finalRefundPct: 0, weather: 'RESCHEDULE_OR_REFUND' },
  ] } });
  await api('/vendor/bookings/' + weatherBooking.id + '/cancellation', { token, body: {
    reasonCategory: 'WEATHER', reason: 'QA weather cancellation.', expectedBookingVersion: weatherBooking.version,
  } });
  const weatherHeaders = await guestLink(weatherOrder.id, weatherBooking.bookingCode);
  const weatherStatus = await api(guestPath, { headers: weatherHeaders });
  assert.equal(weatherStatus.status, 'WEATHER_RESCHEDULING');
  const weatherPath = guestPath + '/weather/' + weatherStatus.weather.id;
  await api(weatherPath, { headers: managed, status: 404 });
  await api(weatherPath, { status: 404 });
  const replacements = await api(weatherPath, { headers: weatherHeaders });
  assert(replacements.sessions.length);
  const replacement = replacements.sessions[0];
  const rescheduled = await api(weatherPath, { headers: weatherHeaders, body: { replacementId: replacement.id } });
  assert.equal(rescheduled.status, 'CONFIRMED');
  assert.equal(rescheduled.serviceDate, replacement.serviceDate);
  assert.equal((await db.booking.findUniqueOrThrow({ where: { id: weatherBooking.id } })).sessionId, replacement.id);
  const movedBooking = await db.booking.findUniqueOrThrow({ where: { id: weatherBooking.id } });
  await api('/vendor/bookings/' + weatherBooking.id + '/cancellation', { token, body: {
    reasonCategory: 'WEATHER', reason: 'QA second weather cancellation.', expectedBookingVersion: movedBooking.version,
  } });
  const secondOffer = (await api(guestPath, { headers: weatherHeaders })).weather;
  await api(guestPath + '/weather/' + secondOffer.id, { headers: weatherHeaders, body: {} });
  await waitUntil(async () => (await db.refund.findFirst({ where: { bookingId: weatherBooking.id } }))?.status === 'CONFIRMED', 'The weather choice did not refund');
  assert.equal((await db.refund.findFirstOrThrow({ where: { bookingId: weatherBooking.id } })).amount.mul(100).toNumber(), weatherOrder.amount);
  const beforeUnpublish = await api('/vendor/website', { token });
  const unpublished = await api('/vendor/website/unpublish', { token, body: {} });
  assert(!unpublished.publishedAt);
  await api(publicRoute, { status: 404 });
  assert.equal((await api(guestPath, { headers: weatherHeaders })).cancellation.financialState, 'REFUNDED');
  await api('/vendor/website/publish', { token, body: { ...beforeUnpublish.draft, version: unpublished.version } });
  console.log('The emailed link selected a weather replacement, then tracked a full weather refund after a second closure, even with the website unpublished.');
  for (const row of dates) {
    const candidate = row.serviceDate.toISOString().slice(0, 10);
    if ((await api(route + '/departures?date=' + candidate)).length) { day = candidate; break; }
  }
  return { bookingCode: confirmed.booking.bookingCode, siteSlug, productTitle: product.currentRevision.productName, day, productId: product.id, benchmark };
}

async function installBenchmark(productId, planId, tenantId, effectiveDay) {
  const owner = await db.user.findFirstOrThrow({ where: { tenantId, organizationRole: 'OWNER' } });
  const plan = await db.ratePlan.findUniqueOrThrow({ where: { id: planId } });
  const channel = await db.distributionChannel.create({ data: { code: 'MMT_QA_' + tag, name: 'MakeMyTrip QA' } });
  createdBenchmarks.push(channel.id);
  await db.productChannelMapping.create({ data: { channelId: channel.id, productId, externalProductCode: 'qa-product', createdById: owner.id, status: 'ACTIVE' } });
  await db.variantChannelMapping.create({ data: { channelId: channel.id, variantId: plan.variantId, externalVariantCode: 'qa-variant', createdById: owner.id, status: 'ACTIVE' } });
  await db.ratePlanChannelMapping.create({ data: { channelId: channel.id, ratePlanId: plan.id, externalRatePlanCode: 'qa-rate', createdById: owner.id, status: 'ACTIVE' } });
  await db.commercialRule.create({ data: { code: 'MMT_QA_' + tag, name: 'QA Storefront Benchmark', kind: 'AGENT_COMMERCIAL', scopeType: 'RATE_PLAN',
    distributionChannelId: channel.id, ratePlanId: plan.id, createdById: owner.id, versions: { create: { versionNumber: 1, status: 'ACTIVE',
      effectiveFrom: new Date(effectiveDay + 'T00:00:00.000Z'), createdById: owner.id, config: { model: 'AGENT_SPECIFIC_PRICE', price: '1050' } } } } });
  return channel.id;
}

async function social(token, tenantId, productId) {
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
  const autopilot = '/vendor/social/autopilot';
  const config = { enabled: true, automatic: false, aiCaptions: true, frequency: 7, time: '19:30', tone: 'FRIENDLY',
    productIds: [productId], connectionIds: [accounts.FACEBOOK.id] };
  await api(autopilot, { token, method: 'PATCH', body: { ...config, enabled: false } });
  await api(autopilot, { token, method: 'PATCH', body: config });
  const calendar = await api(autopilot + '/generate', { token, body: {} });
  assert(calendar.generated > 0, JSON.stringify(calendar));
  assert.equal(calendar.scheduled, 0);
  assert.equal((await api(autopilot + '/generate', { token, body: {} })).generated, 0);
  const pending = await db.vendorSocialPost.findMany({ where: { tenantId, autopilotProductId: productId, scheduledAt: null, canceledAt: null } });
  assert.equal(pending.length, calendar.generated);
  const draft = pending[0];
  assert(draft.caption.endsWith('on your next day out.'));
  const regenerated = await api(autopilot + '/posts/' + draft.id + '/regenerate', { token, body: {} });
  assert.notEqual(regenerated.caption, draft.caption);
  const approved = await api(autopilot + '/approve', { token, body: { ids: [draft.id] } });
  assert.equal(approved.scheduled, 1, JSON.stringify(approved));
  await db.vendorSocialDelivery.updateMany({ where: { postId: draft.id }, data: { nextAttempt: new Date(Date.now() - 1000) } });
  await waitUntil(async () => await db.vendorSocialDelivery.count({ where: { postId: draft.id, status: 'POSTED' } }) === 1, 'The approved autopilot post never published');
  await api(autopilot, { token, method: 'PATCH', body: { ...config, automatic: true, aiCaptions: false } });
  const auto = await api(autopilot + '/generate', { token, body: {} });
  assert(auto.scheduled > 0, JSON.stringify(auto));
  const nextPost = await db.vendorSocialPost.findFirstOrThrow({ where: { tenantId, autopilotProductId: productId, canceledAt: null,
    deliveries: { some: { status: 'SCHEDULED' } } } });
  await db.product.update({ where: { id: productId }, data: { status: 'SUSPENDED' } });
  try {
    await db.vendorSocialDelivery.updateMany({ where: { postId: nextPost.id }, data: { nextAttempt: new Date(Date.now() - 1000) } });
    await waitUntil(async () => await db.vendorSocialDelivery.count({ where: { postId: nextPost.id, status: 'CANCELED' } }) === 1, 'The paused product was not excluded');
  } finally { await db.product.update({ where: { id: productId }, data: { status: 'LIVE' } }); }
  await api(autopilot, { token, method: 'PATCH', body: { ...config, enabled: false } });
  assert.equal(await db.vendorSocialDelivery.count({ where: { post: { tenantId, autopilotProductId: productId }, status: 'SCHEDULED' } }), 0);
  console.log('Autopilot generated reviewable drafts once, published an approved draft, scheduled automatically, blocked paused inventory and stopped its queue.');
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
  if (!process.argv.includes('--website-only')) {
    await social(auth.accessToken, auth.user.tenantId, site.productId);
    await support(auth.accessToken, site.bookingCode);
  }
  if (process.env.VOYA_GROWTH_QA_RESULT) require('node:fs').writeFileSync(process.env.VOYA_GROWTH_QA_RESULT, JSON.stringify(site));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (createdBenchmarks.length) await db.distributionChannel.updateMany({ where: { id: { in: createdBenchmarks } }, data: { active: false } });
  if (createdStaff.length) await db.user.updateMany({ where: { id: { in: createdStaff } }, data: { active: false } });
  await db.$disconnect();
});
