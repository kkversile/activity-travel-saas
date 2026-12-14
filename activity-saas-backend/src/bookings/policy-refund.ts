import { PaymentGatewayConfig, Prisma } from '@prisma/client';
import { capturedInFull } from './automatic-refund';

export const policyRefundInclude = {
  cancellation: {include:{vendorSettlementResolution:true}},
  booking: {include:{
    paymentOrder:{include:{events:{include:{receipt:true}}}},
    operationalSnapshot:true, economicsSnapshot:true,
    redemption:{select:{id:true}}, vouchers:{select:{status:true}},
    refunds:{select:{id:true}},
  }},
} satisfies Prisma.RefundInclude;

export type PolicyRow = Prisma.RefundGetPayload<{include:typeof policyRefundInclude}>;
export const policySettings = {
  CUSTOMER_FULL:'autoCustomerFull', CUSTOMER_PARTIAL:'autoCustomerPartial', WEATHER_FULL:'autoDirectWeather',
} as const;
export type PolicyReason = keyof typeof policySettings;

export function enabledPolicy(config: PaymentGatewayConfig | null, reason: PolicyReason) {
  return !!config?.enabled && config[policySettings[reason]] === true;
}

// The booking service replays the immutable cancellation terms at the time of cancellation, never at retry time.
export function policyEvidence(row: PolicyRow, expected: Prisma.Decimal | undefined) {
  const b=row.booking, c=row.cancellation, o=b.paymentOrder, economics=b.economicsSnapshot;
  const charge=c.cancellationCharge;
  if (row.status!=='PENDING' || row.reviewDecision || row.externalReference || row.reviewedAt || row.confirmedAt ||
      row.websiteAttemptedAt || row.funder || row.currency!=='INR' || !expected?.eq(row.amount) || !row.amount.gt(0) ||
      b.status!=='CANCELLED' || !b.confirmedAt || !b.mockPayment || b.channel!=='VOYA_AGENT' ||
      b.recordType!=='CANONICAL' || !['INSTANT','VENDOR_CONFIRMATION'].includes(b.bookingMode ?? '') ||
      !b.agentTenantId || !b.outletId || b.redemption || b.vouchers.some(v=>v.status!=='VOID') ||
      b.refunds.length!==1 || b.refunds[0].id!==row.id || b.currency!=='INR' || economics?.currency!=='INR' ||
      !economics.finalAmount.eq(b.amount) || economics.vendorPayable.lt(0) || economics.vendorPayable.gt(b.amount) ||
      c.bookingId!==b.id || c.currency!=='INR' || !c.bookingAmount.eq(b.amount) || !charge || charge.lt(0) ||
      c.financialState!=='REFUND_PENDING' || !charge.add(row.amount).eq(b.amount) || !c.refundEntitlement?.eq(row.amount) ||
      !c.initiatedByUserId || row.createdById!==c.initiatedByUserId || !c.policyFingerprint ||
      c.policyFingerprint!==b.operationalSnapshot?.cancellationPolicyFingerprint ||
      !o || !capturedInFull(b,o) || o.vendorTenantId!==b.vendorTenantId || o.outletId!==b.outletId ||
      !['UPI','CARD','NET_BANKING'].includes(o.method ?? '') || o.events.some(e=>e.action.includes('REFUND'))) return null;
  const captures=o.events.filter(e=>e.state==='CAPTURED');
  const capture=captures[0];
  if (captures.length!==1 || capture.action!=='CAPTURE' || capture.version!==o.version ||
      capture.method!==o.method || (capture.amount!=null && !capture.amount.eq(b.amount)) ||
      capture.receipt?.outcome!=='CAPTURED' || capture.receipt.eventId!==capture.reference) return null;
  let reason:PolicyReason;
  if (c.initiator==='AGENT' && c.initiatedByTenantId===b.agentTenantId && c.reasonCategory==='CUSTOMER_REQUEST') {
    reason=charge.isZero()?'CUSTOMER_FULL':'CUSTOMER_PARTIAL';
  } else if (c.initiator==='VENDOR' && c.initiatedByTenantId===b.vendorTenantId && c.reasonCategory==='WEATHER' &&
      charge.isZero() && (c.calculationSnapshot as {policy?:string}|null)?.policy==='FULL_REFUND') {
    reason='WEATHER_FULL';
  } else return null;
  const finalVendor=economics.vendorPayable.mul(charge).div(b.amount).toDecimalPlaces(2,Prisma.Decimal.ROUND_HALF_UP);
  return {reason,finalVendor,retained:charge.sub(finalVendor),capture:capture.reference};
}
