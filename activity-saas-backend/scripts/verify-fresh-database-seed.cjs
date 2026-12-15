// Integration test for the disposable, freshly migrated PostgreSQL database only.
require('tsx/cjs');
const { documentHealth, documentVersions } = require('../src/vendor/document-health.ts');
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
  const seed = () => execFileSync(process.execPath, [require.resolve('tsx/cli'), 'prisma/seed.ts'], {
    cwd: path.resolve(__dirname, '..'), env, stdio: 'inherit',
  });
  try {
    seed();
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
    assert.equal(approved.bankVerificationStatus, 'PENDING');
    assert.equal(approved.agreementAcceptedAt, null);

    seed();
    assert.deepEqual(await documents(), initial);
    assert.deepEqual(await application(), approved);
    const reviewed = await db.vendorOnboardingApplication.update({
      where: { tenantId }, data: { status: 'CHANGES_REQUESTED', reviewReason: 'Preserve this review' },
    });
    seed();
    assert.deepEqual(await application(), reviewed);
    assert.equal(await db.vendorOnboardingApplication.count(), 1);
    console.log('Verified default approval, repeat seed and preservation of a later review.');
  } finally {
    fs.rmSync(storage, { recursive: true, force: true });
  }
}

verify().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.$disconnect());
