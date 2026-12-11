// Local browser and API acceptance. Run from the backend after building with the isolated Voya New .env.
const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { encryptSecret } = require('../dist/common/secret-crypto');
const { newStaffAuthenticator, staffTotp } = require('../dist/auth/staff-totp');

const database = new URL(process.env.DATABASE_URL);
assert.equal(database.hostname, '127.0.0.1');
assert.equal(database.port, '55437');
assert.equal(database.pathname, '/voya_new_local');
const base = 'http://127.0.0.1:3311/voya-new';
const db = new PrismaClient();
const tag = Date.now().toString(36).toUpperCase();
const ids = [];
let markupRule;

async function call(token, path, body, { method = body ? 'POST' : 'GET', status, key } = {}) {
  const response = await fetch(base + '/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(key ? { 'Idempotency-Key': key } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const value = await response.json();
  if (status) assert.equal(response.status, status, path + ' ' + JSON.stringify(value));
  else assert(response.ok, path + ' ' + response.status + ' ' + JSON.stringify(value));
  return value;
}

async function staff(role, staffRole, enrollment = false) {
  const password = randomBytes(24).toString('base64url');
  const secret = newStaffAuthenticator();
  const email = 'qa-queue-' + randomUUID() + '@example.invalid';
  const row = await db.user.create({ data: { email, fullName: 'QA ' + (staffRole || role), passwordHash: await bcrypt.hash(password, 12), role, staffRole,
    ...(!enrollment ? { authenticator: { create: { secret: encryptSecret(secret), lastCounter: 0 } } } : {}),
  } });
  ids.push(row.id);
  if (enrollment) {
    const setupCode = randomBytes(24).toString('base64url');
    await db.staffEnrollmentTicket.create({ data: { userId: row.id, tokenHash: createHash('sha256').update(setupCode).digest('hex'), expiresAt: new Date(Date.now() + 3600000) } });
    return { email, password, setupCode };
  }
  const challenge = await call(null, '/auth/login', { email, password });
  const verified = await call(null, '/auth/staff/verify', { challengeId: challenge.staffChallenge.id, code: staffTotp(secret, Math.floor(Date.now() / 30000)) });
  assert(verified.accessToken, 'Expected verified staff session');
  return { id: row.id, token: verified.accessToken };
}

const queue = (actor, type) => call(actor.token, '/admin/work-queue?type=' + type);
const decide = (actor, type, id, decision, reason, status) => call(actor.token, '/admin/work-queue/' + type + '/' + id + '/decision',
  { decision, ...(reason ? { reason } : {}) }, { status });
const inQueue = async (actor, type, id) => (await queue(actor, type)).find(row => row.id === id);

async function main() {
  const vendor = await db.user.findUniqueOrThrow({ where: { email: 'vendor@voya.demo' } });
  const profile = await db.vendorProfile.findUniqueOrThrow({ where: { tenantId: vendor.tenantId } });
  const staging = mkdtempSync(join(process.env.USERPROFILE, '.codex', 'private', 'voya-new-queue-test-'));
  const enrollmentPath = join(staging, 'staff.json');
  const bookingPath = join(staging, 'booking.txt');
  try {
    const enrollment = await staff('ADMIN', null, true);
    writeFileSync(enrollmentPath, JSON.stringify(enrollment), { mode: 0o600 });
    await db.vendorProfile.update({ where: { tenantId: vendor.tenantId }, data: { defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: 12 } });
    const browser = spawnSync('python', ['../ops/voya-new/verify-editor-v2.py'], { stdio: 'inherit', env: {
      ...process.env, PYTHONIOENCODING: 'utf-8', VOYA_NEW_URL: base, VOYA_NEW_V2_TIMED: 'true', VOYA_NEW_VERIFY_AGREEMENT: 'true',
      VOYA_NEW_VENDOR_PASSWORD: process.env.DEMO_PASSWORD, VOYA_NEW_AGENT_PASSWORD: process.env.DEMO_PASSWORD,
      VOYA_NEW_FOLLOWUP_STAFF: enrollmentPath, VOYA_NEW_VERIFY_BOOKING: bookingPath,
    } });
    assert.equal(browser.status, 0);
    const first = await db.booking.findUniqueOrThrow({ where: { id: readFileSync(bookingPath, 'utf8').trim() },
      include: { economicsSnapshot: true, productRevision: true } });
    assert.equal(first.economicsSnapshot.vendorPayable.toString(), '704');

    const [supply, revenue, finance, agentManager, qc, superAdmin] = await Promise.all([
      staff('ADMIN', 'SUPPLY'), staff('ADMIN', 'REVENUE'), staff('ADMIN', 'FINANCE'),
      staff('ADMIN', 'AGENT_MANAGER'), staff('ADMIN', 'QC'), staff('SUPER_ADMIN', null),
    ]);
    const change = await call(supply.token, '/admin/vendors/' + vendor.tenantId + '/commercials',
      { supplierModel: 'COMMISSIONABLE', commissionPercent: 15, reason: 'QA Work Queue agreement change' }, { method: 'PATCH' });
    assert.equal((await inQueue(supply, 'VENDOR_COMMERCIAL', change.id)).canDecide, false);
    assert.equal((await inQueue(revenue, 'VENDOR_COMMERCIAL', change.id)).canDecide, true);
    assert.equal(await inQueue(finance, 'VENDOR_COMMERCIAL', change.id), undefined);
    await decide(supply, 'VENDOR_COMMERCIAL', change.id, 'approve', undefined, 403);
    await decide(revenue, 'VENDOR_COMMERCIAL', change.id, 'approve');
    assert.equal((await db.vendorProfile.findUniqueOrThrow({ where: { tenantId: vendor.tenantId } })).defaultSupplierCommissionPercent.toString(), '15');
    const large = await call(supply.token, '/admin/vendors/' + vendor.tenantId + '/commercials',
      { supplierModel: 'COMMISSIONABLE', commissionPercent: 25, reason: 'QA large agreement change' }, { method: 'PATCH' });
    assert.equal((await inQueue(revenue, 'VENDOR_COMMERCIAL', large.id)).canDecide, false);
    await decide(revenue, 'VENDOR_COMMERCIAL', large.id, 'approve', undefined, 403);
    await decide(superAdmin, 'VENDOR_COMMERCIAL', large.id, 'reject', 'QA rejection for large change');
    console.log('Verified Supply proposal, Revenue approval and Super Admin routing for a greater-than-five-point change');

    const now = new Date();
    const future = new Date(now.getTime() + 7 * 86400000);
    const pricing = await call(revenue.token, '/admin/commercial-rules/with-initial-version', {
      rule: { code: 'QA-QUEUE-' + tag, name: 'QA agent fee ' + tag, kind: 'AGENT_COMMERCIAL', scopeType: 'AGENT', agentTenantId: first.agentTenantId },
      version: { effectiveFrom: now.toISOString(), effectiveTo: future.toISOString(), priority: 999, config: { model: 'NET_PLUS_MARKUP', markupAmount: '200' } },
    });
    markupRule = pricing.rule.id;
    assert.equal((await inQueue(revenue, 'PRICING_RULE', pricing.version.id)).canDecide, false);
    assert.equal((await inQueue(finance, 'PRICING_RULE', pricing.version.id)).canDecide, true);
    await decide(revenue, 'PRICING_RULE', pricing.version.id, 'approve', undefined, 403);
    await call(finance.token, '/admin/work-queue/PRICING_RULE/' + pricing.version.id + '/assignment', { assigneeId: finance.id }, { method: 'PATCH' });
    assert.equal((await inQueue(finance, 'PRICING_RULE', pricing.version.id)).assigneeId, finance.id);
    await decide(finance, 'PRICING_RULE', pricing.version.id, 'approve');
    assert.equal((await db.commercialRuleVersion.findUniqueOrThrow({ where: { id: pricing.version.id } })).status, 'ACTIVE');
    assert.equal(await inQueue(finance, 'PRICING_RULE', pricing.version.id), undefined);

    const agent = (await call(null, '/auth/login', { email: 'agent@voya.demo', password: process.env.DEMO_PASSWORD })).accessToken;
    const request = { ratePlanId: first.ratePlanId, sessionId: first.sessionId, travellers: [{ travellerType: 'ADULT', quantity: 1 }],
      travellerDetails: [{ travellerType: 'ADULT', quantity: 1, fullName: 'QA guest', age: 30, isLead: true }],
      bookingAnswers: { lead_name: 'QA guest', mobile: '+919000000001', pickup_hotel: 'Gate' } };
    const quote = await call(agent, '/agent/bookings/preview', request);
    assert(quote.eligible, JSON.stringify(quote));
    assert.equal(quote.price.finalAmount, '1003.00');
    assert.equal(quote.price.promotion.amount, '92.00');
    const second = await call(agent, '/agent/bookings', { ...request, customerName: 'QA guest',
      expectedQuoteFingerprint: quote.quoteFingerprint, expectedCancellationPolicyFingerprint: quote.cancellationPolicyFingerprint,
      expectedContextFingerprint: quote.contextFingerprint, cancellationPolicyAcknowledged: true, priceChangeAcknowledged: true,
      pickupDetails: { address: 'QA hotel', landmark: 'Gate', phone: '+919000000001' },
    }, { key: randomUUID() });
    const economics = await db.bookingEconomicsSnapshot.findUniqueOrThrow({ where: { bookingId: second.id } });
    assert(economics.vendorPayable.eq(first.economicsSnapshot.vendorPayable));
    assert(economics.supplierCommission.eq(first.economicsSnapshot.supplierCommission));
    console.log('Verified ₹803 vs ₹1,003 checkout prices, with ₹704 vendor payable and ₹124 commission for both stored bookings');

    const couponPayload = { code: 'QA-' + tag, name: 'QA platform coupon', discountType: 'FIXED', discountValue: '100',
      startsAt: now.toISOString(), endsAt: future.toISOString(), maxRedemptions: 10 };
    const coupon = await call(agentManager.token, '/admin/platform-coupons', couponPayload);
    assert.equal((await inQueue(agentManager, 'PLATFORM_COUPON', coupon.id)).canDecide, false);
    await decide(finance, 'PLATFORM_COUPON', coupon.id, 'approve', undefined, 403);
    await call(superAdmin.token, '/admin/platform-coupons/' + coupon.id + '/status', { status: 'ACTIVE' }, { method: 'PATCH', status: 409 });
    await decide(superAdmin, 'PLATFORM_COUPON', coupon.id, 'approve');
    assert.equal((await db.platformCoupon.findUniqueOrThrow({ where: { id: coupon.id } })).status, 'ACTIVE');
    await call(superAdmin.token, '/admin/platform-coupons/' + coupon.id + '/status', { status: 'PAUSED' }, { method: 'PATCH' });

    const self = await call(superAdmin.token, '/admin/platform-coupons', { ...couponPayload, code: 'QA-SELF-' + tag });
    assert.equal((await inQueue(superAdmin, 'PLATFORM_COUPON', self.id)).canDecide, false);
    await decide(superAdmin, 'PLATFORM_COUPON', self.id, 'approve', undefined, 409);
    const secondAdmin = await staff('SUPER_ADMIN', null);
    await decide(secondAdmin, 'PLATFORM_COUPON', self.id, 'reject', 'QA maker-checker verified');

    const candidateTenant = await db.tenant.create({ data: { name: 'QA matching vendor ' + tag, slug: 'qa-matching-' + tag.toLowerCase(), kind: 'VENDOR' } });
    const product = await db.product.create({ data: { tenantId: candidateTenant.id, productCode: 'QA-MATCH-' + tag, currency: 'INR' } });
    const { type, subType, cityName, stateName, countryName, category } = first.productRevision;
    const revision = await db.productRevision.create({ data: { productId: product.id, versionNumber: 1, productName: 'QA comparable product',
      type, subType, cityName, stateName, countryName, category, createdById: qc.id, description: 'QA matching specimen' } });
    await db.product.update({ where: { id: product.id }, data: { currentRevisionId: revision.id } });
    const match = await db.productMatchSuggestion.create({ data: { sourceProductId: first.productId, candidateProductId: product.id,
      fingerprint: 'qa-' + tag, confidence: 99 } });
    assert.equal((await inQueue(qc, 'PRODUCT_MATCH', match.id)).canDecide, true);
    await decide(revenue, 'PRODUCT_MATCH', match.id, 'approve', undefined, 403);
    await decide(qc, 'PRODUCT_MATCH', match.id, 'approve');
    assert.equal((await db.productMatchSuggestion.findUniqueOrThrow({ where: { id: match.id } })).status, 'ACCEPTED');
    assert.equal(await inQueue(qc, 'PRODUCT_MATCH', match.id), undefined);
    console.log('Verified Work Queue coupon approval and maker-checker, plus QC product linking');
  } finally {
    await db.vendorProfile.update({ where: { tenantId: vendor.tenantId }, data: { defaultSupplierModel: profile.defaultSupplierModel, defaultSupplierCommissionPercent: profile.defaultSupplierCommissionPercent } });
    if (markupRule) await db.commercialRule.update({ where: { id: markupRule }, data: { archivedAt: new Date() } });
    await db.user.updateMany({ where: { id: { in: ids } }, data: { active: false } });
    if (ids.length) writeFileSync(enrollmentPath, '{}');
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
