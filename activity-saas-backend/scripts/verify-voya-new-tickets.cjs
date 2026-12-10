// Acceptance checks against a synthetic Voya New product after QC and agent activation.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
const target = new URL(process.env.DATABASE_URL);
assert.deepEqual([target.hostname, target.port], ['127.0.0.1', '55437']);
assert(['/voya_new', '/voya_new_local'].includes(target.pathname));
const base = target.pathname === '/voya_new' ? 'https://demo.dhisoft.in/voya-new/api' : 'http://127.0.0.1:3307/voya-new/api';
const productId = process.argv[2];
const isOpen = process.argv[3] === 'OPEN';
const day = (offset = 0) => new Date(Date.now() + (offset * 24 + 5.5) * 3600000).toISOString().slice(0, 10);
const tokens = {};

async function request(role, path, body, expectedStatus, headers = {}) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(role ? { Authorization: 'Bearer ' + tokens[role] } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  assert(expectedStatus ? response.status === expectedStatus : response.ok, path + ' ' + response.status + ' ' + JSON.stringify(result).slice(0, 1400));
  return result;
}

async function main() {
  for (const role of ['vendor', 'agent']) {
    const password = process.env['VOYA_NEW_' + role.toUpperCase() + '_PASSWORD'] || process.env.DEMO_PASSWORD;
    tokens[role] = (await request(null, '/auth/login', { email: role + '@voya.demo', password })).accessToken;
  }
  const product = await db.product.findUniqueOrThrow({
    where: { id: productId }, include: { currentRevision: true },
  });
  assert(product.currentRevision.productName.startsWith('QA · Munnar garden walk '));
  assert.equal(product.currentRevision.sourcePayload.guestEligibility.minAge, 8);
  const plans = await db.ratePlan.findMany({ where: { variant: { revisionId: product.currentRevisionId }, status: 'ACTIVE' },
    include: { variant: true, commercialVersions: { where: { status: 'ACTIVE' }, include: { travellerPrices: true }, orderBy: { versionNumber: 'desc' } } } });
  const plan = plans.find(row => row.commercialVersions[0]?.sourcePayload.availabilityBookingType === (isOpen ? 'OPEN' : 'SLOT'));
  assert(plan, 'Expected commercial availability mode');
  const vendorPath = path => path + (path.includes('?') ? '&' : '?') + 'outletId=' + product.outletId;
  const expectedPrice = Number(process.env.VOYA_NEW_LISTING_PRICE || 935);
  const listing = await request('vendor', vendorPath('/products/listing?search=' + encodeURIComponent(product.currentRevision.productName)));
  const item = listing.items.find(row => row.id === product.id);
  assert.equal(item.startingPrice, expectedPrice);
  assert.equal(item.minDurationMinutes, 120);
  const draftPreview = await request('vendor', vendorPath('/products/' + product.id + '/revisions/' + product.currentRevisionId + '/listing-prices'));
  assert.deepEqual(draftPreview, [{ amount: expectedPrice, currency: 'INR' }]);

  const selection = { serviceDate: day(2), travellers: [{ travellerType: 'ADULT', quantity: 1 }], ...(isOpen ? { openDated: true } : {}) };
  const search = await request('agent', '/marketplace/search', { ...selection, query: product.currentRevision.productName, searchAttemptId: randomUUID() });
  assert(search.products.some(item => item.id === product.id), 'Missing from agent search');
  const view = await request('agent', '/marketplace/products/' + product.id + '/view', selection);
  assert.equal(view.minDurationMinutes, 120);
  assert.deepEqual(view.startingPrices, draftPreview);
  const candidate = view.variants.flatMap(variant => variant.offers).find(offer => offer.ratePlanId === plan.id);
  assert(candidate);
  if (isOpen) {
    assert.equal(candidate.sessionId, undefined);
    assert.equal(candidate.openDatedValidityDays, 90);
  } else {
    const rows = await db.serviceSession.findMany({ where: { scheduleTemplate: { variantId: plan.variantId }, serviceDate: new Date(selection.serviceDate) }, orderBy: { localStartTime: 'asc' } });
    assert.deepEqual(rows.map(row => [row.localStartTime, row.localEndTime]), [['21:30', '23:30'], ['22:30', '00:30'], ['23:30', '01:30']]);
    assert(rows.every(row => row.endsAt - row.startsAt === 120 * 60000), 'End UTC dates include overnight rollover');
  }
  const guest = { travellerType: 'ADULT', quantity: 1, fullName: 'QA guest', isLead: true, age: 25, weightKg: 58, heightCm: 170, canSwim: true };
  const dto = { ratePlanId: plan.id, ...(isOpen ? { openDated: true } : { sessionId: candidate.sessionId }),
    travellers: selection.travellers, travellerDetails: [guest], guestRestrictionsAcknowledged: true,
    bookingAnswers: { lead_name: 'QA guest', mobile: '+919000000001', pickup_hotel: 'Main gate' } };
  const invalid = await request('agent', '/agent/bookings/preview', {
    ...dto, travellerDetails: [{ ...guest, age: 6, weightKg: 18, heightCm: 100, canSwim: false }], guestRestrictionsAcknowledged: false,
  });
  for (const code of ['GUEST_AGE_OUTSIDE_LIMITS', 'GUEST_WEIGHT_OUTSIDE_LIMITS', 'GUEST_HEIGHT_OUTSIDE_LIMITS', 'GUEST_SWIMMING_REQUIRED', 'GUEST_RESTRICTIONS_ACK_REQUIRED'])
    assert(invalid.gates.some(gate => gate.code === code && gate.status === 'FAIL'), code);
  const preview = await request('agent', '/agent/bookings/preview', dto);
  assert(preview.eligible, JSON.stringify(preview.gates.filter(gate => gate.status === 'FAIL')));
  const bookingBody = { ...dto, customerName: 'QA guest', expectedQuoteFingerprint: preview.quoteFingerprint,
    expectedCancellationPolicyFingerprint: preview.cancellationPolicyFingerprint, expectedContextFingerprint: preview.contextFingerprint,
    cancellationPolicyAcknowledged: true, priceChangeAcknowledged: true };
  const rejected = await request('agent', '/agent/bookings', { ...bookingBody, travellerDetails: [{ ...guest, weightKg: 10 }] },
    409, { 'Idempotency-Key': randomUUID() });
  assert.equal(rejected.code, 'GUEST_WEIGHT_OUTSIDE_LIMITS');
  const booking = await request('agent', '/agent/bookings', bookingBody, undefined, { 'Idempotency-Key': randomUUID() });
  assert.equal(booking.status, 'CONFIRMED');
  if (isOpen) {
    assert.equal(booking.serviceDate, null);
    assert.equal(booking.openValidFrom.slice(0, 10), day());
    assert.equal(booking.openValidTo.slice(0, 10), day(89));
    assert.equal(await db.inventoryAllocation.count({ where: { bookingId: booking.id } }), 0);
    assert.equal(await db.inventoryHold.count({ where: { bookingId: booking.id } }), 0);
    let voucher;
    for (let index = 0; index < 25; ++index) {
      voucher = (await request('agent', '/agent/bookings/' + booking.id + '/voucher')).currentVoucher;
      if (voucher) break;
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    assert(voucher?.voucherCode);
    const found = await request('vendor', vendorPath('/vendor/fulfilment/voucher-lookup/' + voucher.voucherCode));
    assert.equal(found.openValidTo.slice(0, 10), day(89));
    const id = vendorPath('/vendor/manifest/bookings/' + booking.id + '/check-in');
    if (target.pathname === '/voya_new_local' && process.env.VOYA_NEW_TEST_OPEN_REJECTIONS === 'true') {
      const fixture = await db.booking.findUniqueOrThrow({ where: { id: booking.id }, include: { operationalSnapshot: true } });
      // Change only the synthetic booking to exercise the expired-ticket path.
      await db.booking.update({ where: { id: booking.id }, data: { openValidFrom: new Date(day(-90)), openValidTo: new Date(day(-1)) } });
      try {
        const expired = await request('vendor', id, {}, 409);
        assert.match(expired.message, /OPEN_TICKET_EXPIRED/);
      } finally {
        await db.booking.update({ where: { id: booking.id }, data: { openValidFrom: fixture.openValidFrom, openValidTo: fixture.openValidTo } });
      }
      const today = await db.serviceSession.findFirstOrThrow({ where: {
        scheduleTemplateId: fixture.operationalSnapshot.scheduleTemplateId, serviceDate: new Date(day()), sessionKey: 'DATE',
      } });
      await db.serviceSession.update({ where: { id: today.id }, data: { status: 'BLACKOUT' } });
      try {
        const blackout = await request('vendor', id, {}, 409);
        assert.match(blackout.message, /OPEN_TICKET_ADMISSION_UNAVAILABLE_TODAY/);
        assert.equal(await db.inventoryAllocation.count({ where: { bookingId: booking.id } }), 0);
      } finally {
        await db.serviceSession.update({ where: { id: today.id }, data: { status: today.status } });
      }
      console.log('Verified expired and blackout-day check-in rejections.');
    }
    const checked = await request('vendor', id, {});
    const repeated = await request('vendor', id, {});
    assert.equal(checked.id, repeated.id);
    const saved = await db.booking.findUniqueOrThrow({ where: { id: booking.id }, include: { operationalSnapshot: true } });
    assert.equal(saved.status, 'REDEEMED');
    assert.equal(saved.serviceDate.toISOString().slice(0, 10), day());
    assert.equal(saved.operationalSnapshot.sessionId, saved.sessionId);
    assert.equal(await db.inventoryAllocation.count({ where: { bookingId: booking.id } }), 1);
  }
  console.log('Verified ' + (isOpen ? 'open ticket purchase without capacity, voucher validity, and idempotent admission' :
    'generated overnight slots and dated checkout') + ', guest restrictions, duration, and From price. Booking ' + booking.id);
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
