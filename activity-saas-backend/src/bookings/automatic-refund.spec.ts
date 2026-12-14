import { Booking, PaymentGatewayConfig, PaymentOrder, Prisma, Refund } from '@prisma/client';
import { automaticReason, validAutomaticRefund, afterFailure, weatherEnabled, weatherChoice } from './automatic-refund';
import { CancellationService } from './cancellation.service';
import { demoHost, gatewayId } from './payment-flow';
import { refundReviewState } from './refund-review';

const amount = new Prisma.Decimal(935);
const booking = { id:'b',agentTenantId:'a',mockPayment:true,recordType:'CANONICAL',channel:'VOYA_AGENT',
  status:'VENDOR_REJECTED',bookingMode:'VENDOR_CONFIRMATION',currency:'INR',amount } as Booking;
const config = { enabled:true,autoReject:true,autoExpiry:true } as PaymentGatewayConfig;
const order = { id:'payment',version:1,agentTenantId:'a',bookingId:'b',method:'CARD',provider:gatewayId,state:'CAPTURED',amount } as PaymentOrder;
const refund = { id:'r',bookingId:'b',version:1,status:'PENDING',currency:'INR',autoReason:booking.status,
  autoAttempts:0,autoRetryLimit:1,nextAttemptAt:new Date(0),amount } as Refund;
const oldEnv=process.env;
beforeEach(()=>{process.env={...oldEnv,VOYA_NEW_PUBLIC_URL:demoHost,VENDOR_PORTAL_URL:demoHost};});
afterEach(()=>{process.env=oldEnv;});

it('routes each vendor outcome independently and protects manual reviews',()=>{
  const expired={...booking,status:'CONFIRMATION_EXPIRED' as const};
  expect(automaticReason(booking,config)).toBe('VENDOR_REJECTED');
  expect(automaticReason(expired,config)).toBe('CONFIRMATION_EXPIRED');
  expect(automaticReason(booking,{...config,autoReject:false})).toBeNull();
  expect(automaticReason(expired,{...config,autoExpiry:false})).toBeNull();
  expect(automaticReason(booking,{...config,enabled:false})).toBeNull();
  expect(automaticReason(booking,null)).toBeNull();
  for(const change of [{bookingMode:'MANUAL_ON_REQUEST'},{channel:'VENDOR_WEBSITE'},{status:'CANCELLED'},
    {status:'CONFIRMED'},{status:'PENDING_VENDOR_CONFIRMATION'},{mockPayment:false},{currency:'USD'}])
    expect(automaticReason({...booking,...change} as Booking,config)).toBeNull();
  expect(refundReviewState({...refund,booking})).toBe('AUTOMATIC');
  expect(refundReviewState({...refund,autoReason:null,booking})).toBe('AWAITING_REVIEW');
});

it('requires the original full captured payment and matching tenant',()=>{
  expect(validAutomaticRefund(refund,booking,order)).toBe(true);
  for(const change of [{agentTenantId:'other'},{provider:'other'},{bookingId:'other'},
    {amount:new Prisma.Decimal(500)},{state:'REFUNDED'},{state:'PENDING'}])
    expect(validAutomaticRefund(refund,booking,{...order,...change})).toBe(false);
});

function fixture(){
  const data:any={...refund,booking,cancellation:{financialState:'REFUND_PENDING',cancellationCharge:new Prisma.Decimal(0),refundEntitlement:amount}};
  const tx:any={
    $queryRawUnsafe:jest.fn().mockResolvedValue([{id:'r'}]),
    refund:{findUniqueOrThrow:async()=>({...data}),update:jest.fn(({data:d})=>Object.assign(data,{status:d.status,version:data.version+1})),
      updateMany:jest.fn(({data:d})=>{Object.assign(data,d,{version:data.version+1});return {count:1}})},
    paymentOrder:{findUnique:async()=>order,updateMany:async()=>({count:1})},paymentTransaction:{create:jest.fn()},
    financialEvent:{upsert:jest.fn()},bookingEvent:{create:jest.fn()},bookingCancellation:{update:jest.fn()}
  };
  const outbox={enqueue:jest.fn()};
  const service=new CancellationService({$transaction:(run:any)=>run(tx)} as any,{write:jest.fn()} as any,outbox as any,{} as any);
  return {data,tx,service,outbox};
}

