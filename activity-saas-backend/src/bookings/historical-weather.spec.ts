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
  const adjust=jest.spyOn(service as any,'recordWeatherAdjustment').mockResolvedValue(undefined);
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
