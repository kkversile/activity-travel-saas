import { Prisma } from '@prisma/client';
import { demoHost, gatewayId } from './payment-flow';
import { CancellationService } from './cancellation.service';
import { inspectHistory, requireDemoAdmin } from './historical-weather';

const admin:any = {sub:'admin',role:'SUPER_ADMIN'};
const config:any = {enabled:true,autoWeather:true,autoRetry:true,retryLimit:3};
const amount=new Prisma.Decimal(935);
const oldEnv=process.env;
beforeEach(()=>{process.env={...oldEnv,VOYA_NEW_PUBLIC_URL:demoHost,VENDOR_PORTAL_URL:demoHost};});
afterEach(()=>{process.env=oldEnv;});
function fixture():any {
  const qa={qaOnly:true,testReference:'QA-weather'};
  return {id:'refund',bookingId:'b',status:'PENDING',version:1,currency:'INR',amount,createdById:'agent',
    cancellation:{bookingId:'b',financialState:'REFUND_PENDING',currency:'INR',bookingAmount:amount,
      cancellationCharge:new Prisma.Decimal(0),refundEntitlement:amount,initiator:'VENDOR',reasonCategory:'WEATHER',
      initiatedByUserId:'vendor',initiatedByTenantId:'v',calculationSnapshot:{weatherOfferId:'o',policy:'WEATHER_REFUND_CHOSEN'}},
    booking:{id:'b',bookingCode:'code',status:'CANCELLED',channel:'VOYA_AGENT',agentTenantId:'a',vendorTenantId:'v',
      outletId:'out',confirmedAt:new Date(),bookingMode:'INSTANT',recordType:'CANONICAL',currency:'INR',amount,
      ratePlanId:'p',sessionId:'s',mockPayment:false,refunds:[{id:'refund'}],vouchers:[{status:'VOID'}],
      paymentOrder:null, session:{scheduleTemplateId:'d',scheduleTemplate:{sourcePayload:{...qa}}},
      economicsSnapshot:{vendorPayable:new Prisma.Decimal(850),finalAmount:amount,currency:'INR',
        ratePlanCommercialVersion:{ratePlanId:'p',sourcePayload:{...qa}}},
      operationalSnapshot:{scheduleTemplateId:'d',ratePlanSnapshot:{ratePlanCode:qa.testReference},
        cancellationPolicySnapshot:[{weather:'RESCHEDULE_OR_REFUND'}]},
      weatherReschedules:[{id:'o',originalSessionId:'s',refundAllowed:true,status:'REFUNDED',sourceCategory:null,
        resolvedAt:new Date(),openedById:'vendor',resolvedById:'agent',reason:'Heavy rain'}],
      events:[{eventType:'BOOKING_WEATHER_RESCHEDULE_OFFERED',actorRole:'VENDOR',actorUserId:'vendor',reason:'Heavy rain',metadata:{offerId:'o'}},
        {eventType:'BOOKING_WEATHER_REFUND_CHOSEN',actorRole:'TRAVEL_AGENT',actorUserId:'agent'}],
      financialEvents:[{type:'REFUND_CREATED',refundId:'refund',settlementAllocations:[]}]}};
}
it('reserves reconciliation for a non-impersonating Super Admin on the demo',()=>{
  expect(()=>requireDemoAdmin(admin)).not.toThrow();
  expect(()=>requireDemoAdmin({...admin,role:'ADMIN'})).toThrow();
  expect(()=>requireDemoAdmin({...admin,isImpersonating:true})).toThrow();
  process.env.VENDOR_PORTAL_URL='https://example.org';
  expect(()=>requireDemoAdmin(admin)).toThrow();
});
it('requires both QA markers, a recorded guest choice and no conflicting accounting evidence',()=>{
  expect(inspectHistory(fixture(),config).evidence).toBe('SIMULATE');
  expect(inspectHistory(fixture(),{...config,autoWeather:false}).evidence).toBe('BLOCKED');
  const changes:Array<(r:any)=>void>=[
    r=>r.booking.session.scheduleTemplate.sourcePayload.testReference='QA-wrong',
    r=>r.booking.economicsSnapshot.ratePlanCommercialVersion.sourcePayload.qaOnly=false,
    r=>r.booking.weatherReschedules[0].replacementSessionId='replacement',
    r=>r.booking.weatherReschedules[0].sourceCategory='SAFETY',
    r=>r.booking.events.pop(),r=>r.reviewDecision='APPROVED',r=>r.externalReference='paid',
    r=>r.booking.vouchers[0].status='CURRENT',r=>r.booking.financialEvents[0].settlementAllocations.push({status:'SETTLED'}),
    r=>r.booking.channel='VENDOR_WEBSITE',r=>r.booking.refunds.push({id:'other'}),
    r=>r.cancellation.cancellationCharge=amount,r=>r.amount=new Prisma.Decimal(50),
    r=>r.booking.paymentOrder={provider:'unverified'},r=>r.autoReason='WEATHER_REFUND_CHOSEN',
  ];
  for(const change of changes){const r=fixture();change(r);expect(inspectHistory(r,config).evidence).toBe('BLOCKED');}
});
it('accepts a matching gateway receipt without inventing a second capture',()=>{
  const r=fixture();
  r.booking.mockPayment=true;
  r.booking.paymentOrder={provider:gatewayId,bookingId:'b',amount,state:'CAPTURED',agentTenantId:'a',vendorTenantId:'v',
    outletId:'out',method:'CARD',version:1,events:[{action:'CAPTURE',version:1,state:'CAPTURED',reference:'ref',method:'CARD',
      receipt:{outcome:'CAPTURED',eventId:'ref'}}]};
  expect(inspectHistory(r,config).evidence).toBe('CAPTURED');
  r.booking.paymentOrder.events[0].receipt=null;
  expect(inspectHistory(r,config).evidence).toBe('BLOCKED');
});
function legacy() {
  const r=fixture(), b=r.booking;
  b.customerEmail='traveller@example.invalid';
  b.weatherReschedules[0].reason=b.events[0].reason='QA weather scenario';
  b.operationalSnapshot.ratePlanSnapshot.ratePlanCode='ACTIVITY-OPT-1';
  b.economicsSnapshot.ratePlanCommercialVersion.sourcePayload={};
  b.session.scheduleTemplate.sourcePayload={};
  b.financialEvents.push(...['BOOKING_CONFIRMED','BOOKING_CANCELLED'].map(type=>({type,settlementAllocations:[]})));
  return r;
}

