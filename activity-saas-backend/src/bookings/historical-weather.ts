import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PaymentGatewayConfig, Prisma } from '@prisma/client';
import { Equals, IsIn, IsInt, IsString, Length, Min, ValidateIf } from 'class-validator';
import { AuthUser } from '../common/auth.types';
import { weatherChoice, capturedInFull } from './automatic-refund';
import { simulationAvailable } from './payment-flow';

export class ReconcileWeatherDto {
  @IsInt() @Min(1) expectedVersion!: number;
  @IsIn(['SIMULATE','CAPTURED','VERIFY_TEST']) evidence!: 'SIMULATE' | 'CAPTURED' | 'VERIFY_TEST';
  @ValidateIf(dto=>dto.evidence==='VERIFY_TEST') @Equals(true) confirmTest?: boolean;
  @ValidateIf(dto=>dto.evidence==='VERIFY_TEST') @IsString() @Length(10,300) verificationReason?: string;
}

export function requireDemoAdmin(user: AuthUser) {
  if (!simulationAvailable()) throw new NotFoundException();
  if (user.role !== 'SUPER_ADMIN' || user.isImpersonating || user.partnerSupportPreview)
    throw new ForbiddenException('Only a signed-in Super Admin can reconcile demo refunds.');
}

export const historicalInclude = {
  cancellation: {include:{vendorSettlementResolution:true}},
  booking: {include:{
    weatherReschedules:true,
    paymentOrder:{include:{events:{include:{receipt:true}}}},
    session:{select:{scheduleTemplateId:true,scheduleTemplate:{select:{sourcePayload:true}}}},
    operationalSnapshot:{select:{ratePlanSnapshot:true,cancellationPolicyFingerprint:true,cancellationPolicySnapshot:true,scheduleTemplateId:true}},
    economicsSnapshot:{include:{ratePlanCommercialVersion:{select:{ratePlanId:true,sourcePayload:true}}}},
    events:{select:{eventType:true,actorUserId:true,actorRole:true,metadata:true,reason:true}},
    financialEvents:{select:{type:true,refundId:true,amount:true,status:true,settlementAllocations:{select:{status:true}}}},
    redemption:{select:{id:true}}, vouchers:{select:{status:true}},
    refunds:{select:{id:true}},
  }},
} satisfies Prisma.RefundInclude;

export type HistoricalRow = Prisma.RefundGetPayload<{include:typeof historicalInclude}>;
const json = (v: Prisma.JsonValue | undefined) =>
  v && typeof v === 'object' && !Array.isArray(v) ? v : {};

// Match the two checkout exercises in scripts/verify-voya-new-sale.cjs. Neither used a reschedule offer.
export const qaPartial = 'QA_CUSTOMER_PARTIAL';
export const qaWeather = 'QA_WEATHER_FULL';
export function scriptedRefund(row: HistoricalRow) {
  const b=row.booking, c=row.cancellation, snapshot=b.operationalSnapshot, economics=b.economicsSnapshot;
  const partial=c.reasonCategory==='CUSTOMER_REQUEST';
  const kind=partial?'partial':'weather';
  const decision=json(c.calculationSnapshot), rule=json(c.matchedPolicyRule);
  const policy=json(Array.isArray(snapshot?.cancellationPolicySnapshot)?snapshot.cancellationPolicySnapshot[0]:null);
  const charge=c.cancellationCharge;
  if (b.idempotencyKey!=='voya-new-qa-'+b.productId+'-'+kind || b.customerEmail!=='qa@example.invalid' ||
      b.customerName!=='QA guest' || b.weatherReschedules.length!==0 || decision.weatherOfferId!=null ||
      !b.ratePlanId || !b.session || !snapshot || !economics || b.session.scheduleTemplateId!==snapshot.scheduleTemplateId ||
      economics.ratePlanCommercialVersion.ratePlanId!==b.ratePlanId || economics.vendorPayable.gt(b.amount) ||
      !c.policyFingerprint || c.policyFingerprint!==snapshot.cancellationPolicyFingerprint ||
      c.reason!=='Voya New synthetic '+kind+' refund' || c.bookingId!==b.id || !c.initiatedByUserId ||
      c.initiatedByUserId!==row.createdById || c.initiator!==(partial?'AGENT':'VENDOR') ||
      c.initiatedByTenantId!==(partial?b.agentTenantId:b.vendorTenantId) ||
      !b.events.some(e=>e.eventType===(partial?'AGENT_CANCELLED':'VENDOR_CANCELLED') &&
        e.actorRole===(partial?'TRAVEL_AGENT':'VENDOR') && e.actorUserId===c.initiatedByUserId && e.reason===c.reason) ||
      !charge || !row.amount.gt(0) || !charge.add(row.amount).eq(b.amount) ||
      !c.refundEntitlement?.eq(row.amount) || !c.bookingAmount.eq(b.amount) || !economics.finalAmount.eq(b.amount))
    return null;
  if (partial) {
    if (c.idempotencyKey!=='voya-new-refund-'+b.id || c.daysBeforeService!==1 ||
        decision.policyFingerprint!==c.policyFingerprint || rule.refundPct!==50 ||
        rule.chargeType!=='PERCENTAGE' || rule.chargeValue!==50 || !charge.eq(row.amount) ||
        !Array.isArray(policy.rules) || !policy.rules.some(v=>{
          const r=json(v); return r.unit==='days' && r.value===1 && r.refundPct===50;
        })) return null;
  } else if (c.reasonCategory!=='WEATHER' || policy.weather!=='FULL_REFUND' ||
      decision.policy!=='FULL_REFUND' || rule.refundPct!==100 || !charge.eq(0)) return null;
  const finalVendor= economics.vendorPayable.mul(charge).div(b.amount).toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
  return {autoReason:partial?qaPartial:qaWeather,finalVendor,retained:charge.sub(finalVendor)};
}