it('blocks manual completion and writes exactly one gateway receipt on a replay',async()=>{
  const {service,tx}=fixture();
  await expect(service.confirmRefund({sub:'finance'} as any,'r',{externalReference:'MOCK_AUTO'} as any)).rejects.toThrow('Automatic refunds');
  const run=()=>(service as any).refundTransition(null,'r','CONFIRM','MOCK_AUTO','Full refund',undefined,1);
  await run();await run();
  expect(tx.paymentTransaction.create).toHaveBeenCalledTimes(1);
  expect(tx.paymentTransaction.create.mock.calls[0][0].data).toMatchObject({actor:'SYSTEM_AUTO_REFUND',state:'REFUNDED',method:'CARD'});
  expect(tx.financialEvent.upsert).toHaveBeenCalledTimes(1);
  expect(tx.bookingCancellation.update.mock.calls[0][0].data.financialState).toBe('REFUNDED');
});

it('retries with backoff and sends one failure to Finance after exhaustion',async()=>{
  expect(afterFailure(0,0,new Date(0)).nextAttemptAt).toBeNull();
  expect(afterFailure(1,3,new Date(0)).nextAttemptAt?.getTime()).toBe(30000);
  const {service,data,outbox}=fixture();
  const defer=(v:number)=>(service as any).deferAutomaticRefund('r',v);
  await defer(1); await defer(1);
  expect(data.autoAttempts).toBe(1);
  expect(data.status).toBe('PENDING');
  await defer(2); await defer(2);
  expect(data.status).toBe('FAILED');
  expect(data.nextAttemptAt).toBeNull();
  expect(outbox.enqueue).toHaveBeenCalledTimes(1);
});

describe('Weather refunds', () => {
  const enabled = {...config,autoWeather:true};
  const cancelled = {...booking,status:'CANCELLED'} as Booking;
  const choice = {...refund,autoReason:weatherChoice};

  it.each(['INSTANT','VENDOR_CONFIRMATION'])('requires a verified guest choice and matching capture for %s', mode=>{
    const row = {...cancelled,bookingMode:mode} as Booking;
    expect(weatherEnabled(row,enabled)).toBe(true);
    expect(weatherEnabled(row,{...enabled,autoWeather:false})).toBe(false);
    expect(validAutomaticRefund(choice,row,order)).toBe(false);
    expect(validAutomaticRefund(choice,row,order,true)).toBe(true);
    expect(validAutomaticRefund(choice,row,{...order,state:'REFUNDED'},true)).toBe(false);
    expect(validAutomaticRefund(choice,{...row,status:'WEATHER_RESCHEDULING'},order,true)).toBe(false);
    expect(validAutomaticRefund(choice,{...row,status:'CONFIRMED'},order,true)).toBe(false);
    expect(weatherEnabled({...row,channel:'VENDOR_WEBSITE'},enabled)).toBe(false);
    expect(weatherEnabled({...row,mockPayment:false},enabled)).toBe(false);
  });

  it('checks the recorded offer again and does not replay a successful payment',async()=>{
    const {service,tx,data}=fixture();
    Object.assign(data,{booking:cancelled,autoReason:weatherChoice});
    Object.assign(data.cancellation,{initiator:'VENDOR',reasonCategory:'WEATHER',calculationSnapshot:{policy:weatherChoice,weatherOfferId:'rain'}});
    const lookup=jest.fn().mockResolvedValueOnce(null).mockResolvedValue({id:'rain'});
    tx.bookingWeatherReschedule={findFirst:lookup,updateMany:jest.fn()};
    const run=()=>(service as any).refundTransition(null,'r','CONFIRM','MOCK_AUTO','Full refund',undefined,1);
    await expect(run()).rejects.toThrow('Payment linkage changed');
    expect(tx.paymentTransaction.create).not.toHaveBeenCalled();
    await run(); await run();
    expect(lookup.mock.calls[0][0].where).toMatchObject({sourceCategory:'WEATHER',refundAllowed:true,status:'REFUND_REQUESTED',replacementSessionId:null});
    expect(tx.paymentTransaction.create).toHaveBeenCalledTimes(1);
    expect(tx.bookingWeatherReschedule.updateMany).toHaveBeenCalledWith({where:{bookingId:'b',status:'REFUND_REQUESTED'},data:{status:'REFUNDED'}});
  });

  it('keeps a weather choice pending until retries are exhausted',async()=>{
    const {service,tx,data,outbox}=fixture();
    Object.assign(data,{booking:cancelled,autoReason:weatherChoice});
    tx.bookingWeatherReschedule={updateMany:jest.fn()};
    await (service as any).deferAutomaticRefund('r',1);
    expect(tx.bookingWeatherReschedule.updateMany).not.toHaveBeenCalled();
    await (service as any).deferAutomaticRefund('r',2);
    expect(tx.bookingWeatherReschedule.updateMany.mock.calls[0][0].data.status).toBe('REFUND_FAILED');
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
  });

  it.each([true,false])('reverses only the vendor amount, prior settlement %s',async paid=>{
    const {service,tx}=fixture();
    tx.settlementEventAllocation={findFirst:async()=>paid?{id:'paid'}:null};
    tx.financialEvent.create=jest.fn().mockResolvedValue({id:'adjustment'});
    tx.cancellationVendorSettlementResolution={create:jest.fn()};
    await (service as any).recordWeatherAdjustment(tx,{...booking,economicsSnapshot:{id:'e',vendorPayable:850}},'cancel','offer',new Date());
    const row=tx.cancellationVendorSettlementResolution.create.mock.calls[0][0].data;
    expect(row.reference).toBe(paid?'WEATHER_RECOVERY:offer':'WEATHER_REVERSAL:offer');
    expect(row.vendorAdjustmentAmount.toString()).toBe('-850');
    expect(row.finalVendorPayable).toBe(0);
  });
});

