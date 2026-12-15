import { Body, Controller, ForbiddenException, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, UserRole } from '@prisma/client';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsInt, IsUUID, Matches, Max, Min } from 'class-validator';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Roles } from '../common/roles.decorator';
import { Permissions } from '../common/permissions.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/roles.guard';
import { PermissionsGuard } from '../common/permissions.guard';
import { requireTenant } from '../common/tenant';
import { publicIdentifierMap, PublicEntity } from '../common/public-identifiers';
import { simulationAvailable, gatewayId } from '../bookings/payment-flow';
import { AuditService } from '../audit/audit.service';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { FinanceService } from './finance.service';
import { dayMs, repay } from './recovery';

class Repayment {
  @IsUUID() key!:string;
  @Matches(/^\d{1,12}(\.\d{1,2})?$/) amount!:string;
}
class Schedule {
  @IsInt() @Min(1) @Max(365) reminder!:number;
  @IsInt() @Min(2) @Max(730) overdue!:number;
}
class TestBatch {
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @ArrayMaxSize(20)
  @Matches(/^AG-\d{8,12}$/,{each:true}) codes!:string[];
}

@Controller()
@UseGuards(JwtAuthGuard,RolesGuard,PermissionsGuard)
export class RecoveryController {
  constructor(private db:PrismaService,private audit:AuditService,private outlets:VendorOutletAccessService,private finance:FinanceService){}