export function inspectHistory(row: HistoricalRow, config: PaymentGatewayConfig | null) {
  const b = row.booking, c = row.cancellation, w = b.weatherReschedules[0], order = b.paymentOrder;
  const snapshot = b.operationalSnapshot, economics = b.economicsSnapshot;
  const decision = json(c.calculationSnapshot);
  const policy = json(Array.isArray(snapshot?.cancellationPolicySnapshot) ? snapshot.cancellationPolicySnapshot[0] : null);
  const blocked = (reason:string) => ({evidence:'BLOCKED' as const,reason});
  if (!config?.enabled || (c.reasonCategory==='WEATHER' && !config.autoWeather))
    return blocked('The test gateway or automatic weather refunds are disabled.');
  if (row.status !== 'PENDING' || row.autoReason || row.nextAttemptAt || row.autoAttempts || row.reviewDecision ||
      row.reviewedById || row.reviewedAt || row.externalReference || row.confirmedAt || row.confirmedById ||
      row.websiteAttemptedAt || row.failedAt || row.failureReason || row.funder || b.refunds.length !== 1 ||
      b.refunds[0].id !== row.id || c.financialState !== 'REFUND_PENDING' || c.vendorSettlementResolution)
    return blocked('Refund or settlement already handled. Check Finance history.');
  if (b.status !== 'CANCELLED' || b.channel !== 'VOYA_AGENT' || !b.agentTenantId || !b.outletId ||
      b.recordType !== 'CANONICAL' || !['INSTANT','VENDOR_CONFIRMATION'].includes(b.bookingMode ?? '') ||
      !b.confirmedAt || b.redemption || b.vouchers.some(v=>v.status !== 'VOID') ||
      b.currency !== 'INR' || c.currency !== 'INR' || row.currency !== 'INR' || economics?.currency !== 'INR' ||
      !row.amount.gt(0) || !c.bookingAmount.eq(b.amount) || !economics.finalAmount.eq(b.amount) ||
      economics.vendorPayable.lt(0) || !c.refundEntitlement?.eq(row.amount))
    return blocked('Booking, amount or voucher needs review.');
  if (!w) {
    const script=scriptedRefund(row);
    const ledger=b.financialEvents;
    if (!script || order || b.mockPayment || ledger.length!==3 || ledger.some(e=>e.settlementAllocations.length) ||
        !ledger.some(e=>e.type==='BOOKING_CONFIRMED' && e.status==='POSTED' && e.amount?.eq(b.amount)) ||
        !ledger.some(e=>e.type==='BOOKING_CANCELLED' && e.status==='POSTED' && e.amount?.eq(c.cancellationCharge!)) ||
        !ledger.some(e=>e.type==='REFUND_CREATED' && e.status==='PENDING' && e.refundId===row.id && e.amount?.eq(row.amount)))
      return blocked('The original QA cancellation, payment or settlement needs review.');
    return {evidence:'VERIFY_TEST' as const,script,reason:script.autoReason===qaPartial
      ? 'Verified QA booking. The agent cancelled under the original 50% refund policy.'
      : 'Verified QA booking. The vendor cancelled under the original full weather refund policy.'};
  }
  if (!row.amount.eq(b.amount) || !c.cancellationCharge?.eq(0)) return blocked('Expected a full weather refund.');
  if (b.weatherReschedules.length !== 1 || w.sourceCategory != null || !w.refundAllowed || w.status !== 'REFUNDED' ||
      !w.resolvedAt || !w.resolvedById || w.replacementSessionId || w.originalSessionId !== b.sessionId ||
      c.bookingId !== b.id || c.initiator !== 'VENDOR' || c.reasonCategory !== 'WEATHER' ||
      c.initiatedByUserId !== w.openedById || c.initiatedByTenantId !== b.vendorTenantId ||
      decision.weatherOfferId !== w.id || decision.policy !== weatherChoice || row.createdById !== w.resolvedById ||
      policy.weather !== 'RESCHEDULE_OR_REFUND' ||
      !b.events.some(e=>e.eventType==='BOOKING_WEATHER_RESCHEDULE_OFFERED' && e.actorRole==='VENDOR' &&
        e.actorUserId===w.openedById && json(e.metadata).offerId===w.id && e.reason===w.reason) ||
      !b.events.some(e=>e.eventType==='BOOKING_WEATHER_REFUND_CHOSEN' && e.actorRole==='TRAVEL_AGENT' && e.actorUserId===w.resolvedById))
    return blocked('The original weather offer and full refund choice could not be verified.');
  if (b.financialEvents.some(e=>e.settlementAllocations.some(a=>a.status!=='RELEASED') ||
      !['BOOKING_CONFIRMED','BOOKING_CANCELLED','REFUND_CREATED'].includes(e.type)) ||
      !b.financialEvents.some(e=>e.type==='REFUND_CREATED' && e.refundId===row.id))
    return blocked('Existing adjustments or payment evidence need Finance review.');
  if (order) {
    if (!b.mockPayment || order.vendorTenantId !== b.vendorTenantId || order.outletId !== b.outletId ||
        !capturedInFull(b,order) || order.events.filter(e=>e.state==='CAPTURED').length!==1 ||
        order.events.some(e=>e.action.includes('REFUND')) ||
        !order.events.some(e=>e.action==='CAPTURE' && e.state==='CAPTURED' && e.version===order.version &&
          e.method===order.method && e.receipt?.outcome==='CAPTURED' && e.receipt.eventId===e.reference))
      return blocked('Original payment is not a verified test capture.');
    return {evidence:'CAPTURED' as const,reason:'Verified original test payment. No new capture will be created.'};
  }
  const version = economics.ratePlanCommercialVersion;
  const plan = json(version.sourcePayload), schedule = json(b.session?.scheduleTemplate.sourcePayload);
  const code = json(snapshot?.ratePlanSnapshot).ratePlanCode;
  if (b.mockPayment || !b.ratePlanId || version.ratePlanId!==b.ratePlanId || !b.session ||
      b.session.scheduleTemplateId!==snapshot?.scheduleTemplateId || typeof code!=='string' || !code.trim())
    return blocked('The original rate plan or schedule could not be verified.');
  if (code.startsWith('QA-') && plan.qaOnly===true && schedule.qaOnly===true &&
      plan.testReference===code && schedule.testReference===code)
    return {evidence:'SIMULATE' as const,reason:'No original payment. The booked rate plan and schedule are verified QA fixtures.'};

  // Earlier demo exercises used the ordinary catalogue. Do not override conflicting fixture markers.
  const unmarked = [plan,schedule].every(source=>source.qaOnly==null && source.testReference==null);
  const reservedEmail = /^[^@\s]+@(?:[a-z0-9-]+\.)+(?:invalid|test)$/i.test(b.customerEmail ?? '');
  if (unmarked && !code.startsWith('QA-') && reservedEmail && /\b(?:QA|demo|test)\b/i.test(w.reason) &&
      b.financialEvents.every(e=>e.settlementAllocations.length===0) &&
      ['BOOKING_CONFIRMED','BOOKING_CANCELLED','REFUND_CREATED'].every(type=>
        b.financialEvents.filter(e=>e.type===type).length===1))
    return {evidence:'VERIFY_TEST' as const,reason:'The booking uses a reserved test email domain and the vendor marked the weather notice as a test. Super Admin verification is required.'};
  return blocked('No matching QA plan and schedule. Keep in manual review.');
}
