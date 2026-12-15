import { agentPromotion } from '../commercial/agent-promotion';
import { Injectable } from '@nestjs/common';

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
  forVendor(booking: any) { const result = this.base(booking); const economics = booking.economicsSnapshot; return { ...result, finalVendorPayable:booking.cancellation?.vendorSettlementResolution?.finalVendorPayable, createdAt: booking.createdAt, currency: booking.currency, pax: booking.pax, vendor: { id: booking.vendorTenant?.id, name: booking.vendorTenant?.name }, agent: booking.agentTenant ? { id: booking.agentTenant.id, name: booking.agentTenant.name } : null, economics: economics ? { currency: economics.currency, pricingUnit: economics.pricingUnit, supplierGrossBasis: economics.supplierGrossBasis, supplierCommission: economics.supplierCommission, vendorPayable: economics.vendorPayable, netVendorPayable: economics.netVendorPayable, finalAmount: economics.finalAmount } : null }; }
  forAdmin(booking: any) { return { ...this.base(booking), rescheduleRequest: booking.rescheduleRequests?.[0] ?? null, amount: Number(booking.amount), currency: booking.currency, vendorTenant: booking.vendorTenant, agentTenant: booking.agentTenant, agentUser: booking.agentUser, product: booking.product, ratePlan: booking.ratePlan, economicsSnapshot: booking.economicsSnapshot, inventoryHolds: booking.inventoryHolds, inventoryAllocations: booking.inventoryAllocations }; }
}