it.each([
  ['WEATHER',true,true],['WEATHER',false,false],['SAFETY',true,false],[null,true,false],
] as const)('queues one guest choice for %s with the switch set to %s',async (sourceCategory,autoWeather,automatic)=>{
  const {service,tx}=fixture();
  const row:any={...booking, vendorTenantId:'v',status:'WEATHER_RESCHEDULING',serviceDate:new Date(),
    operationalSnapshot:{cancellationPolicySnapshot:[{kind:'THRESHOLD_REFUND',weather:'RESCHEDULE_OR_REFUND'}]},
    economicsSnapshot:{vendorPayable:new Prisma.Decimal(850)}};
  const offer:any={id:'rain',bookingId:'b',refundAllowed:true,status:'PENDING',sourceCategory};
  let existing:any=null;
  tx.booking={findUniqueOrThrow:async()=>row,findUnique:async()=>row,update:async()=>({...row,status:'CANCELLED'})};
  tx.bookingWeatherReschedule={findFirst:async()=>offer,update:async({data}:any)=>Object.assign(offer,data)};
  tx.bookingCancellation={findUnique:async()=>existing,create:async({data}:any)=>(existing={id:'cancel',...data})};
  tx.paymentGatewayConfig={findUnique:async()=>({...config,autoWeather,autoRetry:true,retryLimit:3})};
  const create=jest.spyOn(service as any,'createRefund').mockResolvedValue(refund);
  const adjust=jest.spyOn(service as any,'recordWeatherAdjustment').mockResolvedValue(undefined);
  const choose=()=>service.weatherRefund({role:'TRAVEL_AGENT',tenantId:'a',sub:'agent'} as any,'b','rain');
  await choose();await choose();
  expect(offer.status).toBe('REFUND_REQUESTED');
  expect(create).toHaveBeenCalledTimes(1);
  expect(adjust).toHaveBeenCalledTimes(automatic?1:0);
  expect(tx.refund.update).toHaveBeenCalledTimes(automatic?1:0);
  if(automatic) expect(tx.refund.update.mock.calls[0][0].data.autoReason).toBe(weatherChoice);
});
