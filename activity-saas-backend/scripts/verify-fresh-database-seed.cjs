// Integration test for the disposable, freshly migrated PostgreSQL database only.
require('tsx/cjs');
const { documentHealth, documentVersions } = require('../src/vendor/document-health.ts');
const { decryptSecret, maskAccountNumber } = require('../src/common/secret-crypto.ts');
const { contactDefaults } = require('../src/vendor/approved-profile.service.ts');
const { onboardingBankProof } = require('../src/onboarding/onboarding-bank.ts');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { targetFromEnvironment } = require('./bootstrap-fresh-database.cjs');

targetFromEnvironment(process.env, ['--expect-database=voya_readiness_replay']);
assert.notEqual(process.env.NODE_ENV, 'production');
const db = new PrismaClient();
async function verify() {
  assert.equal(await db.tenant.count(), 0, 'Requires a fresh database without tenants');
  assert.equal(await db.user.count(), 0, 'Requires a fresh database without accounts');
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'voya-seed-check-'));
  const env = { ...process.env, NODE_ENV: 'development', STORAGE_ROOT: storage, DEMO_PASSWORD: randomBytes(24).toString('hex') };
  const seed = (mode = 'development') => execFileSync(process.execPath, [require.resolve('tsx/cli'), 'prisma/seed.ts'], {
    cwd: path.resolve(__dirname, '..'), env: { ...env, NODE_ENV: mode }, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
  });
  try {
    for (const mode of ['production', 'staging', 'test', '']) {
      assert.throws(() => seed(mode), /Demo seed requires NODE_ENV/);
    }
    assert.match(seed(), /Seeded demo vendor/);
    const vendor = await db.user.findUniqueOrThrow({ where: { email: 'vendor@voya.demo' } });
    const tenantId = vendor.tenantId;
    assert(tenantId && vendor.active && vendor.role === 'VENDOR');
    const profile = await db.vendorProfile.findUniqueOrThrow({ where: { tenantId } });
    const application = () => db.vendorOnboardingApplication.findUniqueOrThrow({ where: { tenantId } });
    const approved = await application();
    assert.equal(profile.verificationStatus, 'VERIFIED');
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.currentStep, 8);
    assert.equal(approved.legalBusinessName, profile.legalBusinessName);
    assert.equal(approved.submittedById, vendor.id);
    assert(approved.reviewedAt && approved.reviewedById);
    assert.equal(await db.vendorOnboardingApplication.count(), 1);

    const products = await db.product.findMany({
      where: { tenantId, deletedAt: null, status: { not: 'ARCHIVED' } },
      select: { currentRevision: { select: { type: true, subType: true, category: true, subCategory: true } } },
    });
    const documents = () => db.vendorDocument.findMany({
      where: { tenantId }, orderBy: { type: 'asc' }, include: { versions: documentVersions },
    });
    const initial = await documents();
    const health = documentHealth(approved, products, initial);
    assert.equal(health.percent, 100);
    assert(health.rows.every(row => row.status === 'VERIFIED'));
    const extra = approved.supplementalData;
    assert.equal(approved.bankVerificationStatus, 'VERIFIED');
    assert.equal(approved.panNumber, profile.gstin.slice(2, 12));
    assert.equal(approved.gstin, profile.gstin);
    assert.equal(approved.gstStatus, 'REGISTERED');
    assert.equal(profile.displayName, approved.businessDisplayName);
    assert.equal(extra.entityType, 'Private Limited');
    assert(approved.addressLine && approved.pinCode && approved.city && approved.state && approved.latitude && approved.longitude);
    assert(extra.registrationNumber && extra.yearEstablished && extra.paymentPreference);
    assert.equal(extra.contacts.length, 4);
    assert(extra.contacts.every(c => c.name && c.mobile && c.email && c.hours));
    const contacts = contactDefaults(extra);
    assert(Object.values(contacts).every(Boolean));
    const outlet = () => db.vendorOutlet.findUniqueOrThrow({ where: { tenantId_outletCode: { tenantId, outletCode: 'MAIN' } } });
    const bank = () => db.vendorBankAccount.findUniqueOrThrow({ where: { onboardingApplicationId: approved.id } });
    const policy = () => db.vendorSettlementPolicy.findUniqueOrThrow({ where: { vendorTenantId: tenantId } });
    const main = await outlet(), account = await bank(), terms = await policy();
    assert(main.isDefault && main.location.includes(approved.addressLine) && main.status === 'ACTIVE');
    assert.equal(main.contactEmail, contacts.operationsContactEmail);
    assert.equal(main.bankAccountId, account.id);
    assert.equal(account.tenantId, tenantId);
    assert(account.active && account.verifiedAt && account.verifiedById);
    assert.equal(account.verificationStatus, 'VERIFIED');
    assert(account.proofDocumentId && account.proofDocumentId === await onboardingBankProof(db, tenantId));
    assert.equal(account.accountNumberCiphertext, approved.bankAccountCiphertext);
    const sample = decryptSecret(account.accountNumberCiphertext);
    assert.equal(maskAccountNumber(sample), account.accountNumberMasked);
    assert.equal(profile.payoutAccountMasked, account.accountNumberMasked);
    assert.equal(account.accountHolder, profile.legalBusinessName);
    assert.equal(account.ifsc, profile.payoutIfsc);
    assert.equal(account.currency, 'INR');
    assert.equal(terms.cycleMode, 'WEEKLY');
    assert(terms.reviewRequired && !terms.active && terms.settlementDelayDays === 7);
    const payouts = await db.payout.findMany({ where: { tenantId } });
    assert.equal(payouts.length, 3);
    assert(payouts.every(p => p.mockTransfer && !p.bankAccountId && p.outletId === main.id));
    assert(!JSON.stringify(payouts).includes(sample));
    assert.equal(await db.payoutAttempt.count(), 0);
    assert.equal(approved.agreementAcceptedAt, null);

    assert.match(seed(), /Skipped demo seed/);
    assert.deepEqual(await documents(), initial);
    assert.deepEqual(await application(), approved);
    const reviewed = await db.vendorOnboardingApplication.update({
      where: { tenantId }, data: { status: 'CHANGES_REQUESTED', reviewReason: 'Preserve this review' },
    });
    const changed = await db.vendorProfile.update({ where: { tenantId }, data: { displayName: 'Edited name' } });
    const detached = await db.vendorOutlet.update({ where: { id: main.id }, data: { bankAccountId: null, location: 'Edited location' } });
    const disabled = await db.vendorBankAccount.update({ where: { id: account.id }, data: { active: false } });
    env.DEMO_PASSWORD = randomBytes(24).toString('hex');
    assert.match(seed('demo'), /Skipped demo seed/);
    assert.deepEqual(await db.user.findUniqueOrThrow({ where: { id: vendor.id } }), vendor);
    assert.deepEqual(await db.vendorProfile.findUniqueOrThrow({ where: { tenantId } }), changed);
    assert.deepEqual(await outlet(), detached);
    assert.deepEqual(await bank(), disabled);
    assert.deepEqual(await policy(), terms);
    assert.deepEqual(await documents(), initial);
    assert.equal(await db.vendorBankAccount.count(), 1);
    assert.deepEqual(await application(), reviewed);
    assert.equal(await db.vendorOnboardingApplication.count(), 1);
    console.log('Verified environment restrictions, profile, contacts, bank proof, mock payouts and preservation of edited data.');
  } finally {
    fs.rmSync(storage, { recursive: true, force: true });
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