it('limits assisted verification to corroborated legacy tests with clean accounting',()=>{
  expect(inspectHistory(legacy(),config).evidence).toBe('VERIFY_TEST');
  const changes:Array<(r:any)=>void>=[
    r=>r.booking.customerEmail='qa@real.org',
    r=>r.booking.customerEmail='user@example.invalid.org',
    r=>r.booking.events[0].reason=r.booking.weatherReschedules[0].reason='Rain',
    r=>r.booking.session.scheduleTemplateId='different',
    r=>r.booking.session.scheduleTemplate.sourcePayload.qaOnly=false,
    r=>r.booking.economicsSnapshot.ratePlanCommercialVersion.sourcePayload.testReference='QA-wrong',
    r=>r.booking.financialEvents.pop(),
    r=>r.booking.financialEvents[0].settlementAllocations.push({status:'RELEASED'}),
    r=>r.booking.mockPayment=true,r=>r.booking.paymentOrder={state:'OPEN'},
    r=>r.booking.redemption={id:'already-used'},r=>r.reviewedById='finance',r=>r.booking.events.pop(),
  ];
  for(const change of changes){const r=legacy();change(r);expect(inspectHistory(r,config).evidence).toBe('BLOCKED');}
});

it.each(['SIMULATE','VERIFY_TEST'] as const)('locks and queues the original refund once for %s',async evidence=>{
  const r=evidence==='VERIFY_TEST'?legacy():fixture();
  const tx:any={ $queryRaw:async()=>[{bookingId:'b'}], refund:{findUniqueOrThrow:async()=>r,update:jest.fn(({data})=>{
    if(data.autoReason) r.autoReason=data.autoReason;
  })},paymentGatewayConfig:{findUnique:async()=>config},agentWalletLedger:{findFirst:jest.fn()},
    paymentOrder:{create:jest.fn(({data})=>({...data,id:'order',version:0})),updateMany:async()=>({count:1})},
    paymentTransaction:{create:jest.fn()},booking:{update:jest.fn()},bookingWeatherReschedule:{update:jest.fn()},
    bookingEvent:{create:jest.fn()}};
  const audit={write:jest.fn()};
  const service=new CancellationService({$transaction:(fn:any)=>fn(tx)} as any,audit as any,{} as any,{} as any);
  const adjust=jest.spyOn(service as any,'recordRefundAdjustment').mockResolvedValue(undefined);
  const verification={confirmTest:true,verificationReason:'  Verified QA weather exercise  '};
  const submit=(expectedVersion=1)=>service.reconcileWeather(admin,r.id,{expectedVersion,evidence,
    ...(evidence==='VERIFY_TEST' && verification)});
  if(evidence==='VERIFY_TEST'){
    for(const fields of [{},{...verification,confirmTest:false},{confirmTest:true,verificationReason:'   short     '}]){
      await expect(service.reconcileWeather(admin,r.id,{expectedVersion:1,evidence,...fields})).rejects.toThrow('Confirm');
    }
    await expect(service.reconcileWeather(admin,r.id,{expectedVersion:1,evidence:'SIMULATE'})).rejects.toThrow('changed');
  }
  await expect(submit(2)).rejects.toThrow('changed');
  tx.agentWalletLedger.findFirst.mockResolvedValueOnce({id:'credit'});
  await expect(submit()).rejects.toThrow('Wallet');
  expect(tx.paymentOrder.create).not.toHaveBeenCalled();
  await submit();
  await expect(submit()).rejects.toThrow();
  expect(tx.paymentOrder.create).toHaveBeenCalledTimes(1);
  expect(tx.paymentTransaction.create.mock.calls[0][0].data).toMatchObject({state:'CAPTURED',method:'HISTORICAL_SIMULATION'});
  expect(adjust).toHaveBeenCalledTimes(1);
  expect(tx.booking.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({mockPayment:true})}));
  if(evidence==='VERIFY_TEST'){
    expect(audit.write).toHaveBeenCalledWith(tx,expect.objectContaining({reason:'Verified QA weather exercise',
      metadata:expect.objectContaining({evidence}),afterState:{mockPayment:true,confirmedTest:true}}));
  }
  expect(r.autoReason).toBe('WEATHER_REFUND_CHOSEN');
  expect(audit.write).toHaveBeenCalledWith(tx,expect.objectContaining({action:'DEMO_WEATHER_REFUND_RECONCILED',actor:admin}));
});

