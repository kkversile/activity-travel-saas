import { agentPromotion } from '../commercial/agent-promotion';
import { localPurchaseDate } from './open-dated';
import { vendorAttendance } from './vendor-booking-queues';
import type { Booking, SettlementBatch, SettlementLine } from '@prisma/client';
import { Injectable } from '@nestjs/common';

// Imported bookings may predate pricing snapshots. Only a single matching
// statement line is unambiguous. Its amount is not proof of transfer.
type ArchiveBooking = Pick<Booking, 'recordType' | 'status' | 'vendorTenantId' | 'outletId' | 'currency'> & {
  cancellation?: unknown;
  economicsSnapshot?: unknown;
  settlementLines?: Array<Pick<SettlementLine, 'lineType' | 'currency' | 'netVendorPayable'> & {
    batch: Pick<SettlementBatch, 'vendorTenantId' | 'outletId' | 'batchCode' | 'status' | 'currency'>;
  }>;
};

function archiveSettlement(booking: ArchiveBooking) {
  if (booking.recordType !== 'LEGACY' || booking.status !== 'COMPLETED' || booking.cancellation
      || booking.economicsSnapshot || !booking.vendorTenantId || !booking.outletId
      || booking.settlementLines?.length !== 1) return;
  const [line] = booking.settlementLines;
  const batch = line.batch;
  if (line.lineType !== 'BOOKING' || line.netVendorPayable == null || !batch?.batchCode
      || batch.vendorTenantId !== booking.vendorTenantId || batch.outletId !== booking.outletId
      || batch.currency !== booking.currency || line.currency !== booking.currency) return;
  return { code: batch.batchCode, status: batch.status, amount: String(line.netVendorPayable) };
}

