import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PaymentGatewayConfig, Prisma, VendorRecovery } from '@prisma/client';
import { gatewayId, simulationAvailable } from '../bookings/payment-flow';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';

export const dayMs=86_400_000;
export const defaults={recoveryReminderDays:7,secondNoticeDays:15,finalNoticeDays:25,recoveryOverdueDays:30,
  restrictDays:45,suspensionReviewDays:60,writeOffReviewDays:90,repeatDays:7};
export type Rules=typeof defaults;
export function rules(cfg?:Partial<PaymentGatewayConfig>|null):Rules {
  const days={...defaults};
  for(const k of Object.keys(days) as (keyof Rules)[]) days[k]=cfg?.[k]??defaults[k];
  return days;
}
export function thresholds(r:Rules) {
  return [0,r.recoveryReminderDays,r.secondNoticeDays,r.finalNoticeDays,r.recoveryOverdueDays,
    r.restrictDays,r.suspensionReviewDays,r.writeOffReviewDays];
}
export function validate(r:Rules){
  const a=thresholds(r);
  if(a.some((v,i)=>i>0 && v<=a[i-1])) throw new ConflictException('Each milestone must follow the previous one.');
}
type Case=Pick<VendorRecovery,'closedAt'|'createdAt'|'requestType'|'extensionUntil'|'suspendedAt'|'writtenOff'>;
export function assess(row:Case,r:Rules,now=new Date()){
  const age=Math.max(0,Math.floor((+(row.closedAt??now)-+row.createdAt)/dayMs));
  const band=age<=7?'0–7':age<=15?'8–15':age<=30?'16–30':age<=60?'31–60':'61+';
  const closed=!!row.closedAt;
  const disputed=row.requestType==='DISPUTE';
  const extended=!!row.extensionUntil && row.extensionUntil>now;
  const paused=disputed||extended;
  const overdue=!closed && age>=r.recoveryOverdueDays;
  const restricted=overdue && !paused && age>=r.restrictDays;
  const suspended=!closed && !!row.suspendedAt;
  const review=restricted && age>=r.suspensionReviewDays && !row.requestType;
  const writeOff=review && age>=r.writeOffReviewDays;
  const stage=closed?(row.writtenOff.gt(0)?'Written off':'Recovered'):
    disputed?'Disputed':extended?'Payment arrangement':writeOff?'Collections review':
    suspended?'Suspended':review?'Suspension review':restricted?'Restricted':overdue?'Overdue':
    age>=r.finalNoticeDays?'Final warning':age>=r.secondNoticeDays?'Second reminder':
    age>=r.recoveryReminderDays?'First reminder':'Outstanding';
  const risk=closed?'Clear':suspended?'Suspended':restricted?'High':overdue?'Overdue':age>=r.recoveryReminderDays?'Watch':'Standard';
  return {age,band,stage,risk,overdue,paused,restricted:restricted||suspended,suspended,
    canSuspend:review&&!suspended,canWriteOff:writeOff};
}
export function notice(s:ReturnType<typeof assess>,r:Rules,balance:string,currency:string){
  if(s.age<r.recoveryReminderDays || s.risk==='Clear' || s.paused) return null;
  const repeat=s.overdue?Math.floor((s.age-r.recoveryOverdueDays)/r.repeatDays):0;
  const milestone=s.stage+'-'+repeat;
  const channels=['In-app','Email preview',...(s.age>=r.secondNoticeDays?['WhatsApp preview']:[])];
  const message=s.stage+' · '+currency+' '+balance+' outstanding. Open Payments → Recoveries to repay or request help.'+
    (s.suspended?' New bookings are paused.':s.restricted?' New products and promotions are paused.':'');
  return {milestone,channels,message};
}

