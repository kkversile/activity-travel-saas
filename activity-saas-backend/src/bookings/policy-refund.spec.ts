import { Prisma } from '@prisma/client';
import { CancellationService } from './cancellation.service';
import { demoHost,gatewayId } from './payment-flow';
import { policySettings,PolicyReason } from './policy-refund';

const original=process.env;
beforeEach(()=>{process.env={...original,VOYA_NEW_PUBLIC_URL:demoHost,VENDOR_PORTAL_URL:demoHost};});
afterEach(()=>{process.env=original;});
const amount=new Prisma.Decimal(935);
const agent:any={role:'TRAVEL_AGENT',sub:'agent',tenantId:'a'};
const vendor:any={role:'VENDOR',sub:'vendor',tenantId:'v'};

function fixture(reason:PolicyReason) {
  const date=new Date(Date.now()+(reason==='CUSTOMER_FULL'?72:36)*3600000);
  const order:any={id:'order',bookingId:'b',amount,state:'CAPTURED',version:1,method:'UPI',
    agentTenantId:'a',vendorTenantId:'v',outletId:'o',provider:gatewayId,
    events:[{version:1,method:'UPI',action:'CAPTURE',state:'CAPTURED',amount,reference:'capture',
      receipt:{outcome:'CAPTURED',eventId:'capture'}}]};
  const booking:any={id:'b',bookingCode:'new-demo',version:1,status:'CONFIRMED',confirmedAt:new Date(),
    recordType:'CANONICAL',channel:'VOYA_AGENT',bookingMode:'INSTANT',mockPayment:true,amount,agentTenantId:'a',
    vendorTenantId:'v',outletId:'o',currency:'INR',serviceDate:date,vouchers:[],refunds:[{id:'r'}],paymentOrder:order,
    operationalSnapshot:{serviceTimezone:'Asia/Kolkata',cancellationPolicyFingerprint:'original',
      sessionSnapshot:{serviceDate:date.toISOString().slice(0,10),startsAt:date.toISOString()},
      cancellationPolicySnapshot:[{kind:'THRESHOLD_REFUND',rules:[{unit:'days',value:2,refundPct:100},
        {unit:'days',value:1,refundPct:50}],finalRefundPct:0,weather:'FULL_REFUND'}]},
    economicsSnapshot:{id:'econ',currency:'INR',finalAmount:amount,vendorPayable:new Prisma.Decimal(850)}};
  const config={enabled:true,autoDirectWeather:true,autoCustomerFull:true,autoCustomerPartial:true,autoRetry:true,retryLimit:3,notifyFinance:true};
  const empty=async()=>null;
  let cancellation:any;
  const refund:any={};
  const tx:any={
    $queryRawUnsafe:async()=>[booking],
    booking:{findUniqueOrThrow:async()=>booking,findUnique:async()=>booking,
      update:async()=>Object.assign(booking,{status:'CANCELLED'})},
    bookingCancellation:{findFirst:empty,findUnique:empty,create:async({data}:any)=>cancellation={...data,id:'c'},
      findUniqueOrThrow:async()=>({...cancellation,refund,financialEvents:[]}),update:empty},
    refund:{create:async({data}:any)=>Object.assign(refund,{...data,id:'r',version:1,reviewDecision:null}),
      findUniqueOrThrow:async()=>({...refund,booking,cancellation}),
      update:async({data}:any)=>Object.assign(refund,data)},
    paymentOrder:{findUnique:async()=>order,updateMany:async()=>({count:1})},
    paymentTransaction:{create:jest.fn()},paymentGatewayConfig:{findUnique:async()=>config},
    inventoryAllocation:{findMany:async()=>[{id:'i'}]},bookingWeatherReschedule:{updateMany:empty},
    financialEvent:{upsert:empty,create:async()=>({id:'fee'})},bookingEvent:{create:empty},
    settlementEventAllocation:{findFirst:jest.fn().mockResolvedValue(null)},
    cancellationVendorSettlementResolution:{create:jest.fn(({data})=>cancellation.vendorSettlementResolution={
      ...data,finalVendorPayable:new Prisma.Decimal(data.finalVendorPayable)})},
  };
  const service=new CancellationService({...tx,$transaction:(fn:any)=>fn(tx)},{write:empty} as any,
    {enqueue:empty} as any,{releaseAllocationInTransaction:empty} as any,undefined,
    {resolve:async()=>({outletIds:['o']})} as any);
  const cancel=async()=>{
    if(reason==='WEATHER_FULL') return service.operationalCancel(vendor,'b',{reason:'Rain',reasonCategory:'WEATHER'},'VENDOR');
    const policy=(service as any).calculate(booking,new Date());
    return service.agentCancel(agent,'b',{reason:'Customer request',acknowledged:true,reasonCategory:'CUSTOMER_REQUEST',
      expectedCancellationFingerprint:policy.cancellationFingerprint},'fresh');
  };
  const run=()=>(service as any).refundTransition(null,'r','CONFIRM','MOCK_AUTO','test',undefined,1);
  return {tx,order,booking,refund,config,cancel,run};
}

