const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { ensurePublicIdentifier, publicIdentifier, allocatePublicCode, PublicEntity } = require('../dist/common/public-identifiers');

const target = new URL(process.env.DATABASE_URL);
assert(target.hostname === '127.0.0.1' && target.port === '55437' && target.username === 'voya_new_owner' && ['/voya_new', '/voya_new_local'].includes(target.pathname));
const db = new PrismaClient();
async function main() {
  const vendor = await db.user.findUniqueOrThrow({ where: { email: 'vendor@voya.demo' } });
  const agent = await db.user.findUniqueOrThrow({ where: { email: 'agent@voya.demo' } });
  for (const [kind, tenantId, prefix] of [[PublicEntity.VENDOR, vendor.tenantId, 'SUP-'], [PublicEntity.AGENT, agent.tenantId, 'AGT-']]) {
    if (!await publicIdentifier(db, kind, tenantId)) await ensurePublicIdentifier(db, kind, tenantId, await allocatePublicCode(db, kind, prefix, 4));
  }
  await db.vendorOnboardingApplication.upsert({
    where: { tenantId: vendor.tenantId }, update: { status: 'APPROVED' },
    create: { tenantId: vendor.tenantId, status: 'APPROVED', currentStep: 8, businessDisplayName: 'Blue Mountain Adventures', legalBusinessName: 'Blue Mountain Adventures (demo)' }
  });
  const appearance = await db.globalSetting.findFirst({ where: { tenantId: null, key: 'platform.appearance' } });
  if (!appearance) await db.globalSetting.create({data:{key:'platform.appearance', value:{theme:'lagoon',colors:{page:'#f4f7f6',surface:'#ffffff',raised:'#dbece8',primary:'#006b61',accent:'#985e17'}}}});
  // Synthetic channel terms for the demo agent. No external distribution or settlement.
  const revenue = await db.commercialRule.findFirstOrThrow({where:{code:'SEED-VOYA-REVENUE-ZERO'}});
  await db.commercialRuleVersion.updateMany({where:{ruleId:revenue.id,status:'ACTIVE'},data:{config:{model:'MARKUP_PERCENT',percent:'10'}}});
  console.log('Prepared Voya New demo tenants in ' + target.pathname.slice(1));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
