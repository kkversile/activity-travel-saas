import { Prisma } from '@prisma/client';
import { completeOffsets, lockPlan, openRecovery, recoveryPlan, repay, reservePlan } from './recovery';
import { RecoveryController } from './recovery.controller';
import { demoHost } from '../bookings/payment-flow';
const D=Prisma.Decimal;
const owner:any={role:'VENDOR',sub:'owner',tenantId:'v',organizationRole:'OWNER'};
const audit:any={write:jest.fn()};
function debt(id:string,amount:number):any{
  return {id,amount:new D(amount),recovered:new D(0),reserved:new D(0),vendorTenantId:'v',outletId:'branch'};
}
function fixture(){
  const row=debt('one',850),entries:any[]=[];
  const tx:any={
    $queryRaw:jest.fn(async()=>[row]),paymentGatewayConfig:{findUnique:async()=>({enabled:true})},
    vendorRecovery:{update:async({data}:any)=>{
      if(data.recovered)row.recovered=data.recovered;
      if(data.reserved?.increment)row.reserved=row.reserved.plus(data.reserved.increment);
      if(data.reserved?.decrement)row.reserved=row.reserved.minus(data.reserved.decrement);
      if(data.closedAt)row.closedAt=data.closedAt;
      return row;
    }},
    recoveryEntry:{create:async({data}:any)=>entries.push({...data,id:String(entries.length)}),
      findUnique:async({where}:any)=>entries.find(e=>e.reference===where.reference),
      findMany:async({where}:any)=>entries.filter(e=>e.batchId===where.batchId&&!e.appliedAt),
      updateMany:async({where,data}:any)=>{const e=entries.find(r=>r.id===where.id&&!r.appliedAt);if(!e)return {count:0};
        e.appliedAt=data.appliedAt;return {count:1}}}
  };
  return {row,entries,tx};
}

it.each([[425,2000,1575],[850,2000,1150],[850,0,0],[850,300,0]])('caps recovery %s at earnings %s',(amount,earnings,net)=>{
  const result=recoveryPlan([debt('one',amount)],new D(earnings));
  expect(result.net.toNumber()).toBe(net);
  expect(result.deducted.toNumber()).toBe(earnings-net);
});
it('uses oldest first with paise precision',()=>{
  const result=recoveryPlan([debt('one',425.25),debt('two',850)],new D('500.55'));
  expect(result.slices.map(s=>s.amount.toString())).toEqual(['425.25','75.3']);
});
it('settles zero batches immediately and credits the final balance only once after release',async()=>{
  const {tx,row,entries}=fixture();
  for(const earnings of [300,400,1000]){
    const plan=await lockPlan(tx,'v','branch','INR',new D(earnings));
    await reservePlan(tx,audit,owner,'b'+earnings,plan);
  }
  expect(entries.map(e=>e.amount.toNumber())).toEqual([300,400,150]);
  expect(row.recovered.toNumber()).toBe(700);
  expect(row.reserved.toNumber()).toBe(150);
  expect(recoveryPlan([row],new D(300)).deducted.toNumber()).toBe(0);
  await completeOffsets(tx,audit,owner,'b1000');
  await completeOffsets(tx,audit,owner,'b1000');
  expect(row.recovered.toNumber()).toBe(850);
  expect(row.reserved.toNumber()).toBe(0);
  expect(row.closedAt).toBeInstanceOf(Date);
});
it('does not open a recovery for an unpaid reversal',async()=>{
  const tx:any={$queryRaw:jest.fn(async()=>[]),securityFund:{findMany:async()=>[]},cancellationVendorSettlementResolution:{findUnique:async()=>({reference:'CUSTOMER_REVERSAL:x'})}};
  await expect(openRecovery(tx,audit,'r','c')).resolves.toBeUndefined();
});
it.each(['WEATHER','CUSTOMER'])('links %s recovery to settled allocation and confirmed refund',async kind=>{
  const tx:any={$queryRaw:jest.fn(async()=>[]),securityFund:{findMany:async()=>[]},cancellationVendorSettlementResolution:{findUnique:async()=>({id:'link',reference:kind+'_RECOVERY:x',
    bookingId:'b',vendorTenantId:'v',vendorAdjustmentAmount:new D(-425),financialEvent:{outletId:'branch',currency:'INR'}})},
    settlementEventAllocation:{findFirst:async()=>({batchId:'paid',batch:{payout:{mockTransfer:true}}})},
    vendorRecovery:{create:jest.fn(async()=>({id:'debt'}))}};
  await openRecovery(tx,audit,'r','c');
  expect(tx.vendorRecovery.create).toHaveBeenCalledWith({data:expect.objectContaining({amount:new D(425),resolutionId:'link',originalBatchId:'paid',refundId:'r',outletId:'branch'})});
});
it('limits repayments to the owner',async()=>{
  const c=new RecoveryController({} as any,audit,{} as any,{} as any);
  await expect(c.payment({...owner,organizationRole:'VIEWER'},'one',{amount:'1',key:'a'})).rejects.toThrow();
});
it('rejects cross-tenant and reserved amounts and replays the same mock receipt',async()=>{
  const {tx,row,entries}=fixture();
  const before=process.env;
  try{
    process.env={...before,VOYA_NEW_PUBLIC_URL:demoHost,VENDOR_PORTAL_URL:demoHost};
    row.reserved=new D(100);
    await expect(repay(tx,audit,{...owner,tenantId:'other'},'one','a',new D(100))).rejects.toThrow();
    await expect(repay(tx,audit,owner,'one','a',new D(751))).rejects.toThrow();
    await repay(tx,audit,owner,'one','a',new D(750));
    await repay(tx,audit,owner,'one','a',new D(750));
    await expect(repay(tx,audit,owner,'one','a',new D(10))).rejects.toThrow();
    expect(entries).toHaveLength(1);
    expect(row.recovered.toNumber()).toBe(750);
  }finally{process.env=before}
});