type Tx=Prisma.TransactionClient;
export async function allowNew(tx:Pick<Tx,'vendorRecovery'|'paymentGatewayConfig'>,vendorTenantId:string,kind:'booking'|'product'|'promotion'){
  if(!simulationAvailable())return;
  const rows=await tx.vendorRecovery.findMany({where:{vendorTenantId,closedAt:null}});
  if(!rows.length)return;
  const policy=rules(await tx.paymentGatewayConfig.findUnique({where:{id:gatewayId}}));
  if(rows.some(row=>kind==='booking'?assess(row,policy).suspended:assess(row,policy).restricted))
    throw new ForbiddenException(kind==='booking'?'This vendor is temporarily unavailable for new bookings.':
      'New products and promotions are paused. See Payments → Recoveries.');
}
export async function remind(tx:Tx,audit:AuditService,row:VendorRecovery,r:Rules,now:Date){
  const s=assess(row,r,now);
  const item=notice(s,r,row.amount.minus(row.recovered).toFixed(2),row.currency);
  const meta={tenantId:row.vendorTenantId,entityId:row.id,entityType:'VendorRecovery'};
  const open=s.overdue&&!row.escalatedAt;
  if(open){
    await tx.vendorRecovery.update({where:{id:row.id},data:{escalatedAt:now}});
    await audit.write(tx,{...meta,action:'VENDOR_RECOVERY_ESCALATED',metadata:{age:s.age}});
  }
  if(!item)return;
  const inserted=await tx.recoveryNotice.createMany({data:[{recoveryId:row.id,...item}],skipDuplicates:true});
  if(!inserted.count)return;
  if(!row.remindedAt)await tx.vendorRecovery.update({where:{id:row.id},data:{remindedAt:now}});
  await audit.write(tx,{...meta,action:'VENDOR_RECOVERY_REMINDER',metadata:{age:s.age,...item}});
}

export type Action='DISPUTE'|'REQUEST_PLAN'|'DECLINE'|'EXTEND'|'SUSPEND'|'RESTORE'|'WRITE_OFF';
export function decide(row:VendorRecovery,r:Rules,action:Action,note:string,now:Date,days?:number){
  const s=assess(row,r,now);
  if(row.closedAt||note.trim().length<5) throw new ConflictException('An open case and a reason are required.');
  const data:Prisma.VendorRecoveryUpdateInput={version:{increment:1},decisionNote:note};
  switch(action){
    case 'REQUEST_PLAN':case 'DISPUTE':
      if(row.requestType||s.paused||row.requestNote||row.reserved.gt(0))break;
      return {version:{increment:1},requestType:action,requestNote:note};
    case 'DECLINE':
      if(!row.requestType)break;
      return {...data,requestType:null};
    case 'EXTEND':
      if(!row.requestType||!days||days<1||days>90||row.suspendedAt)break;
      return {...data,requestType:null,extensionUntil:new Date(+now+days*dayMs),suspendedAt:null};
    case 'SUSPEND':
      if(!s.canSuspend)break;
      return {...data,suspendedAt:now};
    case 'RESTORE':
      if(!s.suspended)break;
      return {...data,suspendedAt:null};
    case 'WRITE_OFF':
      if(!s.canWriteOff||row.reserved.gt(0))break;
      return {...data,writtenOff:row.amount.minus(row.recovered),closedAt:now,suspendedAt:null};
  }
  throw new ConflictException('This action is unavailable. Refresh the case and check its status and reservations.');
}
export async function recordDecision(tx:Tx,audit:AuditService,user:AuthUser,row:VendorRecovery,r:Rules,
  input:{action:Action;note:string;version:number;days?:number}){
  if(row.version!==input.version)throw new ConflictException('The balance or case changed. Refresh before deciding.');
  const data=decide(row,r,input.action,input.note.trim(),new Date(),input.days);
  await tx.vendorRecovery.update({where:{id:row.id},data});
  await audit.write(tx,{actor:user,tenantId:row.vendorTenantId,entityId:row.id,entityType:'VendorRecovery',
    action:'RECOVERY_'+input.action,metadata:{...input,balance:row.amount.minus(row.recovered).toString()}});
}
