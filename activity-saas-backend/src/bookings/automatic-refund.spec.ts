import { Booking, PaymentGatewayConfig, PaymentOrder, Prisma, Refund } from '@prisma/client';
import { automaticReason, validAutomaticRefund, afterFailure } from './automatic-refund';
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