it('issues one in-app reminder and one escalation only for eligible open balances',async()=>{
  const before=process.env;
  try{
    process.env={...before,NODE_ENV:'development',DISABLE_SCHEDULED_WORKERS:'false',VOYA_NEW_PUBLIC_URL:demoHost,VENDOR_PORTAL_URL:demoHost};
    const debtAt=(age:number,closedAt:Date|null=null)=>({id:String(age),vendorTenantId:'v',createdAt:new Date(Date.now()-age*86400000),closedAt,remindedAt:null,escalatedAt:null});
    const records=[debtAt(3),debtAt(10),debtAt(31),debtAt(32,new Date())];
    const keys=new Set<string>();
    const db:any={paymentGatewayConfig:{findUnique:async()=>({enabled:true,recoveryReminderDays:7,recoveryOverdueDays:30})},
      vendorOutlet:{findMany:async()=>[]},
      vendorRecovery:{findMany:async({where}:any)=>records.filter(r=>!r.closedAt&&r.createdAt<=where.createdAt.lte),
        update:async({where,data}:any)=>Object.assign(records.find(r=>r.id===where.id)!,data)},
      $queryRaw:async(_:any,id:string)=>[Object.assign(records.find(r=>r.id===id)!,{amount:new D(850),recovered:new D(0)})],
      recoveryNotice:{createMany:async({data:[entry]}:any)=>{
        const key=entry.recoveryId+entry.milestone;
        if(keys.has(key))return {count:0};
        keys.add(key);return {count:1};
      }},
      $transaction:(fn:any)=>fn(db)};
    const log={write:jest.fn()};
    const c=new RecoveryController(db,log as any,{} as any,{} as any);
    await c.reminders();await c.reminders();
    expect(log.write.mock.calls.map(([,event])=>event.action)).toEqual(['VENDOR_RECOVERY_REMINDER','VENDOR_RECOVERY_ESCALATED','VENDOR_RECOVERY_REMINDER']);
    expect(records[2].escalatedAt).toBeInstanceOf(Date);
    expect(records[3].remindedAt).toBeNull();
  }finally{process.env=before}
});
