// Verify priced extras and scheduled SLA deliveries using the local acceptance database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomBytes, randomUUID } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { newStaffAuthenticator, staffTotp } = require('../dist/auth/staff-totp');
const { encryptSecret } = require('../dist/common/secret-crypto');
const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('../dist/app.module');
const { WorkQueueService } = require('../dist/admin/work-queue.service');
const target = new URL(process.env.DATABASE_URL);
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.port, '55437');
assert.equal(target.pathname, '/voya_new_local');

const paths = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const [productId, startDay, slot] = fs.readFileSync(paths.result, 'utf8').trim().split(/\r?\n/);
const admin = fs.readFileSync(paths.session, 'utf8').trim();
const adminFixture = JSON.parse(fs.readFileSync(paths.reviewer, 'utf8'));
const base = 'http://127.0.0.1:3307/voya-new/api';
const db = new PrismaClient();

async function call(token, path, body, method = body ? 'POST' : 'GET', expected, key) {
  const response = await fetch(base + path, { method, headers: {
    'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }),
    ...(key && { 'Idempotency-Key': key }),
  }, ...(body && { body: JSON.stringify(body) }) });
  const json = await response.json();
  if (expected) assert.equal(response.status, expected, path);
  else assert(response.ok, method + ' ' + path + ' ' + response.status + ' ' + (json.code || json.message || ''));
  return json;
}