function scripted(partial:boolean) {
  const r=legacy(), b=r.booking, c=r.cancellation, kind=partial?'partial':'weather';
  const charge=partial?amount.div(2):new Prisma.Decimal(0);
  r.amount=amount.sub(charge);
  r.createdById=partial?'agent':'vendor';
  Object.assign(b,{productId:'product',customerName:'QA guest',customerEmail:'qa@example.invalid',
    idempotencyKey:'voya-new-qa-product-'+kind,weatherReschedules:[]});
  Object.assign(b.operationalSnapshot,{cancellationPolicyFingerprint:'policy',cancellationPolicySnapshot:[
    {weather:'FULL_REFUND',rules:[{unit:'days',value:1,refundPct:50}]}]});
  Object.assign(c,{reason:'Voya New synthetic '+kind+' refund',reasonCategory:partial?'CUSTOMER_REQUEST':'WEATHER',
    initiator:partial?'AGENT':'VENDOR',initiatedByTenantId:partial?'a':'v',initiatedByUserId:r.createdById,
    policyFingerprint:'policy',daysBeforeService:1,idempotencyKey:partial?'voya-new-refund-b':null,
    cancellationCharge:charge,refundEntitlement:r.amount,calculationSnapshot:partial?{policyFingerprint:'policy'}:{policy:'FULL_REFUND'},
    matchedPolicyRule:partial?{chargeType:'PERCENTAGE',chargeValue:50,refundPct:50}:{refundPct:100}});
  b.events=[{eventType:partial?'AGENT_CANCELLED':'VENDOR_CANCELLED',actorRole:partial?'TRAVEL_AGENT':'VENDOR',
    actorUserId:r.createdById,reason:c.reason}];
  b.financialEvents=[
    {type:'BOOKING_CONFIRMED',amount,status:'POSTED',settlementAllocations:[]},
    {type:'BOOKING_CANCELLED',amount:charge,status:'POSTED',settlementAllocations:[]},
    {type:'REFUND_CREATED',refundId:r.id,amount:r.amount,status:'PENDING',settlementAllocations:[]},
  ];
  return r;
}

