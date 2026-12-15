import { Prisma, VendorRecovery } from '@prisma/client';
import { allowNew, assess, dayMs, decide, defaults, rules, validate } from './collections';
import { forecast } from './collection-forecast';
import { applyProtection, available, recoveryPlan, retention, returnFunds } from './recovery';
import { demoHost } from '../bookings/payment-flow';

const D=Prisma.Decimal,now=new Date();
const debt=(days:number)=>({id:'debt',createdAt:new Date(+now-days*dayMs),amount:new D(850),reserved:new D(0),
  recovered:new D(0),writtenOff:new D(0),vendorTenantId:'v',outletId:'a'} as VendorRecovery);
it.each([[0,'Outstanding'],[7,'First reminder'],[15,'Second reminder'],[25,'Final warning'],[30,'Overdue'],
  [45,'Restricted'],[60,'Suspension review'],[90,'Collections review']] as const)('day %i only changes eligibility', (day,stage)=>{
  const result=forecast(defaults,day,'OPEN');
  expect(result.stage).toBe(stage);
  expect(result.suspended).toBe(false);
  expect(result.caseOpen).toBe(day>=30);
  expect(result.restricted).toBe(day>=45);
  expect(result.balance.toNumber()).toBe(850);
  expect(result.reminder?.channels.length??0).toBe(day<7?0:day<15?2:3);
});
it('rejects out of order rules and uses configured cutoffs',()=>{
  expect(()=>validate({...defaults,secondNoticeDays:30})).toThrow();
  expect(forecast(rules({restrictDays:40}),42,'OPEN').restricted).toBe(true);
  expect(forecast(defaults,36,'OPEN').reminder?.milestone).toBe(forecast(defaults,30,'OPEN').reminder?.milestone);
  expect(forecast(defaults,37,'OPEN').reminder?.milestone).not.toBe(forecast(defaults,30,'OPEN').reminder?.milestone);
});
it('protects balances under dispute, supports an extension and resumes when it lapses',()=>{
  const row=debt(65);
  Object.assign(row,decide(row,defaults,'DISPUTE','Review amount',now));
  expect(recoveryPlan([row],new D(850)).deducted.toNumber()).toBe(0);
  expect(()=>decide(row,defaults,'SUSPEND','unpaid',now)).toThrow();
  Object.assign(row,decide(row,defaults,'EXTEND','Agreed terms',now,14));
  expect(assess(row,defaults,now).restricted).toBe(false);
  expect(assess(row,defaults,new Date(+now+14*dayMs)).canSuspend).toBe(true);
});
it('requires explicit suspension and lets bookings resume after clearance',async()=>{
  const before=process.env;
  try{
    process.env={...before,VOYA_NEW_PUBLIC_URL:demoHost,VENDOR_PORTAL_URL:demoHost};
    const row=debt(60);
    const tx:any={vendorRecovery:{findMany:async()=>row.closedAt?[]:[row]},paymentGatewayConfig:{findUnique:async()=>defaults}};
    await expect(allowNew(tx,'v','product')).rejects.toThrow();
    await expect(allowNew(tx,'v','promotion')).rejects.toThrow();
    await allowNew(tx,'v','booking');
    Object.assign(row,decide(row,defaults,'SUSPEND','No response',now));
    await expect(allowNew(tx,'v','booking')).rejects.toThrow();
    row.closedAt=now;
    await allowNew(tx,'v','booking');
  }finally{process.env=before}
});
it('requires 90 days, no reservation and a reason to write off the residual only',()=>{
  const row=debt(90);
  expect(()=>forecast(defaults,89,'WRITE_OFF')).toThrow();
  expect(()=>decide(row,defaults,'WRITE_OFF','  ',now)).toThrow();
  row.reserved=new D(10);
  expect(()=>decide(row,defaults,'WRITE_OFF','Uncollectible',now)).toThrow();
  row.reserved=new D(0);row.recovered=new D(250);
  Object.assign(row,decide(row,defaults,'WRITE_OFF','Uncollectible',now));
  expect(row.writtenOff.toNumber()).toBe(600);
  expect(available(row).toNumber()).toBe(0);
  expect(assess(row,defaults,now).stage).toBe('Written off');
  expect(()=>decide(row,defaults,'WRITE_OFF','Duplicate',now)).toThrow();
});
it('applies only funded protection and returns only the residual once',async()=>{
  const row=debt(90),fund={id:'hold',kind:'RESERVE',remaining:retention(new D(10000),10),returnedAt:null};
  const audit:any={write:jest.fn()},tx:any={$queryRaw:async()=>row.closedAt?[]:[row],recoveryEntry:{create:jest.fn()},
    vendorRecovery:{update:async({data}:any)=>Object.assign(row,data),count:async()=>row.closedAt?0:1},
    securityFund:{findMany:async()=>fund.returnedAt?[]:[fund],update:async({data}:any)=>Object.assign(fund,data)}};
  await returnFunds(tx,audit,'v','a');expect(fund.returnedAt).toBeNull();
  await applyProtection(tx,audit,'v','a','INR');
  await applyProtection(tx,audit,'v','a','INR');
  expect(tx.recoveryEntry.create).toHaveBeenCalledTimes(1);
  expect(row.closedAt).toBeTruthy();
  expect(fund.remaining.toNumber()).toBe(150);
  expect(await returnFunds(tx,audit,'v','a')).toBe(1);
  expect(await returnFunds(tx,audit,'v','a')).toBe(0);
});
