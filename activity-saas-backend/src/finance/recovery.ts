import { ConflictException } from '@nestjs/common';
import { Prisma, VendorRecovery } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { gatewayId, simulationAvailable } from '../bookings/payment-flow';

type Tx = Prisma.TransactionClient;
const D = Prisma.Decimal;
export const available = (row: VendorRecovery) => row.amount.minus(row.recovered).minus(row.reserved);
export const dayMs=86400000;

export function recoveryPlan(rows: VendorRecovery[], earnings: Prisma.Decimal) {
  let left=earnings;
  const slices:{id:string,amount:Prisma.Decimal}[]=[];
  for(const row of rows) {
    if(left.lte(0)) break;
    const amount=D.min(available(row),left);
    if(amount.lte(0)) continue;
    slices.push({id:row.id,amount});
    left=left.minus(amount);
  }
  return {slices, net:left, deducted:earnings.minus(left)};
}

// Called only after the gateway confirms the refund in the same transaction.
export async function openRecovery(tx:Tx,audit:AuditService,refundId:string,cancellationId:string) {
  const resolution=await tx.cancellationVendorSettlementResolution.findUnique({
    where:{cancellationId}, include:{financialEvent:true}
  });
  if(!resolution || !/^(CUSTOMER|WEATHER)_RECOVERY:/.test(resolution.reference)) return;
  const {vendorTenantId,bookingId,financialEvent:event}=resolution;
  const amount=resolution.vendorAdjustmentAmount.negated();
  if(!amount.gt(0)) return;
  const prior=await tx.settlementEventAllocation.findFirst({
    where:{status:'SETTLED',financialEvent:{bookingId,type:'BOOKING_CONFIRMED'},
      batch:{vendorTenantId,outletId:event.outletId,currency:event.currency}},
    include:{batch:{select:{payout:{select:{mockTransfer:true}},status:true,batchCode:true}}}
  });
  if(!event.outletId || !prior || !(prior.batch.payout?.mockTransfer ||
    (prior.batch.status==='CLOSED_NO_PAYOUT' && prior.batch.batchCode.startsWith('TEST-'))))
    throw new ConflictException('Missing original test settlement');
  const row=await tx.vendorRecovery.create({data:{resolutionId:resolution.id,refundId,vendorTenantId,
    originalBatchId:prior.batchId,outletId:event.outletId,currency:event.currency,amount}});
  await audit.write(tx,{tenantId:vendorTenantId,action:'VENDOR_RECOVERY_OPENED',entityType:'VendorRecovery',
    entityId:row.id,metadata:{refundId,originalBatchId:prior.batchId,amount:amount.toString()}});
}

export async function lockPlan(tx:Tx,vendorTenantId:string,outletId:string,currency:string,earnings:Prisma.Decimal) {
  const rows=await tx.$queryRaw<VendorRecovery[]>`
    SELECT * FROM "VendorRecovery" WHERE "vendorTenantId"=${vendorTenantId}
      AND "outletId"=${outletId} AND "currency"=${currency} AND "closedAt" IS NULL
    ORDER BY "createdAt","id" FOR UPDATE`;
  return recoveryPlan(rows,earnings);
}

export async function reservePlan(tx:Tx,audit:AuditService,user:AuthUser,batchId:string,
    plan:ReturnType<typeof recoveryPlan>) {
  for(const {id,amount} of plan.slices) {
    const row=await tx.vendorRecovery.update({where:{id},data:{reserved:{increment:amount}}});
    await tx.recoveryEntry.create({data:{batchId,recoveryId:id,amount,actorId:user.sub,reference:'OFFSET:'+batchId+':'+id}});
    await audit.write(tx,{actor:user,tenantId:row.vendorTenantId,action:'VENDOR_RECOVERY_RESERVED',
      entityType:'VendorRecovery',entityId:id,metadata:{batchId,amount:amount.toString()}});
  }
  if(plan.net.isZero()) await completeOffsets(tx,audit,user,batchId);
}

// A failed or rejected transfer keeps its reservation for the SAME batch on retry.
// Moving reserved to recovered is atomic with release. A zero-net batch closes immediately.
export async function completeOffsets(tx:Tx,audit:AuditService,user:AuthUser,batchId:string) {
  const entries=await tx.recoveryEntry.findMany({where:{batchId,appliedAt:null},orderBy:{recoveryId:'asc'}});
  for(const entry of entries){
    const appliedAt=new Date();
    const claim=await tx.recoveryEntry.updateMany({where:{id:entry.id,appliedAt:null},data:{appliedAt}});
    if(!claim.count) continue;
    const row=await lockDebt(tx,entry.recoveryId);
    if(row.reserved.lt(entry.amount)) throw new ConflictException('Recovery reservation changed');
    await postCredit(tx,audit,user,row,entry.amount,entry.reference,appliedAt,true);
  }
}

async function lockDebt(tx:Tx,id:string) {
  const [row]=await tx.$queryRaw<VendorRecovery[]>`SELECT * FROM "VendorRecovery" WHERE "id"=${id} FOR UPDATE`;
  if(!row) throw new ConflictException('Recovery unavailable');
  return row;
}

async function postCredit(tx:Tx,audit:AuditService,user:AuthUser,row:VendorRecovery,amount:Prisma.Decimal,
    reference:string,at:Date,offset:boolean) {
  const recovered=row.recovered.plus(amount);
  await tx.vendorRecovery.update({where:{id:row.id},data:{recovered,
    ...(offset?{reserved:{decrement:amount}}:{}),closedAt:recovered.eq(row.amount)?at:null}});
  await audit.write(tx,{actor:user,tenantId:row.vendorTenantId,entityType:'VendorRecovery',entityId:row.id,
    action:offset?'VENDOR_RECOVERY_DEDUCTED':'VENDOR_RECOVERY_MOCK_REPAID',
    metadata:{reference,amount:amount.toString(),balance:row.amount.minus(recovered).toString()}});
}

export async function repay(tx:Tx,audit:AuditService,user:AuthUser,id:string,key:string,amount:Prisma.Decimal) {
  if(!simulationAvailable() || !(await tx.paymentGatewayConfig.findUnique({where:{id:gatewayId}}))?.enabled)
    throw new ConflictException('Test gateway disabled');
  const row=await lockDebt(tx,id);
  if(row.vendorTenantId!==user.tenantId) throw new ConflictException('Recovery unavailable');
  const reference='MOCK-REPAY-'+key;
  const prior=await tx.recoveryEntry.findUnique({where:{reference}});
  if(prior) {
    if(prior.recoveryId!==id || !prior.amount.eq(amount) || prior.actorId!==user.sub)
      throw new ConflictException('Repayment reference already used');
    return {reference};
  }
  if(!amount.gt(0) || amount.gt(available(row))) throw new ConflictException('Balance changed. Refresh and try again.');
  const at=new Date();
  await tx.recoveryEntry.create({data:{reference,amount,actorId:user.sub,recoveryId:id,appliedAt:at}});
  await postCredit(tx,audit,user,row,amount,reference,at,false);
  return {reference};
}
