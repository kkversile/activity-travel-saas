import { Body, ConflictException, Controller, ForbiddenException, Get, Header, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, UserRole } from '@prisma/client';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsIn, IsString, Length, IsOptional, IsArray, IsInt, IsUUID, Matches, Max, Min } from 'class-validator';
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
import { applyProtection, lockDebt, lockOutlet, repay, returnFunds } from './recovery';
import { rules, assess, remind, validate, dayMs, recordDecision } from './collections';
import { forecast } from './collection-forecast';
import { hasPermission } from '../common/permissions';

class Repayment {
  @IsUUID() key!:string;
  @Matches(/^\d{1,12}(\.\d{1,2})?$/) amount!:string;
}
class Schedule {
  @IsInt() @Min(1) @Max(365) recoveryReminderDays!:number;
  @IsInt() @Min(2) @Max(730) secondNoticeDays!:number;
  @IsInt() @Min(3) @Max(730) finalNoticeDays!:number;
  @IsInt() @Min(4) @Max(730) recoveryOverdueDays!:number;
  @IsInt() @Min(5) @Max(730) restrictDays!:number;
  @IsInt() @Min(6) @Max(730) suspensionReviewDays!:number;
  @IsInt() @Min(7) @Max(730) writeOffReviewDays!:number;
  @IsInt() @Min(1) @Max(90) repeatDays!:number;
}
class Scenario{
  @IsInt() @Min(0) @Max(1000) age!:number;
  @IsIn(['OPEN','SUSPEND','WRITE_OFF','DISPUTE','EXTEND','PAID','RESERVE','DEPOSIT']) scenario!:Parameters<typeof forecast>[2];
}
class CaseNote{
  @IsInt() @Min(0) version!:number;
  @IsString() @Length(5,500) note!:string;
}
class VendorRequest extends CaseNote{
  @IsIn(['DISPUTE','REQUEST_PLAN']) action!:'DISPUTE'|'REQUEST_PLAN';
}
class Decision extends CaseNote{
  @IsIn(['DECLINE','EXTEND','SUSPEND','RESTORE','WRITE_OFF']) action!:'DECLINE'|'EXTEND'|'SUSPEND'|'RESTORE'|'WRITE_OFF';
  @IsOptional() @IsInt() @Min(1) @Max(90) days?:number;
}
class Protection extends Repayment{
  @IsString() @Length(1,120) outletId!:string;
  @IsIn(['TERMS','DEPOSIT','RETURN']) action!:'TERMS'|'DEPOSIT'|'RETURN';
  @IsInt() @Min(0) @Max(30) percent!:number;
  @IsInt() @Min(1) @Max(180) days!:number;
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
    if(user.isImpersonating || !simulationAvailable()) throw new ForbiddenException();
    validate(dto);
    return this.db.$transaction(async tx=>{
      await tx.paymentGatewayConfig.update({where:{id:gatewayId},data:rules(dto)});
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

  @Post('admin/recoveries/simulate')
  @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) @Permissions('settlement.view')
  async simulate(@Body() dto:Scenario){
    if(!simulationAvailable())throw new ForbiddenException();
    return forecast(rules(await this.db.paymentGatewayConfig.findUnique({where:{id:gatewayId}})),dto.age,dto.scenario);
  }

  @Post('settlements/recoveries/:id/request')
  @Roles(UserRole.VENDOR) @Permissions('settlement.view')
  async request(@CurrentUser() user:AuthUser,@Param('id') id:string,@Body() dto:VendorRequest){
    if(user.organizationRole!=='OWNER'||!['REQUEST_PLAN','DISPUTE'].includes(dto.action))throw new ForbiddenException();
    const row=await this.db.vendorRecovery.findFirstOrThrow({where:{id,vendorTenantId:requireTenant(user)}});
    await this.outlets.resolve(user,row.outletId);
    return this.change(user,id,dto);
  }

  @Post('admin/recoveries/:id/decision')
  @Roles(UserRole.SUPER_ADMIN,UserRole.ADMIN) @Permissions('settlement.manage')
  async decision(@CurrentUser() user:AuthUser,@Param('id') id:string,@Body() dto:Decision){
    if(['SUSPEND','RESTORE','WRITE_OFF'].includes(dto.action)&&user.role!=='SUPER_ADMIN')throw new ForbiddenException();
    return this.change(user,id,dto);
  }

  private async change(user:AuthUser,id:string,dto:Decision|VendorRequest){
    if(!simulationAvailable()||user.isImpersonating)throw new ForbiddenException();
    return this.db.$transaction(async tx=>{
      const cfg=await tx.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
      if(!cfg?.enabled)throw new ForbiddenException();
      const ref=await tx.vendorRecovery.findUniqueOrThrow({where:{id},select:{outletId:true}});
      await lockOutlet(tx,ref.outletId);
      const row=await lockDebt(tx,id);
      if(user.role==='VENDOR'&&row.vendorTenantId!==user.tenantId)throw new ForbiddenException();
      await recordDecision(tx,this.audit,user,row,rules(cfg),dto);
      if(dto.action==='DECLINE')await applyProtection(tx,this.audit,row.vendorTenantId,row.outletId,row.currency);
      return {ok:true};
    });
  }

  @Post('settlements/recoveries/protection')
  @Roles(UserRole.VENDOR) @Permissions('settlement.view')
  async protect(@CurrentUser() user:AuthUser,@Body() dto:Protection){
    if(!simulationAvailable()||user.isImpersonating||user.organizationRole!=='OWNER')throw new ForbiddenException();
    const {tenantId}=await this.outlets.resolve(user,dto.outletId,{mutation:true});
    const {outletId,action,days,percent}=dto;
    return this.db.$transaction(async tx=>{
      if(!(await tx.paymentGatewayConfig.findUnique({where:{id:gatewayId}}))?.enabled)throw new ForbiddenException();
      await lockOutlet(tx,outletId);
      await tx.vendorOutlet.findFirstOrThrow({where:{tenantId,id:outletId}});
      if(action==='TERMS'){
        const terms={percent,days,acceptedBy:user.sub};
        await tx.reserveTerms.upsert({where:{outletId},create:{outletId,...terms},update:terms});
      }else if(action==='DEPOSIT'){
        const amount=new Prisma.Decimal(dto.amount),reference='DEPOSIT:'+dto.key;
        if(!amount.gt(0))throw new ConflictException('Enter a positive amount.');
        const prior=await tx.securityFund.findUnique({where:{reference}});
        if(prior){
          if(prior.outletId!==outletId||!prior.amount.eq(amount))throw new ConflictException('Deposit reference in use');
          return {reference};
        }
        await tx.securityFund.create({data:{outletId,amount,remaining:amount,reference,kind:'DEPOSIT',fundedAt:new Date()}});
        await applyProtection(tx,this.audit,tenantId,outletId,'INR');
      }else{
        if(!await returnFunds(tx,this.audit,tenantId,outletId,user))
          throw new ConflictException('An available deposit and no open recoveries are required.');
        return {ok:true};
      }
      await this.audit.write(tx,{actor:user,tenantId,action:'RECOVERY_'+action,entityType:'VendorOutlet',entityId:outletId,metadata:{...dto}});
      return {ok:true};
    });
  }

  @Cron('0 */15 * * * *')
  async reminders(){
    if(!simulationAvailable()||process.env.NODE_ENV==='test'||process.env.DISABLE_SCHEDULED_WORKERS==='true')return;
    const cfg=await this.db.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
    if(!cfg?.enabled)return;
    const policy=rules(cfg),now=new Date();
    const outlets=await this.db.vendorOutlet.findMany({where:{securityFunds:{some:{
      remaining:{gt:0},fundedAt:{not:null},returnedAt:null}}},select:{tenantId:true,id:true}});
    for(const outlet of outlets)await this.db.$transaction(async tx=>{
      await lockOutlet(tx,outlet.id);
      await applyProtection(tx,this.audit,outlet.tenantId,outlet.id,'INR');
      await returnFunds(tx,this.audit,outlet.tenantId,outlet.id);
    });
    const rows=await this.db.vendorRecovery.findMany({where:{closedAt:null,
      createdAt:{lte:new Date(+now-policy.recoveryReminderDays*dayMs)}},select:{id:true},orderBy:{createdAt:'asc'}});
    for(const {id} of rows)await this.db.$transaction(async tx=>{
      const row=await lockDebt(tx,id);
      if(!row.closedAt)await remind(tx,this.audit,row,policy,now);
    });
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

  private async report(user:AuthUser,where:{vendorTenantId?:string;outletId?:{in:string[]}}){
    if(!simulationAvailable()) throw new ForbiddenException();
    const admin=user.role!=='VENDOR';
    const [rows,config,runs,outlets]=await Promise.all([
      this.db.vendorRecovery.findMany({where,orderBy:{createdAt:'desc'},include:{
        notices:{orderBy:{createdAt:'desc'},take:10},
        resolution:{select:{bookingId:true,vendorTenant:{select:{name:true}},originalVendorPayable:true,finalVendorPayable:true,
          cancellation:{select:{cancelledAt:true,reasonCategory:true}}}},
        originalBatch:{select:{batchCode:true,outlet:{select:{name:true}},payout:{select:{id:true}}}},
        refund:{select:{amount:true,confirmedAt:true,autoReason:true}},
        entries:{orderBy:{createdAt:'asc'},include:{batch:{select:{batchCode:true,status:true,netPayable:true,payout:{select:{id:true,status:true}}}}}}
      }}),
      this.db.paymentGatewayConfig.findUnique({where:{id:gatewayId}}),
      admin?this.db.payout.findMany({where:{mockTransfer:true,mockOnDemand:true},orderBy:{createdAt:'desc'},take:12,
        select:{id:true,status:true,amount:true,settlementBatch:{select:{batchCode:true,adjustmentTotal:true,lines:{select:{bookingId:true}}}},
          releaseApprovalRequests:{orderBy:{createdAt:'desc'},take:1,select:{id:true,status:true,requestedById:true}}}}):[],
      this.db.vendorOutlet.findMany({where:admin?{OR:[{reserveTerms:{isNot:null}},{securityFunds:{some:{}}}]}:
        {tenantId:requireTenant(user),...(where.outletId?{id:where.outletId}:{})},select:{
          id:true,name:true,tenant:{select:{name:true}},reserveTerms:{select:{percent:true,days:true}},
          securityFunds:{orderBy:{createdAt:'desc'},select:{kind:true,amount:true,remaining:true,returned:true,
            fundedAt:true,releaseAt:true,returnedAt:true,createdAt:true}}}})
    ]);
    const [codes,refunds,payouts]=await Promise.all([
      publicIdentifierMap(this.db,PublicEntity.BOOKING,[...rows.map(r=>r.resolution.bookingId),...runs.flatMap(p=>p.settlementBatch?.lines.flatMap(l=>l.bookingId?[l.bookingId]:[])??[])]),
      publicIdentifierMap(this.db,PublicEntity.REFUND,rows.map(r=>r.refundId)),
      publicIdentifierMap(this.db,PublicEntity.PAYOUT,[...runs.map(r=>r.id),...rows.flatMap(r=>[r.originalBatch.payout?.id,...r.entries.map(e=>e.batch?.payout?.id)].filter((v):v is string=>!!v))])
    ]);
    const policy=rules(config);
    return {policy,outlets,manage:admin&&!user.isImpersonating&&!!config?.enabled&&hasPermission(user,'settlement.manage'),
      reminder:config?.recoveryReminderDays??7,overdue:config?.recoveryOverdueDays??30,
      canRepay:!admin && !user.isImpersonating && user.organizationRole==='OWNER' && !!config?.enabled,
      runs:runs.map(p=>{const req=p.releaseApprovalRequests[0];return {id:p.id,code:payouts.get(p.id),status:p.status,
        bookings:p.settlementBatch?.lines.map(l=>codes.get(l.bookingId??'')).filter(Boolean),amount:p.amount,
        adjustment:p.settlementBatch?.adjustmentTotal,approval:req?.status,request:req?.id,maker:req?.requestedById===user.sub};}),
      rows:rows.map(r=>({id:r.id,...assess(r,policy),writtenOff:r.writtenOff,version:r.version,
        request:r.requestType,requestNote:r.requestNote,decisionNote:r.decisionNote,extension:r.extensionUntil,
        notices:r.notices.map(n=>({at:n.createdAt,message:n.message,channels:n.channels})),booking:codes.get(r.resolution.bookingId),vendor:r.resolution.vendorTenant.name,
        outlet:r.originalBatch.outlet?.name,reason:r.resolution.cancellation.reasonCategory,
        cancelled:r.resolution.cancellation.cancelledAt,refundCode:refunds.get(r.refundId),refund:r.refund.amount,
        original:r.resolution.originalVendorPayable,final:r.resolution.finalVendorPayable,
        payout:payouts.get(r.originalBatch.payout?.id??'')??r.originalBatch.batchCode,amount:r.amount,
        recovered:r.recovered,reserved:r.reserved,balance:r.amount.minus(r.recovered).minus(r.writtenOff),created:r.createdAt,
        reminded:r.remindedAt,escalated:r.escalatedAt,closed:r.closedAt,
        entries:r.entries.map(e=>({amount:e.amount,applied:e.appliedAt,date:e.createdAt,
          reference:payouts.get(e.batch?.payout?.id??'')??e.batch?.batchCode??e.reference,
          net:e.batch?.netPayable,state:e.batch?.payout?.status??e.batch?.status??(e.reference.startsWith('MOCK-')?'TEST REPAYMENT':e.reference.split(':')[0])}))
      }))};
  }
}