  @Post('admin/recoveries/test-batches')
  @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) @Permissions('settlement.manage','payout.release.request')
  prepare(@CurrentUser() u:AuthUser,@Body() dto:TestBatch) {
    return this.finance.prepareDemoBookings(u,dto.codes);
  }

  @Post('admin/recoveries/schedule')
  @Roles(UserRole.SUPER_ADMIN) @Permissions('finance.config.manage')
  async configure(@CurrentUser() user:AuthUser,@Body() dto:Schedule) {
    if(user.isImpersonating || !simulationAvailable() || dto.overdue<=dto.reminder) throw new ForbiddenException('Escalation must follow the reminder.');
    return this.db.$transaction(async tx=>{
      await tx.paymentGatewayConfig.update({where:{id:gatewayId},data:{recoveryReminderDays:dto.reminder,recoveryOverdueDays:dto.overdue}});
      await this.audit.write(tx,{actor:user,action:'RECOVERY_SCHEDULE_CHANGED',entityType:'PaymentGatewayConfig',entityId:gatewayId,metadata:{...dto}});
      return dto;
    });
  }

  @Post('settlements/recoveries/:id/repay')
  @Roles(UserRole.VENDOR) @Permissions('settlement.view')
  async payment(@CurrentUser() user:AuthUser,@Param('id') id:string,@Body() dto:Repayment) {
    if(!simulationAvailable() || user.isImpersonating || user.organizationRole!=='OWNER') throw new ForbiddenException();
    const row=await this.db.vendorRecovery.findFirstOrThrow({where:{id,vendorTenantId:requireTenant(user)}});
    await this.outlets.resolve(user,row.outletId);
    return this.db.$transaction(tx=>repay(tx,this.audit,user,id,dto.key,new Prisma.Decimal(dto.amount)));
  }

  @Cron('0 */15 * * * *')
  async reminders(){
    if(!simulationAvailable() || process.env.NODE_ENV==='test' || process.env.DISABLE_SCHEDULED_WORKERS==='true') return;
    const cfg=await this.db.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
    if(!cfg?.enabled) return;
    const now=new Date();
    for(const [field,days] of [['remindedAt',cfg.recoveryReminderDays],['escalatedAt',cfg.recoveryOverdueDays]] as const){
      const where={closedAt:null,[field]:null,createdAt:{lte:new Date(+now-days*dayMs)}};
      const rows=await this.db.vendorRecovery.findMany({where,take:250,orderBy:{createdAt:'asc'}});
      for(const row of rows) await this.db.$transaction(async tx=>{
        const r=await tx.vendorRecovery.updateMany({where:{...where,id:row.id},data:{[field]:now}});
        if(r.count) await this.audit.write(tx,{tenantId:row.vendorTenantId,entityId:row.id,entityType:'VendorRecovery',
          action:field==='remindedAt'?'VENDOR_RECOVERY_REMINDER':'VENDOR_RECOVERY_ESCALATED',metadata:{days}});
      });
    }
  }

  @Get('settlements/recoveries')
  @Header('Cache-Control','no-store') @Roles(UserRole.VENDOR) @Permissions('settlement.view')
  async own(@CurrentUser() user:AuthUser,@Query('outletId') outletId?:string) {
    const scope=await this.outlets.resolve(user,outletId,{aggregateRead:true});
    return this.report(user,{vendorTenantId:requireTenant(user),...(scope.outletIds?{outletId:{in:scope.outletIds}}:{})});
  }

  @Get('admin/recoveries')
  @Header('Cache-Control','no-store') @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) @Permissions('settlement.view')
  async all(@CurrentUser() user:AuthUser){return this.report(user,{})}

  private async report(user:AuthUser,where:Prisma.VendorRecoveryWhereInput){
    if(!simulationAvailable()) throw new ForbiddenException();
    const admin=user.role!=='VENDOR';
    const [rows,config,runs]=await Promise.all([
      this.db.vendorRecovery.findMany({where,orderBy:{createdAt:'desc'},include:{
        resolution:{select:{bookingId:true,vendorTenant:{select:{name:true}},originalVendorPayable:true,finalVendorPayable:true,
          cancellation:{select:{cancelledAt:true,reasonCategory:true}}}},
        originalBatch:{select:{batchCode:true,outlet:{select:{name:true}},payout:{select:{id:true}}}},
        refund:{select:{amount:true,confirmedAt:true,autoReason:true}},
        entries:{orderBy:{createdAt:'asc'},include:{batch:{select:{batchCode:true,status:true,netPayable:true,payout:{select:{id:true,status:true}}}}}}
      }}),
      this.db.paymentGatewayConfig.findUnique({where:{id:gatewayId}}),
      admin?this.db.payout.findMany({where:{mockTransfer:true,mockOnDemand:true},orderBy:{createdAt:'desc'},take:12,
        select:{id:true,status:true,amount:true,settlementBatch:{select:{batchCode:true,adjustmentTotal:true,lines:{select:{bookingId:true}}}},
          releaseApprovalRequests:{orderBy:{createdAt:'desc'},take:1,select:{id:true,status:true,requestedById:true}}}}):[]
    ]);
    const [codes,refunds,payouts]=await Promise.all([
      publicIdentifierMap(this.db,PublicEntity.BOOKING,[...rows.map(r=>r.resolution.bookingId),...runs.flatMap(p=>p.settlementBatch?.lines.flatMap(l=>l.bookingId?[l.bookingId]:[])??[])]),
      publicIdentifierMap(this.db,PublicEntity.REFUND,rows.map(r=>r.refundId)),
      publicIdentifierMap(this.db,PublicEntity.PAYOUT,[...runs.map(r=>r.id),...rows.flatMap(r=>[r.originalBatch.payout?.id,...r.entries.map(e=>e.batch?.payout?.id)].filter((v):v is string=>!!v))])
    ]);
    return {reminder:config?.recoveryReminderDays??7,overdue:config?.recoveryOverdueDays??30,
      canRepay:!admin && !user.isImpersonating && user.organizationRole==='OWNER' && !!config?.enabled,
      runs:runs.map(p=>{const req=p.releaseApprovalRequests[0];return {id:p.id,code:payouts.get(p.id),status:p.status,
        bookings:p.settlementBatch?.lines.map(l=>codes.get(l.bookingId??'')).filter(Boolean),amount:p.amount,
        adjustment:p.settlementBatch?.adjustmentTotal,approval:req?.status,request:req?.id,maker:req?.requestedById===user.sub};}),
      rows:rows.map(r=>({id:r.id,booking:codes.get(r.resolution.bookingId),vendor:r.resolution.vendorTenant.name,
        outlet:r.originalBatch.outlet?.name,reason:r.resolution.cancellation.reasonCategory,
        cancelled:r.resolution.cancellation.cancelledAt,refundCode:refunds.get(r.refundId),refund:r.refund.amount,
        original:r.resolution.originalVendorPayable,final:r.resolution.finalVendorPayable,
        payout:payouts.get(r.originalBatch.payout?.id??'')??r.originalBatch.batchCode,amount:r.amount,
        recovered:r.recovered,reserved:r.reserved,balance:r.amount.minus(r.recovered),created:r.createdAt,
        reminded:r.remindedAt,escalated:r.escalatedAt,closed:r.closedAt,
        entries:r.entries.map(e=>({amount:e.amount,applied:e.appliedAt,date:e.createdAt,
          reference:payouts.get(e.batch?.payout?.id??'')??e.batch?.batchCode??e.reference,
          net:e.batch?.netPayable,state:e.batch?.payout?.status??e.batch?.status??'TEST REPAYMENT'}))
      }))};
  }
}