async function main() {
  const product = await db.product.findUniqueOrThrow({ where: { id: productId }, include: { currentRevision: true } });
  assert(product.currentRevision.productName.startsWith('QA Munnar museum visit '));
  const seller = await call(null, '/auth/login', { email: 'vendor@voya.demo', password: process.env.DEMO_PASSWORD });
  const buyer = await call(null, '/auth/login', { email: 'agent@voya.demo', password: process.env.DEMO_PASSWORD });
  const vendor = seller.accessToken;
  const agent = buyer.accessToken;
  const vendorURL = path => path + '?outletId=' + product.outletId;
  const extra = product.currentRevision.sourcePayload.addOns[0];
  assert.equal(extra.price, '180.00');
  assert.equal(extra.name, 'GoPro video');
  const cover = await db.productMedia.findFirstOrThrow({ where: { revisionId: product.currentRevisionId, kind: 'IMAGE', archivedAt: null }, orderBy: { rank: 'asc' }, include: { fileAsset: true } });
  assert.equal(cover.description, 'gallery-fixture');
  assert.equal(cover.fileAsset.mimeType, 'image/jpeg');
  assert.equal(cover.fileAsset.originalName, 'gallery-fixture.jpg');

  await call(admin, '/admin/distribution/products/' + productId + '/activate-agent', {});
  const plan = await db.ratePlan.findFirstOrThrow({ where: { variant: { revisionId: product.currentRevisionId } } });
  const session = await db.serviceSession.findFirstOrThrow({ where: { scheduleTemplate: { variantId: plan.variantId }, serviceDate: new Date(startDay), sessionKey: slot || 'DATE' }, include: { inventoryState: true } });
  const dto = { ratePlanId: plan.id, sessionId: session.id, travellers: [{ travellerType: 'ADULT', quantity: 1 }],
    travellerDetails: [{ travellerType: 'ADULT', quantity: 1, fullName: 'QA guest', age: 30, isLead: true }],
    bookingAnswers: { lead_name: 'QA guest', mobile: '+919000000001', pickup_hotel: 'Main gate' },
  };
  const regular = await call(agent, '/agent/bookings/preview', dto);
  const extras = { ...dto, addOns: [{ id: extra.id, quantity: 2 }] };
  const quoted = await call(agent, '/agent/bookings/preview', extras);
  assert.equal(quoted.eligible, true);
  assert.equal(Number(quoted.price.finalAmount) - Number(regular.price.finalAmount), 360);
  assert.equal(quoted.price.addOns[0].amount, '360.00');
  assert.equal(quoted.availableAddOns[0].name, extra.name);
  const stale = await call(agent, '/agent/bookings/preview', { ...dto, addOns: [{ id: randomUUID(), quantity: 1 }] });
  assert.equal(stale.eligible, false);
  assert(stale.price.reasonCodes.includes('ADD_ON_NO_LONGER_AVAILABLE'));
  const booking = { ...extras, customerName: 'QA guest', expectedQuoteFingerprint: quoted.quoteFingerprint,
    expectedCancellationPolicyFingerprint: quoted.cancellationPolicyFingerprint, expectedContextFingerprint: quoted.contextFingerprint,
    cancellationPolicyAcknowledged: true, priceChangeAcknowledged: true,
    ...(quoted.requiresPickup && { pickupDetails: { address: 'QA hotel', landmark: 'Main gate', phone: '+919000000001' } }),
  };
  const key = 'voya-followup-' + productId;
  const saved = await call(agent, '/agent/bookings', booking, 'POST', undefined, key);
  const retry = await call(agent, '/agent/bookings', booking, 'POST', undefined, key);
  assert.equal(retry.id, saved.id);
  await call(agent, '/agent/bookings', { ...booking, addOns: [{ id: extra.id, quantity: 1 }] }, 'POST', 409, key);
  const recorded = await db.booking.findUniqueOrThrow({ where: { id: saved.id }, include: { operationalSnapshot: true, economicsSnapshot: true } });
  assert.equal(recorded.operationalSnapshot.addOns[0].amount, '360.00');
  assert.equal(recorded.economicsSnapshot.calculationOutputs.addOns[0].quantity, 2);
  assert.equal(Number(recorded.economicsSnapshot.finalAmount), Number(quoted.price.finalAmount));
  const stock = await db.inventoryState.findUniqueOrThrow({ where: { sessionId: session.id } });
  assert.equal(stock.confirmedCapacity + stock.heldCapacity, session.inventoryState.confirmedCapacity + session.inventoryState.heldCapacity + 1);
  const detail = await call(vendor, vendorURL('/vendor/bookings/' + saved.id));
  assert.equal(detail.snapshot.addOns[0].name, 'GoPro video');
  console.log('Verified HEIC cover serves JPEG, paid add-ons affect checkout and vendor records, and booking retry uses one seat.');

  const draft = await call(vendor, vendorURL('/products/' + productId + '/revisions'), {});
  await call(vendor, vendorURL('/product-revisions/' + draft.id), { shortDescription: 'Explore the museum galleries and learn about local tea history.' }, 'PATCH');
  await call(vendor, vendorURL('/product-revisions/' + draft.id + '/submit'), {});
  const leadPassword = randomBytes(18).toString('base64url');
  const secret = newStaffAuthenticator();
  const lead = await db.user.create({ data: { role: 'ADMIN', fullName: 'QA QC Lead', email: 'qa-qc-' + Date.now() + '@example.invalid', passwordHash: await bcrypt.hash(leadPassword, 12),
    authenticator: { create: { secret: encryptSecret(secret), lastCounter: 0 } },
  } });
  await call(admin, '/admin/work-queue/staff/' + lead.id, { staffRole: 'QC', staffSlaLead: true }, 'PATCH');
  const login = await call(null, '/auth/login', { email: lead.email, password: leadPassword });
  assert.equal(login.staffChallenge.step, 'verify');
  assert(!login.accessToken);
  const verified = await call(null, '/auth/staff/verify', { challengeId: login.staffChallenge.id, code: staffTotp(secret, Math.floor(Date.now()/30_000)) });
  const leadToken = verified.accessToken;
  const from = new Date(Date.now() - 20 * 86400_000);
  await db.productRevision.update({ where: { id: draft.id }, data: { submittedAt: from } });
  const until = Date.now() + 80_000;
  const where = { recipientId: lead.id, referenceId: draft.id, workType: 'PRODUCT' };
  while (Date.now() < until && !(await db.staffSlaAlert.count({ where }))) await new Promise(resolve => setTimeout(resolve, 2000));
  const before = await db.staffSlaAlert.findMany({ where });
  assert.equal(before.length, 1, 'Scheduled worker should create one alert for the lead.');
  assert.equal(await db.staffSlaAlert.count({ where: { ...where, recipientId: adminFixture.id } }), 1);
  const adminAlert = await db.staffSlaAlert.findFirstOrThrow({ where: { ...where, recipientId: adminFixture.id } });
  const wrongReader = await call(leadToken, '/admin/work-queue/alerts/' + adminAlert.id + '/read', null, 'PATCH');
  assert.equal(wrongReader.count, 0);
  const inbox = await call(leadToken, '/admin/work-queue/alerts');
  assert(inbox.items.some(item => item.id === before[0].id && !item.readAt));
  await call(leadToken, '/admin/work-queue/alerts/' + before[0].id + '/read', null, 'PATCH');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  try { await app.get(WorkQueueService).escalate(); await app.get(WorkQueueService).escalate(); }
  finally { await app.close(); }
  assert.equal(await db.staffSlaAlert.count({ where }), 1);
  assert((await db.staffSlaAlert.findUniqueOrThrow({ where: { id: before[0].id } })).readAt);
  console.log('Verified scheduled daily SLA delivery to the QC lead and Super Admin, recipient isolation, and no duplicate alerts.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