@Injectable()
export class BookingProjectionService {
  private timeline(booking: any) { return (booking.events ?? []).map((event: any) => ({ eventType: event.eventType, fromStatus: event.fromStatus, toStatus: event.toStatus, reason: event.reason, metadata: event.metadata, createdAt: event.createdAt, actorRole: event.actorRole })); }
  private base(booking: any) { const snapshot = booking.operationalSnapshot; const cancellation = booking.cancellation; const leadTraveller = (booking.travellers ?? []).find((traveller: any) => traveller.isLead) || booking.travellers?.[0]; return { ...(booking.mockPayment ? {mockPayment:true, paymentMethod:booking.paymentOrder?.method,paymentStatus:booking.paymentOrder?.state}:{}), id: booking.id, bookingCode: booking.bookingCode, publicCode: booking.publicCode || null, recordType: booking.recordType, status: booking.status, bookingMode: booking.bookingMode, channel: booking.channel, serviceDate: booking.openValidFrom && !booking.sessionId ? null : booking.serviceDate, ...(booking.openValidFrom ? { openValidFrom: booking.openValidFrom, openValidTo: booking.openValidTo } : {}), serviceTimezone: booking.serviceTimezone, confirmationDueAt: booking.confirmationDueAt, confirmedAt: booking.confirmedAt, rejectedAt: booking.rejectedAt, expiredAt: booking.expiredAt, customerName: booking.customerName, customerEmail: booking.customerEmail, customerPhone: leadTraveller?.phone || null, voucherCode: booking.fulfilment?.vouchers?.[0]?.voucherCode || booking.vouchers?.[0]?.voucherCode || null, snapshot, travellers: booking.travellers, weatherReschedule: booking.weatherReschedules?.[0] ?? null, cancellation: cancellation ? { ...(cancellation.calculationSnapshot?.policy === 'NO_SHOW' ? { noShow: true } : {}), id: cancellation.id, initiator: cancellation.initiator, reasonCategory: cancellation.reasonCategory, reason: cancellation.reason, financialState: cancellation.financialState, cancellationCharge: cancellation.cancellationCharge, refundEntitlement: cancellation.refundEntitlement, refund: cancellation.refund ? { id: cancellation.refund.id, amount: cancellation.refund.amount, currency: cancellation.refund.currency, status: cancellation.refund.status, ...(cancellation.refund.autoReason ? {autoReason:cancellation.refund.autoReason,externalReference:cancellation.refund.externalReference} : {}) } : null } : null, timeline: this.timeline(booking) }; }
  forAgent(booking: any) {
    const result = this.base(booking);
    const economics = booking.economicsSnapshot;
    const promotion = agentPromotion(economics?.promotionContext?.display);
    return {
      ...result,
      rescheduleRequest: booking.rescheduleRequests?.[0] ?? null,
      amount: Number(booking.amount),
      currency: booking.currency,
      economics: economics ? {
        currency: economics.currency, pricingUnit: economics.pricingUnit, agentFacingAmount: economics.agentFacingAmount,
        taxMode: economics.taxMode, taxAmount: economics.taxAmount, promotionAmount: economics.promotionAmount,
        ...(promotion ? { promotion } : {}),
        finalAmount: economics.finalAmount, commercialEligibility: economics.commercialEligibility,
      } : null,
    };
  }
  // Attendance is a vendor view. Never issue a refund, release inventory or
  // advance settlement simply because a booking passed its service date.
  forVendor(booking: any, now = new Date()) {
    const result = this.base(booking);
    const economics = booking.economicsSnapshot;
    let outcomeNote: string | undefined;
    let completedOn: string | undefined;
    result.status = vendorAttendance(booking, now);
    if (result.cancellation?.noShow) {
      for (const event of result.timeline) {
        if (event.eventType === 'VENDOR_CANCELLED') event.eventType = 'GUEST_NO_SHOW';
      }
    } else if (booking.status === 'COMPLETED') {
      const completion = result.timeline.find((event: any) => event.eventType === 'BOOKING_COMPLETED');
      if (completion && result.serviceDate) {
        const actual = localPurchaseDate(completion.createdAt, booking.serviceTimezone || 'Asia/Kolkata');
        if (actual < result.serviceDate) {
          completedOn = actual.toISOString().slice(0, 10);
          outcomeNote = 'Completed on ' + completedOn
            + ' before the scheduled service date of ' + result.serviceDate.toISOString().slice(0, 10) + '.';
        }
      }
    } else if (result.status !== booking.status) {
      if (result.status === 'COMPLETED') {
        outcomeNote = 'Service day ended after check-in. Completion shown automatically.';
      } else if (result.status === 'NO_SHOW') {
        outcomeNote = 'No check-in recorded by the end of the service day. Automatic status only. Refunds and payouts are unchanged.';
      } else if (result.status === 'CONFIRMATION_EXPIRED') {
        outcomeNote = 'The service window ended before confirmation.';
      }
    }
    const settlement = archiveSettlement(booking);
    if (booking.recordType === 'LEGACY' && !result.timeline.length && !outcomeNote) {
      if (booking.status === 'CANCELLED' && !booking.cancellation) {
        outcomeNote = 'Imported as cancelled. The original cancellation reason and refund outcome are unavailable.';
      } else if (booking.status === 'COMPLETED') {
        outcomeNote = 'Imported as completed. The original completion time is unavailable.';
      }
    }
    const productName = booking.operationalSnapshot?.productSnapshot?.productName?.trim()
      || booking.productRevision?.productName || booking.product?.currentRevision?.productName || booking.product?.productCode;
    const qaNoCharge = booking.channel === 'QA_ONLY' && booking.amount != null && Number(booking.amount) === 0 && !economics && !booking.mockPayment;
    return { ...result, ...(settlement ? { archiveSettlement: settlement } : {}), ...(qaNoCharge ? { qaNoCharge: true } : {}), productName, completedOn, bookingStatus: booking.status, outcomeNote, finalVendorPayable:booking.cancellation?.vendorSettlementResolution?.finalVendorPayable, createdAt: booking.createdAt, currency: booking.currency, pax: booking.pax, vendor: { id: booking.vendorTenant?.id, name: booking.vendorTenant?.name }, agent: booking.agentTenant ? { id: booking.agentTenant.id, name: booking.agentTenant.name } : null, economics: economics ? { currency: economics.currency, pricingUnit: economics.pricingUnit, supplierGrossBasis: economics.supplierGrossBasis, supplierCommission: economics.supplierCommission, vendorPayable: economics.vendorPayable, netVendorPayable: economics.netVendorPayable, finalAmount: economics.finalAmount } : null }; }
  forAdmin(booking: any) {
    const settlement = archiveSettlement(booking);
    return {
      ...this.base(booking),
      ...(settlement ? { archiveSettlement: settlement } : {}),
      rescheduleRequest: booking.rescheduleRequests?.[0] ?? null,
      amount: Number(booking.amount), currency: booking.currency,
      vendorTenant: booking.vendorTenant, agentTenant: booking.agentTenant, agentUser: booking.agentUser,
      product: booking.product, ratePlan: booking.ratePlan, economicsSnapshot: booking.economicsSnapshot,
      inventoryHolds: booking.inventoryHolds, inventoryAllocations: booking.inventoryAllocations,
    };
  }
}