it.each([true,false])('validates the original scripted policy and ledger for partial=%s',partial=>{
  expect(inspectHistory(scripted(partial),config)).toMatchObject({evidence:'VERIFY_TEST',script:{
    autoReason:partial?'QA_CUSTOMER_PARTIAL':'QA_WEATHER_FULL',finalVendor:new Prisma.Decimal(partial?425:0),
    retained:new Prisma.Decimal(partial?42.5:0)}});
  const changes:Array<(r:any)=>void>=[
    r=>r.booking.idempotencyKey='unrelated',r=>r.booking.customerEmail='qa@company.org',
    r=>r.booking.events[0].actorRole='ADMIN',r=>r.cancellation.policyFingerprint='wrong',
    r=>r.cancellation.matchedPolicyRule.refundPct=40,r=>r.booking.financialEvents[2].amount=amount.sub(100),
    r=>r.booking.financialEvents[1].settlementAllocations.push({status:'SETTLED'}),
    r=>r.booking.paymentOrder={state:'OPEN'},r=>r.booking.refunds.push({id:'second'}),
    r=>r.cancellation.cancellationCharge=amount,r=>r.booking.redemption={id:'used'},
  ];
  for (const change of changes){const r=scripted(partial);change(r);expect(inspectHistory(r,config).evidence).toBe('BLOCKED');}
});

it.each([true,false])('captures the original amount and refunds exactly the entitlement once for partial=%s',async partial=>{
  const r=scripted(partial), b=r.booking, c=r.cancellation;
  let order:any;
  const tx:any={
    $queryRaw:async()=>[{bookingId:b.id}],$queryRawUnsafe:async()=>[{id:r.id}],
    refund:{findUniqueOrThrow:async()=>r,update:({data}:any)=>Object.assign(r,data,{version:r.version+1})},
    paymentGatewayConfig:{findUnique:async()=>config},agentWalletLedger:{findFirst:async()=>null},
    paymentOrder:{create:({data}:any)=>b.paymentOrder=order={...data,id:'order',version:0,events:[]},
      updateMany:({data}:any)=>{Object.assign(order,data);return {count:1}},findUnique:()=>order},
    paymentTransaction:{create:({data}:any)=>order.events.push({...data,receipt:data.receipt.create})},
    booking:{findUnique:async()=>b,update:()=>{b.mockPayment=true}},bookingEvent:{create:jest.fn()},bookingCancellation:{update:jest.fn()},
    settlementEventAllocation:{findFirst:async()=>null},financialEvent:{create:({data}:any)=>({...data,id:'event'}),upsert:jest.fn()},
    cancellationVendorSettlementResolution:{create:({data}:any)=>c.vendorSettlementResolution={...data,
      finalVendorPayable:new Prisma.Decimal(data.finalVendorPayable)}},
    bookingWeatherReschedule:{updateMany:jest.fn()},
  };
  const service=new CancellationService({$transaction:(fn:any)=>fn(tx)} as any,{write:jest.fn()} as any,{enqueue:jest.fn()} as any,{} as any);
  const submit=()=>service.reconcileWeather(admin,r.id,{evidence:'VERIFY_TEST',expectedVersion:1,confirmTest:true,verificationReason:'Verified exact QA exercise'});
  await submit();
  await expect(submit()).rejects.toThrow();
  expect(c.vendorSettlementResolution.vendorAdjustmentAmount.toNumber()).toEqual(partial?-425:-850);
  expect(order.amount.toNumber()).toBe(935);
  const version=r.version;
  const run=()=>(service as any).refundTransition(null,r.id,'CONFIRM','MOCK_AUTO','test',undefined,version);
  order.events[0].amount=amount.sub(1);
  await expect(run()).rejects.toThrow('evidence changed');
  order.events[0].amount=amount;
  await run();await run();
  expect(order.events.map((e:any)=>[e.state,e.amount.toNumber()])).toEqual([
    ['CAPTURED',935],[partial?'PARTIALLY_REFUNDED':'REFUNDED',partial?467.5:935]]);
  expect(r.status).toBe('CONFIRMED');
});
