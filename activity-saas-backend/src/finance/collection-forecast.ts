import { Prisma, VendorRecovery } from '@prisma/client';
import { Action, Rules, assess, dayMs, decide, notice, thresholds } from './collections';
import { recoveryPlan, retention } from './recovery';

// Re-evaluate a synthetic case from scratch. This function has no database client.
export function forecast(policy:Rules,age:number,scenario:'OPEN'|'PAID'|'RESERVE'|'DEPOSIT'|Action){
  const now=new Date(),amount=new Prisma.Decimal(850);
  const row={id:'SIM',createdAt:new Date(+now-age*dayMs),amount,recovered:new Prisma.Decimal(0),
    writtenOff:new Prisma.Decimal(0),reserved:new Prisma.Decimal(0)} as VendorRecovery;
  const before=assess(row,policy,now);
  const hold=retention(new Prisma.Decimal(10000),10);
  const pool=scenario==='RESERVE'?hold:scenario==='DEPOSIT'?new Prisma.Decimal(500):new Prisma.Decimal(0);
  const allocation=recoveryPlan([row],pool);
  if(scenario==='RESERVE'||scenario==='DEPOSIT'||scenario==='PAID'){
    row.recovered=scenario==='PAID'?amount:allocation.deducted;
    if(row.recovered.eq(amount))row.closedAt=now;
  }else if(scenario!=='OPEN'){
    if(scenario==='EXTEND')row.requestType='REQUEST_PLAN';
    Object.assign(row,decide(row,policy,scenario,'Simulation',now,14));
  }
  const state=assess(row,policy,now),balance=amount.minus(row.recovered).minus(row.writtenOff);
  return {scenario,...state,days:thresholds(policy),balance,recovered:row.recovered,writtenOff:row.writtenOff,
    pool,remaining:allocation.net,caseOpen:before.overdue&&!row.closedAt,
    reminder:notice(state,policy,balance.toFixed(2),'INR'),request:row.requestType};
}