describe.each(Object.keys(policySettings) as PolicyReason[])('%s',reason=>{
  it('queues from ordinary checkout and completes once, with no admin action',async()=>{
    const {tx,refund,cancel,run}=fixture(reason);
    await cancel();
    expect(refund.autoReason).toBe(reason);
    expect(refund.autoRetryLimit).toBe(3);
    expect(refund.nextAttemptAt).toBeInstanceOf(Date);
    const partial=reason==='CUSTOMER_PARTIAL';
    const resolution=tx.cancellationVendorSettlementResolution.create.mock.calls[0][0].data;
    expect(resolution.finalVendorPayable).toBe(partial?425:0);
    expect(resolution.vendorAdjustmentAmount.toNumber()).toBe(partial?-425:-850);
    await run();await run();
    expect(tx.paymentTransaction.create).toHaveBeenCalledTimes(1);
    expect(tx.paymentTransaction.create.mock.calls[0][0].data).toMatchObject({
      amount:partial?amount.div(2):amount,state:partial?'PARTIALLY_REFUNDED':'REFUNDED',actor:'SYSTEM_AUTO_REFUND'});
    expect(refund.status).toBe('CONFIRMED');
    expect(refund.reviewDecision).toBeNull();
  });
  it('respects its own switch and leaves the refund for Finance',async()=>{
    const {config,cancel,refund,tx}=fixture(reason);
    config[policySettings[reason]]=false;
    await cancel();
    expect(refund.status).toBe('PENDING');
    expect(refund.autoReason).toBeUndefined();
    expect(tx.cancellationVendorSettlementResolution.create).not.toHaveBeenCalled();
  });
  it('checks capture and original policy again at execution',async()=>{
    const {cancel,run,order,tx,booking}=fixture(reason);
    await cancel();
    order.events[0].receipt.eventId='bad';
    await expect(run()).rejects.toThrow('changed');
    order.events[0].receipt.eventId='capture';
    booking.operationalSnapshot.cancellationPolicyFingerprint='bad';
    await expect(run()).rejects.toThrow('changed');
    expect(tx.paymentTransaction.create).not.toHaveBeenCalled();
  });
});

it('uses only the proportional difference as recovery after a previous settlement',async()=>{
  const {tx,cancel}=fixture('CUSTOMER_PARTIAL');
  tx.settlementEventAllocation.findFirst.mockResolvedValue({id:'paid'});
  await cancel();
  expect(tx.cancellationVendorSettlementResolution.create.mock.calls[0][0].data).toMatchObject({
    reference:'CUSTOMER_RECOVERY:c',vendorAdjustmentAmount:new Prisma.Decimal(-425)});
});

it('never queues unmatched captures, historical simulations or redeemed bookings',async()=>{
  for(const change of [(b:any)=>b.paymentOrder.method='HISTORICAL_SIMULATION',(b:any)=>b.paymentOrder.amount=amount.sub(1),
    (b:any)=>b.paymentOrder.events.push({action:'REFUND'}),(b:any)=>b.redemption={id:'used'}]){
    const {booking,cancel,refund}=fixture('CUSTOMER_PARTIAL');
    change(booking);
    await cancel();
    expect(refund.autoReason).toBeUndefined();
  }
});
