// Continue a browser-created QA product through review, booking and voucher check-in.
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
const target = new URL(process.env.DATABASE_URL);
assert.equal(target.hostname, '127.0.0.1');
assert.equal(target.port, '55437');
assert(['/voya_new', '/voya_new_local'].includes(target.pathname));
const base = target.pathname === '/voya_new' ? 'https://demo.dhisoft.in/voya-new/api' : 'http://127.0.0.1:3307/voya-new/api';
const productId = process.argv[2];
async function req(token, path, body, method = body ? 'POST' : 'GET', headers = {}) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer '+token } : {}), ...headers }, body:body ? JSON.stringify(body) : undefined });
  const result = await res.json();
  assert(res.ok, method+' '+path+' '+res.status+' '+JSON.stringify(result).slice(0,1400));
  return result;
}
async function main() {
  const tokens = {};
  for (const role of ['vendor','admin','agent']) {
    const password = process.env['VOYA_NEW_'+role.toUpperCase()+'_PASSWORD'] || process.env.DEMO_PASSWORD;
    tokens[role] = (await req(null, '/auth/login', {email:role+'@voya.demo',password})).accessToken;
  }
  const {vendor,admin,agent} = tokens;
  const {outletId} = await db.product.findUniqueOrThrow({where:{id:productId}});
  const vendorReq = (path, body, method, headers) => req(vendor,path+'?outletId='+outletId,body,method,headers);
  const revisions = () => db.productRevision.findMany({where:{productId},orderBy:{versionNumber:'desc'}});
  let [rev] = await revisions();
  assert(rev.productName.startsWith('QA · Munnar garden walk '),'Only the browser QA fixture may be reviewed');
  if (rev.versionNumber === 1 && rev.status === 'UNDER_REVIEW') await req(admin,'/admin/product-revisions/'+rev.id+'/reject',{reason:'Add the meeting gate to the short description.'});
  [rev] = await revisions();
  if (rev.status === 'REJECTED') {
    await vendorReq('/products/'+productId+'/revisions',{sourceRevisionId:rev.id});
    [rev] = await revisions();
  }
  if (rev.status === 'DRAFT') {
    await vendorReq('/product-revisions/'+rev.id,{shortDescription:'Meet the guide at the main garden gate for the walk.'},'PATCH');
    // A corrected revision has its own inventory. Confirm the cloned schedule before QC.
    const schedules = await db.scheduleTemplate.findMany({where:{variant:{revisionId:rev.id},archivedAt:null}});
    assert.equal(schedules.length,1);
    let schedule = schedules[0];
    if (schedule.status !== 'ACTIVE') schedule = await vendorReq('/schedules/'+schedule.id+'/activate',{expectedVersion:schedule.version});
    const day = offset => new Date(Date.now()+86400000*offset).toISOString().slice(0,10);
    await vendorReq('/schedules/'+schedule.id+'/materialize',{expectedVersion:schedule.version,dateFrom:day(0),dateTo:day(14)});
    const readiness = await vendorReq('/products/'+productId+'/readiness');
    assert(readiness.ready,JSON.stringify(readiness.reasonCodes));
    await vendorReq('/product-revisions/'+rev.id+'/submit',{});
    [rev] = await revisions();
  }
  if (rev.status === 'UNDER_REVIEW') await req(admin,'/admin/product-revisions/'+rev.id+'/publish',{});
  assert.equal((await revisions())[0].status,'PUBLISHED');
  console.log('Verified QC return, correction, resubmission and publication');
  const plan = await db.ratePlan.findFirstOrThrow({where:{variant:{revisionId:rev.id}}});
  const channel = await db.distributionChannel.findUniqueOrThrow({where:{code:'VOYA_AGENT'}});
  if (!await db.channelContract.count({where:{channelId:channel.id,status:'ACTIVE'}})) {
    const contract=await req(admin,'/admin/distribution/channels/'+channel.id+'/contracts',{name:'Voya New demo agent agreement',effectiveFrom:new Date().toISOString().slice(0,10),capabilities:['CATALOG_READ','AVAILABILITY_READ','PRICING_READ','EVENT_READ'],allowedCurrencies:['INR'],availabilityHorizonDays:365});
    await req(admin,'/admin/distribution/contracts/'+contract.id+'/activate',{});
  }
  await req(admin,'/admin/distribution/products/'+productId+'/activate-agent',{});
  const session = await db.serviceSession.findFirstOrThrow({where:{scheduleTemplate:{variantId:plan.variantId},serviceDate:{gte:new Date(Date.now()+86400000)},status:'OPEN'},orderBy:{serviceDate:'asc'}});
  const attempt = 'voya-new-qa-'+productId;
  let booking = await db.booking.findFirst({where:{idempotencyKey:attempt}});
  if (!booking) {
    const dto = {ratePlanId:plan.id,sessionId:session.id,travellers:[{travellerType:'ADULT',quantity:1}],travellerDetails:[{travellerType:'ADULT',quantity:1,fullName:'QA guest',isLead:true}],bookingAnswers:{lead_name:'QA guest',mobile:'+919000000001',pickup_hotel:'Main gate'}};
    const preview = await req(agent,'/agent/bookings/preview',dto);
    assert(preview.eligible,JSON.stringify(preview.gates.filter(g=>g.status==='FAIL')));
    booking = await req(agent,'/agent/bookings',{...dto,customerName:'QA guest',customerEmail:'qa@example.invalid',expectedQuoteFingerprint:preview.quoteFingerprint,expectedCancellationPolicyFingerprint:preview.cancellationPolicyFingerprint,expectedContextFingerprint:preview.contextFingerprint,cancellationPolicyAcknowledged:true,priceChangeAcknowledged:true},'POST',{'Idempotency-Key':attempt});
  }
  assert(booking.id);
  console.log('Verified agent booking '+booking.id);
  let voucher;
  for (let i=0;i<45;i++) {
    voucher=(await req(agent,'/agent/bookings/'+booking.id+'/voucher')).currentVoucher;
    if (voucher) break;
    await new Promise(resolve=>setTimeout(resolve,2000));
  }
  assert(voucher?.voucherCode,'Voucher generation did not complete');
  await vendorReq('/vendor/fulfilment/voucher-lookup/'+encodeURIComponent(voucher.voucherCode));
  const checkIn=await vendorReq('/vendor/manifest/bookings/'+booking.id+'/check-in',{});
  assert.equal(checkIn.voucherVersionId,voucher.id);
  const repeated=await vendorReq('/vendor/manifest/bookings/'+booking.id+'/check-in',{});
  assert.equal(repeated.id,checkIn.id);
  assert.equal((await req(agent,'/agent/bookings/'+booking.id)).status,'REDEEMED');
  console.log('Verified issued voucher, supplier lookup and idempotent redemption in '+target.pathname.slice(1));
}
main().catch(error=>{console.error(error.message);process.exitCode=1}).finally(()=>db.$disconnect());
