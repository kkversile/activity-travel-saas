import { openRecovery } from '../finance/recovery';
import { enabledPolicy, policyEvidence, policyRefundInclude, policySettings, PolicyRow, PolicyReason } from './policy-refund';
import { scriptedRefund, qaPartial, qaWeather, historicalInclude, inspectHistory, ReconcileWeatherDto, requireDemoAdmin } from './historical-weather';
import { refundAt, type ActivityRefundPolicy } from '../common/activity-refund-policy';
import { zonedTimeToUtc } from '../schedules/schedule-utils';
import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Logger } from '@nestjs/common';
import { automaticReason, automaticRefundAlertWhere, validAutomaticRefund, afterFailure, weatherChoice, weatherEnabled, capturedInFull } from './automatic-refund';
import { postGatewayResult, gatewayId, simulationAvailable } from './payment-flow';
import { BookingRecordType, BookingStatus, CancellationFinancialState, CancellationInitiator, CancellationReasonCategory, FinancialEventStatus, FinancialEventType, Prisma, RefundFunder, RefundReviewDecision, RefundStatus, UserRole } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryReservationService, ReservationTx } from '../inventory/inventory-reservation.service';
import { AdminCancellationListQueryDto, AdminRefundListQueryDto, AgentCancellationDto, DecideRefundReviewDto, FinancialResolutionDto, OperationalCancellationDto, RefundConfirmDto, RefundFailDto } from './cancellation.dto';
import { fingerprint } from './booking-fingerprint';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';
import { FulfilmentLifecycleService } from '../fulfilment/fulfilment-lifecycle.service';
import { allocatePublicCode, ensurePublicIdentifier, PublicEntity, publicIdentifier, publicIdentifierMap } from '../common/public-identifiers';
import { WeatherReschedulingService } from './weather-rescheduling.service';
import { refundReviewState } from './refund-review';
import { readRefundBookingEvidence } from './refund-booking-evidence';
import { isTestBooking, testBookingSelect } from '../common/booking-reporting';

const bookingInclude = { operationalSnapshot: true, economicsSnapshot: true, travellers: { orderBy: { sequence: 'asc' } }, events: { orderBy: { createdAt: 'asc' } }, inventoryHolds: true, inventoryAllocations: true, vendorTenant: { select: { id: true, name: true } }, agentTenant: { select: { id: true, name: true } }, product: { select: { id: true, productCode: true } }, ratePlan: { select: { id: true, ratePlanCode: true, name: true } }, cancellation: { include: { refund: true, financialEvents: true } } } as const;

@Injectable()
export class CancellationService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly inventory: InventoryReservationService, private readonly fulfilment: FulfilmentLifecycleService = null as any, @Optional() private readonly outletAccess?: VendorOutletAccessService, @Optional() private readonly weatherRescheduling?: WeatherReschedulingService) {}

  async agentPreview(user: AuthUser, bookingId: string) {
    const tenantId = this.requireAgent(user);
    const booking = await this.prisma.booking.findFirst({ where: { id: bookingId, agentTenantId: tenantId }, include: bookingInclude });
    if (!booking) throw new NotFoundException('Booking not found');
    return this.previewProjection(booking, CancellationInitiator.AGENT);
  }

  async vendorPreview(user: AuthUser, bookingId: string, outletId?: string) {
    const tenantId = this.requireVendor(user);
    if (!this.outletAccess) throw new ForbiddenException('Vendor outlet authorization is unavailable');
    const scope = await this.outletAccess.resolve(user, outletId);
    const booking = await this.prisma.booking.findFirst({ where: { id: bookingId, vendorTenantId: tenantId, outletId: { in: scope.outletIds! } }, include: bookingInclude });
    if (!booking) throw new NotFoundException('Booking not found');
    return this.previewProjection(booking, CancellationInitiator.VENDOR);
  }

  async adminPreview(bookingId: string) {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId }, include: bookingInclude });
    if (!booking) throw new NotFoundException('Booking not found');
    return this.previewProjection(booking, CancellationInitiator.ADMIN);
  }

  async agentCancel(user: AuthUser, bookingId: string, dto: AgentCancellationDto, idempotencyKey: string) {
    const agentTenantId = this.requireAgent(user);
    if (!idempotencyKey?.trim()) throw new ConflictException('Idempotency-Key is required');
    if (!dto.reason?.trim()) throw new ConflictException('Cancellation reason is required');
    if (!dto.acknowledged) throw new ConflictException('CANCELLATION_ACK_REQUIRED');
    const key = idempotencyKey.trim();
    const requestFingerprint = this.requestFingerprint(bookingId, key, dto.reasonCategory, dto.reason);
    const existing = await this.prisma.bookingCancellation.findFirst({ where: { bookingId, idempotencyKey: key, booking: { agentTenantId: agentTenantId } }, include: { refund: true, financialEvents: true, booking: { include: bookingInclude } } });
    if (existing) { if (existing.requestFingerprint !== requestFingerprint) throw new ConflictException('CANCELLATION_IDEMPOTENCY_KEY_REUSED'); return this.agentProjection(existing.booking, existing); }
    const now = new Date();
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        const booking = await this.lockBooking(tx, bookingId);
        if (booking.agentTenantId !== agentTenantId) throw new NotFoundException('Booking not found');
        const existingCancellation = await tx.bookingCancellation.findUnique({ where: { bookingId }, include: { refund: true, financialEvents: true } });
        if (existingCancellation) return { booking, cancellation: existingCancellation };
        if (booking.recordType !== BookingRecordType.CANONICAL) throw new ConflictException('LEGACY_CANCELLATION_COMPATIBILITY_ONLY');
        if (![BookingStatus.CONFIRMED, BookingStatus.PENDING_VENDOR_CONFIRMATION, BookingStatus.PENDING_MANUAL_REVIEW].includes(booking.status as any)) throw new ConflictException('BOOKING_NOT_CANCELLABLE');
        const calculation = booking.status === BookingStatus.CONFIRMED ? this.calculate(booking, now) : this.pendingCalculation(booking, now);
        if (!calculation.eligible && booking.status === BookingStatus.CONFIRMED) throw new ConflictException(calculation.reasonCodes[0]);
        if (dto.expectedCancellationFingerprint !== calculation.cancellationFingerprint) throw new ConflictException('CANCELLATION_TERMS_CHANGED');
        let allocationCount = 0;
        if (booking.status === BookingStatus.CONFIRMED && !(booking.openValidFrom && !booking.sessionId)) {
          const allocations = await tx.inventoryAllocation.findMany({ where: { bookingId, status: 'CONFIRMED' } });
          if (!allocations.length) throw new ConflictException('CANCELLATION_ALLOCATION_MISSING');
          if (allocations.length > 1) throw new ConflictException('CANCELLATION_ALLOCATION_AMBIGUOUS');
          await this.inventory.releaseAllocationInTransaction(tx, allocations[0].id, 'agent cancellation', user); allocationCount = 1;
        } else if (!booking.openValidFrom) {
          const holds = await tx.inventoryHold.findMany({ where: { bookingId, status: 'ACTIVE' } });
          const hold = this.requirePendingHold(holds);
          await this.inventory.releaseHoldInTransaction(tx, hold.id, 'pending booking withdrawal', user); allocationCount = 0;
        }
        const financialState = booking.status === BookingStatus.CONFIRMED ? calculation.financialState : CancellationFinancialState.CANCELLED_PENDING_FINANCIAL;
        const cancellation: any = await tx.bookingCancellation.create({ data: { bookingId, initiator: CancellationInitiator.AGENT, initiatedByUserId: user.sub, initiatedByTenantId: agentTenantId, reasonCategory: dto.reasonCategory, reason: dto.reason.trim(), cancelledAt: now, serviceTimezone: calculation.serviceTimezone, serviceDateLocal: calculation.serviceDateLocal, cancellationDateLocal: calculation.cancellationDateLocal, daysBeforeService: calculation.daysBeforeService, policyFingerprint: calculation.policyFingerprint, matchedPolicyRule: calculation.matchedPolicyRule as Prisma.InputJsonValue, bookingAmount: calculation.bookingAmount, currency: calculation.currency, cancellationCharge: calculation.cancellationCharge, refundEntitlement: calculation.refundEntitlement, financialState, idempotencyKey: key, requestFingerprint, calculationSnapshot: { ...calculation, allocationCount } as Prisma.InputJsonValue } });
        const updated = await tx.booking.update({ where: { id: bookingId }, data: { status: BookingStatus.CANCELLED, version: { increment: 1 } } });
        if (this.fulfilment) await this.fulfilment.voidForCancellationInTransaction(tx, bookingId, user, dto.reason.trim());
        await this.addBookingEvent(tx, updated, booking.status === BookingStatus.CONFIRMED ? 'AGENT_CANCELLED' : 'AGENT_WITHDREW_PENDING', booking.status, BookingStatus.CANCELLED, user, dto.reason.trim());
        await this.addFinancialEvent(tx, { eventKey: `booking:${bookingId}:cancelled`, bookingId, cancellationId: cancellation.id, type: FinancialEventType.BOOKING_CANCELLED, status: FinancialEventStatus.POSTED, currency: calculation.currency, amount: calculation.cancellationCharge, components: { initiator: 'AGENT', originalBookingAmount: calculation.bookingAmount.toString(), cancellationCharge: calculation.cancellationCharge.toString(), refundEntitlement: calculation.refundEntitlement.toString(), policyFingerprint: calculation.policyFingerprint, matchedRule: calculation.matchedPolicyRule, financialState, economicsSnapshotId: (booking.economicsSnapshot as any)?.id ?? null }, reason: dto.reason.trim(), actorUserId: user.sub, occurredAt: now });
        if (financialState === CancellationFinancialState.REFUND_PENDING) {
          const refund=await this.createRefund(tx,cancellation,calculation.refundEntitlement,calculation.currency,user.sub,now);
          if (booking.mockPayment && dto.reasonCategory==='CUSTOMER_REQUEST')
            await this.queuePolicyRefund(tx,refund.id,now);
        }
        await this.audit.write(tx, { actor: user, tenantId: agentTenantId, action: 'BOOKING_CANCELLED_AGENT', entityType: 'BookingCancellation', entityId: cancellation.id, reason: dto.reason });
        await this.outbox.enqueue(tx, { tenantId: agentTenantId, eventType: 'BOOKING_CANCELLED_AGENT', aggregateType: 'Booking', aggregateId: bookingId, payload: { bookingCode: booking.bookingCode, financialState } });
        return { booking: await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { ...bookingInclude, cancellation: { include: { refund: true, financialEvents: true } } } }), cancellation: await tx.bookingCancellation.findUniqueOrThrow({ where: { id: cancellation.id }, include: { refund: true, financialEvents: true } }) };
      }, { timeout: 30000, maxWait: 30000 });
      return this.agentProjection(saved.booking, saved.cancellation);
    } catch (error: any) {
      if (error?.code === 'P2002') { const duplicate = await this.prisma.bookingCancellation.findFirst({ where: { bookingId, idempotencyKey: key, booking: { agentTenantId: agentTenantId } }, include: { refund: true, financialEvents: true, booking: { include: bookingInclude } } }); if (duplicate) { if (duplicate.requestFingerprint !== requestFingerprint) throw new ConflictException('CANCELLATION_IDEMPOTENCY_KEY_REUSED'); return this.agentProjection(duplicate.booking, duplicate); } const owned = await this.prisma.booking.findFirst({ where: { id: bookingId, agentTenantId }, select: { id: true } }); if (!owned) throw new NotFoundException('Booking not found'); }
      throw error;
    }
  }

  async weatherRefund(user: AuthUser, bookingId: string, offerId: string) {
    return this.operationalCancel(user, bookingId, { reasonCategory: CancellationReasonCategory.WEATHER, reason: 'Guest chose a full weather refund.' },
      CancellationInitiator.AGENT, undefined, undefined, offerId);
  }

  async websitePreview(bookingId: string) {
    const booking = await this.prisma.booking.findFirst({ where: { id: bookingId, channel: 'VENDOR_WEBSITE' }, include: bookingInclude });
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== BookingStatus.CONFIRMED) return { eligible: false };
    return this.agentCalculationProjection(booking, this.calculate(booking, new Date()));
  }

  async websiteWeatherRefund(bookingId: string, offerId: string) {
    await this.operationalCancel(null, bookingId, { reasonCategory: CancellationReasonCategory.WEATHER,
      reason: 'Guest chose a full weather refund.' }, CancellationInitiator.GUEST, undefined, undefined, offerId);
  }

  async websiteCancel(bookingId: string, expectedFingerprint: string) {
    await this.operationalCancel(null, bookingId, { reasonCategory: CancellationReasonCategory.CUSTOMER_REQUEST,
      reason: 'Guest cancelled from website checkout.' }, CancellationInitiator.GUEST, undefined, undefined, undefined, expectedFingerprint);
  }

  async operationalCancel(user: AuthUser | null, bookingId: string, dto: OperationalCancellationDto, initiator: CancellationInitiator, idempotencyKey?: string, outletId?: string, weatherOfferId?: string, guestFingerprint?: string) {
    if (!dto.reason?.trim()) throw new ConflictException('Cancellation reason is required');
    const guest = initiator === CancellationInitiator.GUEST;
    if (!user && !guest) throw new ForbiddenException('Cancellation actor is required');
    const tenantId = initiator === CancellationInitiator.VENDOR ? this.requireVendor(user!) : null;
    const outletScope = initiator === CancellationInitiator.VENDOR
      ? this.outletAccess ? await this.outletAccess.resolve(user!, outletId, { mutation: true, existingObligation: true }) : null
      : null;
    if (initiator === CancellationInitiator.VENDOR && !outletScope) throw new ForbiddenException('Vendor outlet authorization is unavailable');
    const refundAgent = weatherOfferId && !guest ? this.requireAgent(user!) : null;
    const now = new Date();
    const existing = !weatherOfferId && await this.prisma.bookingCancellation.findFirst({ where: { bookingId, ...(guest ? { booking: { channel: 'VENDOR_WEBSITE' } } : {}), ...(tenantId ? { booking: { vendorTenantId: tenantId, outletId: { in: outletScope!.outletIds! } } } : {}) }, include: { booking: { include: bookingInclude }, refund: true, financialEvents: true } });
    if (existing) return this.roleProjection(existing.booking, existing, initiator);
    const key = idempotencyKey?.trim() || null;
    const saved = await this.prisma.$transaction(async (tx) => {
      const booking = await this.lockBooking(tx, bookingId);
      if (tenantId && (booking.vendorTenantId !== tenantId || !outletScope!.outletIds?.includes(booking.outletId || ''))) throw new NotFoundException('Booking not found');
      if (guest && booking.channel !== 'VENDOR_WEBSITE') throw new NotFoundException('Booking not found');
      if (refundAgent && booking.agentTenantId !== refundAgent) throw new NotFoundException('Booking not found');
      if (booking.recordType !== BookingRecordType.CANONICAL) throw new ConflictException('LEGACY_CANCELLATION_COMPATIBILITY_ONLY');
      const weatherOffer = weatherOfferId ? await tx.bookingWeatherReschedule.findFirst({ where: { id: weatherOfferId, bookingId } }) : null;
      if (weatherOfferId && (!weatherOffer || !weatherOffer.refundAllowed)) throw new ConflictException('This weather offer does not allow a refund.');
      const already = await tx.bookingCancellation.findUnique({ where: { bookingId }, include: { refund: true, financialEvents: true } });
      if (already && (!weatherOfferId || weatherOffer && ['REFUNDED','REFUND_REQUESTED','REFUND_FAILED'].includes(weatherOffer.status) && (already.calculationSnapshot as any)?.weatherOfferId === weatherOffer.id)) return { booking, cancellation: already };
      if (weatherOfferId && (weatherOffer?.status !== 'PENDING' || booking.status !== BookingStatus.WEATHER_RESCHEDULING))
        throw new ConflictException('The weather rescheduling offer is closed.');
      const weatherCancellation = initiator === CancellationInitiator.VENDOR && !dto.noShow &&
        [CancellationReasonCategory.WEATHER, CancellationReasonCategory.SAFETY].some(reason => reason === dto.reasonCategory);
      if (weatherCancellation && booking.status === BookingStatus.WEATHER_RESCHEDULING) {
        const offer = await tx.bookingWeatherReschedule.findFirstOrThrow({ where: { bookingId, status: 'PENDING' } });
        return { weatherResult: { id: bookingId, bookingCode: booking.bookingCode, status: booking.status, weatherReschedule: offer } };
      }
      if (initiator === CancellationInitiator.ADMIN && dto.expectedBookingVersion != null && dto.expectedBookingVersion !== booking.version) {
        throw new ConflictException({ code: 'BOOKING_CHANGED', message: 'The booking changed. Review the cancellation again.' });
      }
      if (!weatherOffer && ![BookingStatus.CONFIRMED, BookingStatus.PENDING_VENDOR_CONFIRMATION, BookingStatus.PENDING_MANUAL_REVIEW].includes(booking.status as any)) throw new ConflictException('BOOKING_NOT_CANCELLABLE');
      const policy = this.thresholdPolicy(booking.operationalSnapshot);
      const weather = weatherCancellation && booking.status === BookingStatus.CONFIRMED ? policy?.weather : undefined;
      const directWebsite = booking.channel === 'VENDOR_WEBSITE';
      if (weather === 'RESCHEDULE_ONLY' || weather === 'RESCHEDULE_OR_REFUND') {
        if (dto.expectedBookingVersion !== booking.version) throw new ConflictException('The booking changed. Review the cancellation again.');
        if (!this.weatherRescheduling) throw new ConflictException('Weather rescheduling is unavailable.');
        const weatherResult = await this.weatherRescheduling.offerInTransaction(tx, booking, user!, dto.reason.trim(), weather === 'RESCHEDULE_OR_REFUND', dto.reasonCategory);
        return { weatherResult };
      }
      if (dto.noShow && (initiator !== CancellationInitiator.VENDOR || booking.status !== BookingStatus.CONFIRMED || !policy))
        throw new ConflictException('A no-show requires a confirmed booking with a saved refund policy.');
      if (dto.noShow) {
        const serviceStart = this.refundServiceStart(booking.operationalSnapshot);
        if (!serviceStart || now < serviceStart) throw new ConflictException('A no-show can only be recorded after the activity starts.');
      }
      const guestCalculation = guest && !weatherOffer ? this.calculate(booking, now) : null;
      if (guestCalculation && (!guestCalculation.eligible || guestCalculation.cancellationFingerprint !== guestFingerprint)) {
        throw new ConflictException(guestCalculation.reasonCodes[0] || 'Cancellation terms changed. Review them again.');
      }
      const unassignedOpenTicket = booking.openValidFrom && !booking.sessionId;
      const allocations = booking.status === BookingStatus.CONFIRMED ? await tx.inventoryAllocation.findMany({ where: { bookingId, status: 'CONFIRMED' } }) : [];
      if (allocations.length > 1) throw new ConflictException('CANCELLATION_ALLOCATION_AMBIGUOUS');
      if (booking.status === BookingStatus.CONFIRMED && !unassignedOpenTicket && !allocations.length) throw new ConflictException('CANCELLATION_ALLOCATION_MISSING');
      if (allocations.length) await this.inventory.releaseAllocationInTransaction(tx, allocations[0].id, `${initiator.toLowerCase()} cancellation`, user);
      else if (!weatherOffer && !unassignedOpenTicket) { const holds = await tx.inventoryHold.findMany({ where: { bookingId, status: 'ACTIVE' } }); const hold = this.requirePendingHold(holds); await this.inventory.releaseHoldInTransaction(tx, hold.id, `${initiator.toLowerCase()} cancellation`, user); }
      const provenance = this.operationalProvenance(booking, now);
      const refundPct = dto.noShow ? policy!.finalRefundPct : weatherOffer || weather === 'FULL_REFUND' || (directWebsite && !guest) ? 100 : null;
      const bookingAmount = this.money(booking.amount);
      const refund = guestCalculation ? guestCalculation.refundEntitlement as Prisma.Decimal : refundPct == null ? this.money(0) : this.round(bookingAmount.mul(refundPct).div(100));
      const charge = guestCalculation ? guestCalculation.cancellationCharge : refundPct == null ? this.money(0) : bookingAmount.minus(refund);
      const financialState = refund.gt(0) ? CancellationFinancialState.REFUND_PENDING :
        refundPct != null || guestCalculation ? CancellationFinancialState.CANCELLED_NO_REFUND : CancellationFinancialState.CANCELLED_PENDING_FINANCIAL;
      const policyReason = guest ? 'GUEST_BOOKING_POLICY' : dto.noShow ? 'NO_SHOW' : weatherOffer ? 'WEATHER_REFUND_CHOSEN' : weather || (directWebsite ? 'WEBSITE_SERVICE_CANCELLED' : 'operational financial review');
      const cancellationInitiator = weatherOffer ? CancellationInitiator.VENDOR : initiator;
      const cancellation: any = await tx.bookingCancellation.create({ data: { bookingId, initiator: cancellationInitiator, initiatedByUserId: weatherOffer?.openedById ?? user?.sub, initiatedByTenantId: directWebsite || weatherOffer ? booking.vendorTenantId : tenantId, reasonCategory: dto.reasonCategory, reason: dto.reason.trim(), cancelledAt: now, serviceTimezone: provenance.serviceTimezone, serviceDateLocal: provenance.serviceDateLocal, cancellationDateLocal: provenance.cancellationDateLocal, daysBeforeService: provenance.daysBeforeService, policyFingerprint: refundPct == null && !guestCalculation ? null : (booking.operationalSnapshot as { cancellationPolicyFingerprint?: string })?.cancellationPolicyFingerprint, matchedPolicyRule: guestCalculation?.matchedPolicyRule ?? (refundPct == null ? Prisma.JsonNull : { refundPct, reason: policyReason }), bookingAmount, currency: booking.currency, cancellationCharge: charge, refundEntitlement: refund, financialState, idempotencyKey: key, requestFingerprint: this.requestFingerprint(bookingId, key ?? 'operational', dto.reasonCategory, dto.reason), calculationSnapshot: { initiator: cancellationInitiator, policy: policyReason, ...(weatherOffer ? { weatherOfferId: weatherOffer.id } : {}), ...provenance } } });
      const updated = await tx.booking.update({ where: { id: bookingId }, data: { status: BookingStatus.CANCELLED, version: { increment: 1 } } });
      if (weatherOffer) await tx.bookingWeatherReschedule.update({ where: { id: weatherOffer.id }, data: { status: directWebsite ? 'REFUNDED' : 'REFUND_REQUESTED', resolvedById: user?.sub, resolvedAt: now } });
      else if (this.fulfilment) await this.fulfilment.voidForCancellationInTransaction(tx, bookingId, user, dto.reason.trim());
      await this.addBookingEvent(tx, updated, weatherOffer ? 'BOOKING_WEATHER_REFUND_CHOSEN' : guest ? 'GUEST_CANCELLED' : initiator === CancellationInitiator.VENDOR ? 'VENDOR_CANCELLED' : 'ADMIN_CANCELLED', booking.status, BookingStatus.CANCELLED, user, dto.reason.trim());
      await this.addFinancialEvent(tx, { eventKey: `booking:${bookingId}:cancelled`, bookingId, cancellationId: cancellation.id, type: FinancialEventType.BOOKING_CANCELLED, status: financialState === CancellationFinancialState.CANCELLED_PENDING_FINANCIAL ? FinancialEventStatus.PENDING : FinancialEventStatus.POSTED, currency: booking.currency, amount: financialState === CancellationFinancialState.CANCELLED_PENDING_FINANCIAL ? null : charge, components: { initiator: cancellationInitiator, originalBookingAmount: booking.amount.toString(), currency: booking.currency, reasonCategory: dto.reasonCategory, financialState, ...(refundPct == null && !guestCalculation ? {} : { refundEntitlement: refund.toString(), cancellationCharge: charge.toString(), refundPct, noShow: Boolean(dto.noShow) }), economicsSnapshotId: (booking.economicsSnapshot as any)?.id ?? null }, reason: dto.reason.trim(), actorUserId: user?.sub, occurredAt: now });
      const refundRecord = refund.gt(0) ? await this.createRefund(tx, cancellation, refund, booking.currency, user?.sub, now) : null;
      if (refundRecord && !weatherOffer && !dto.noShow && initiator===CancellationInitiator.VENDOR &&
          dto.reasonCategory==='WEATHER' && weather==='FULL_REFUND' && booking.mockPayment && !directWebsite)
        await this.queuePolicyRefund(tx,refundRecord.id,now);
      if (refundRecord && refundAgent && weatherOffer?.sourceCategory === 'WEATHER' &&
          policy?.weather === 'RESCHEDULE_OR_REFUND' && booking.mockPayment && simulationAvailable()) {
        const config = await tx.paymentGatewayConfig.findUnique({ where: { id: gatewayId } });
        if (config && weatherEnabled(updated, config) &&
            capturedInFull(updated, await tx.paymentOrder.findUnique({ where: { bookingId } })) &&
            booking.economicsSnapshot?.vendorPayable != null) {
          await this.recordRefundAdjustment(tx, booking, cancellation.id, weatherOffer.id, now);
          await this.queueAutomatic(tx, updated, refundRecord.id, weatherChoice, config, now);
        }
      }
      const eventType = guest ? 'BOOKING_CANCELLED_GUEST' : weatherOffer || initiator === CancellationInitiator.VENDOR ? 'BOOKING_CANCELLED_VENDOR' : 'BOOKING_CANCELLED_ADMIN';
      await this.audit.write(tx, { actor: user ?? undefined, tenantId: directWebsite ? booking.vendorTenantId : tenantId ?? refundAgent ?? undefined, action: eventType, entityType: 'BookingCancellation', entityId: cancellation.id, reason: dto.reason });
      await this.outbox.enqueue(tx, { tenantId: tenantId ?? (directWebsite || weatherOffer ? booking.vendorTenantId : undefined), eventType, aggregateType: 'Booking', aggregateId: bookingId, payload: { bookingCode: booking.bookingCode, financialState } });
      return { booking: updated, cancellation: { ...cancellation, refund: refundRecord } };
    }, { timeout: 30000, maxWait: 30000 });
    return saved.weatherResult ?? this.roleProjection(saved.booking, saved.cancellation, initiator);
  }

  // Only one offer can have a refund choice per cancelled booking. Do not rewrite legacy offers.
  private async weatherProgress(tx: Prisma.TransactionClient, bookingId: string,
      status: 'REFUNDED' | 'REFUND_REQUESTED' | 'REFUND_FAILED') {
    await tx.bookingWeatherReschedule.updateMany({
      where: { bookingId, status: status === 'REFUND_REQUESTED' ? 'REFUND_FAILED' : 'REFUND_REQUESTED' },
      data: { status },
    });
  }

  // Reverse the vendor entitlement, never the higher agent-facing price.
  private verifyPolicy(row:PolicyRow) {
    const c=row.cancellation;
    if (c.initiator==='AGENT') {
      const terms=this.calculate(row.booking,c.cancelledAt);
      return terms.eligible ? policyEvidence(row,terms.refundEntitlement) : null;
    }
    const policy=this.thresholdPolicy(row.booking.operationalSnapshot);
    return policy?.weather==='FULL_REFUND' ? policyEvidence(row,row.booking.amount) : null;
  }

  private async queuePolicyRefund(tx:Prisma.TransactionClient,id:string,now:Date) {
    if (!simulationAvailable()) return;
    const config=await tx.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
    if (!config?.enabled) return;
    const row=await tx.refund.findUniqueOrThrow({where:{id},include:policyRefundInclude});
    if (row.autoReason || row.nextAttemptAt || row.autoAttempts || row.cancellation.vendorSettlementResolution) return;
    const proof=this.verifyPolicy(row);
    if (!proof || !enabledPolicy(config,proof.reason)) return;
    await this.recordRefundAdjustment(tx,row.booking,row.cancellationId,null,now,proof.finalVendor,proof.reason);
    await this.queueAutomatic(tx,row.booking,id,proof.reason,config,now,{
      capture:proof.capture,refundAmount:row.amount.toString(),charge:row.cancellation.cancellationCharge!.toString(),
      finalVendor:proof.finalVendor.toString(),voyaRetained:proof.retained.toString(),
    });
  }

  private async recordRefundAdjustment(tx: Prisma.TransactionClient, booking: any,
      cancellationId: string, offerId: string | null, now: Date, final = new Prisma.Decimal(0), policyReason?:PolicyReason) {
    const original = new Prisma.Decimal(booking.economicsSnapshot.vendorPayable);
    const delta = final.sub(original);
    const settled = await tx.settlementEventAllocation.findFirst({
      where: { status: 'SETTLED', financialEvent: { bookingId: booking.id, type: 'BOOKING_CONFIRMED' } },
      select: { id: true },
    });
    const customer=policyReason==='CUSTOMER_PARTIAL' || policyReason==='CUSTOMER_FULL';
    const reference = customer ? (settled?'CUSTOMER_RECOVERY:':'CUSTOMER_REVERSAL:')+cancellationId :
      final.gt(0) ? 'QA_PARTIAL_REVERSAL:'+cancellationId :
      (settled ? 'WEATHER_RECOVERY:' : 'WEATHER_REVERSAL:') + (offerId ?? cancellationId);
    const reason = customer ? (policyReason==='CUSTOMER_PARTIAL'?'Proportional customer refund. ':'Full customer refund. ')+
      (settled?'Recovery due on prior payout.':'Vendor entitlement adjusted.') :
      final.gt(0) ? 'Partial cancellation. Vendor share retained proportionally.' :
      settled ? 'Weather refund after vendor settlement. Recovery due.' : 'Full weather refund. Vendor payable reversed.';
    const event = await tx.financialEvent.create({ data: {
      eventKey: 'cancellation-vendor-adjustment:' + cancellationId, bookingId: booking.id,
      vendorTenantId: booking.vendorTenantId, outletId: booking.outletId, agentTenantId: booking.agentTenantId,
      cancellationId, type: 'VENDOR_ADJUSTMENT', status: 'POSTED', currency: booking.currency,
      amount: delta, vendorAmount: delta, reason, reference, occurredAt: now,
      components: { adjustmentKind:'CANCELLATION_VENDOR_LIABILITY', originalVendorPayable: original.toString(),
        finalVendorPayable:final.toString(), signedDelta:delta.toString(), economicsSnapshotId:booking.economicsSnapshot.id,
        settledAllocationId:settled?.id ?? null, weatherOfferId:offerId },
    }});
    const resolution = await tx.cancellationVendorSettlementResolution.create({ data: {
      bookingId:booking.id, cancellationId, vendorTenantId:booking.vendorTenantId,
      originalVendorPayable:original, finalVendorPayable:final.toNumber(), vendorAdjustmentAmount:delta,
      financialEventId:event.id, reference, reason, resolvedById:'SYSTEM_AUTO_REFUND',
    }});
    await this.audit.write(tx, { action:'CANCELLATION_VENDOR_SETTLEMENT_RESOLVED',
      tenantId:booking.vendorTenantId, entityType:'BookingCancellation', entityId:cancellationId,
      reason, afterState:resolution });
  }

  // Rejection and expiry already released the inventory hold. Only create financial evidence here.
  async terminalRefund(tx:Prisma.TransactionClient,booking:any,actor:AuthUser|null|undefined,reason:string,now:Date,allowAutomatic=true) {
    const payment=await tx.paymentOrder.findUnique({where:{bookingId:booking.id}});
    if(payment?.provider!==gatewayId || payment.state!=='CAPTURED' || !payment.amount.eq(booking.amount))
      throw new ConflictException('Captured payment missing');
    const provenance=this.operationalProvenance(booking,now);
    const initiator=actor?.role==='VENDOR'?CancellationInitiator.VENDOR:CancellationInitiator.ADMIN;
    const cancellation=await tx.bookingCancellation.create({data:{
      bookingId:booking.id,initiator,initiatedByUserId:actor?.sub,initiatedByTenantId:actor?.tenantId,
      reasonCategory:CancellationReasonCategory.VENDOR_OPERATIONAL,reason,cancelledAt:now,...provenance,
      bookingAmount:booking.amount,currency:booking.currency,cancellationCharge:0,refundEntitlement:booking.amount,
      financialState:CancellationFinancialState.REFUND_PENDING,calculationSnapshot:{...provenance,terminal:booking.status}
    }});
    const refund = await this.createRefund(tx,cancellation,booking.amount,booking.currency,actor?.sub,now);
    if (!allowAutomatic) return;
    const config = await tx.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
    const autoReason = automaticReason(booking,config);
    if (!autoReason || !config || !simulationAvailable()) return;
    await this.queueAutomatic(tx, booking, refund.id, autoReason, config, now);
  }

  private async queueAutomatic(tx: Prisma.TransactionClient, booking: { id:string; vendorTenantId:string },
      refundId:string, autoReason:string, config:{autoRetry:boolean;retryLimit:number;notifyFinance:boolean}, now:Date, evidence:Record<string,string>={}) {
    const autoRetryLimit = config.autoRetry ? config.retryLimit : 0;
    await tx.refund.update({where:{id:refundId},data:{
      autoReason, autoRetryLimit, autoNotify:config.notifyFinance, nextAttemptAt:now,
    }});
    const metadata = {refundId, autoReason, autoRetryLimit,...evidence};
    await this.audit.write(tx,{action:'AUTO_REFUND_QUEUED',tenantId:booking.vendorTenantId,entityType:'Refund',entityId:refundId,metadata});
    await tx.bookingEvent.create({data:{bookingId:booking.id,eventType:'AUTO_REFUND_QUEUED',metadata}});
  }

  private async hasWeatherWalletEntry(db: Prisma.TransactionClient, booking: {id:string; bookingCode:string; agentTenantId:string|null},
    id:string, bookingCode?:string|null, refundCode?:string|null) {
    const keys = [booking.id,booking.bookingCode,bookingCode,refundCode,id].filter((key):key is string=>!!key);
    return !!await db.agentWalletLedger.findFirst({where:{agentTenantId:booking.agentTenantId!,
      OR:keys.map(key=>({reference:{contains:key}}))},select:{id:true}});
  }

  async historicalWeather(user: AuthUser) {
    requireDemoAdmin(user);
    const [config, rows] = await Promise.all([
      this.prisma.paymentGatewayConfig.findUnique({where:{id:gatewayId}}),
      this.prisma.refund.findMany({
        where:{status:'PENDING',autoReason:null,booking:{channel:'VOYA_AGENT'},OR:[
          {cancellation:{reasonCategory:'WEATHER'},booking:{weatherReschedules:{some:{sourceCategory:null,status:'REFUNDED',refundAllowed:true}}}},
          {cancellation:{reasonCategory:{in:['CUSTOMER_REQUEST','WEATHER']}},booking:{idempotencyKey:{startsWith:'voya-new-qa-'}}},
        ]},
        include:historicalInclude, orderBy:{requestedAt:'asc'},
      }),
    ]);
    const [bookings, refunds] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.BOOKING, rows.map(r=>r.bookingId)),
      publicIdentifierMap(this.prisma, PublicEntity.REFUND, rows.map(r=>r.id)),
    ]);
    return Promise.all(rows.map(async row=>{
      const bookingCode=bookings.get(row.bookingId) ?? row.booking.bookingCode, refundCode=refunds.get(row.id);
      const check=inspectHistory(row,config);
      const wallet=(check.evidence==='VERIFY_TEST' || check.evidence==='SIMULATE') &&
        await this.hasWeatherWalletEntry(this.prisma,row.booking,row.id,bookingCode,refundCode);
      return {
        id:row.id, version:row.version, bookingCode, refundCode, amount:row.amount.toString(), currency:row.currency,
        payment:row.booking.paymentOrder?.state ?? 'Missing', weatherReason:row.booking.weatherReschedules[0]?.reason ?? row.cancellation.reason,
        bookingAmount:row.booking.amount.toString(), charge:row.cancellation.cancellationCharge?.toString(),
        ...('script' in check && check.script && {scenario:check.script.autoReason,
          finalVendor:check.script.finalVendor.toString(), retained:check.script.retained.toString()}),
        vendorAmount:row.booking.economicsSnapshot?.vendorPayable.toString(),
        ...(wallet ? {evidence:'BLOCKED',reason:'Wallet evidence needs Finance review.'} : check),
      };
    }));
  }

  async reconcileWeather(user: AuthUser, id: string, input: ReconcileWeatherDto) {
    requireDemoAdmin(user);
    return this.prisma.$transaction(async tx=>{
      const locked = await tx.$queryRaw<{bookingId:string}[]>`SELECT "bookingId" FROM "Refund" WHERE id = ${id} FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Refund not found');
      await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${locked[0].bookingId} FOR UPDATE`;
      const row = await tx.refund.findUniqueOrThrow({where:{id},include:historicalInclude});
      const b = row.booking, offer = b.weatherReschedules[0];
      const config = await tx.paymentGatewayConfig.findUnique({where:{id:gatewayId}});
      const check = inspectHistory(row, config);
      if (!config || check.evidence==='BLOCKED') throw new ConflictException(check.reason);
      if (input.expectedVersion!==row.version || input.evidence!==check.evidence)
        throw new ConflictException('Refund changed. Refresh historical refunds.');
      const now = new Date();
      let reference = b.paymentOrder?.events.find(e=>e.state==='CAPTURED')?.reference;
      const script='script' in check ? check.script : undefined;
      const verifying=check.evidence==='VERIFY_TEST';
      const reason=verifying && typeof input.verificationReason==='string' ? input.verificationReason.trim() : '';
      if (verifying && (input.confirmTest!==true || reason.length<10 || reason.length>300))
        throw new ConflictException('Confirm the test booking and give a reason of 10 to 300 characters.');
      if (check.evidence==='SIMULATE' || verifying) {
        const bookingCode = await publicIdentifier(tx,PublicEntity.BOOKING,b.id);
        const refundCode = await publicIdentifier(tx,PublicEntity.REFUND,id);
        if (await this.hasWeatherWalletEntry(tx,b,id,bookingCode,refundCode))
          throw new ConflictException('Wallet evidence needs Finance review.');
        const order = await tx.paymentOrder.create({data:{
          requestKey:'historical-weather:'+id, source:script ? script.autoReason+':'+id : 'QA_WEATHER_RECONCILIATION:'+id, provider:gatewayId,
          agentTenantId:b.agentTenantId!, vendorTenantId:b.vendorTenantId, outletId:b.outletId!,
          title:(script?.autoReason===qaPartial?'Historical partial simulation · ':'Historical weather simulation · ')+(bookingCode || b.bookingCode), mode:b.bookingMode!,
          amount:b.amount, vendorNet:b.economicsSnapshot!.vendorPayable, state:'OPEN',
          trigger:config.trigger, cycle:config.cycle, weekday:config.weekday, slaMinutes:0,
        }});
        const receipt = await postGatewayResult(tx,order,'CAPTURE',user.sub,'HISTORICAL_SIMULATION',b.id);
        reference = receipt.reference;
        await tx.booking.update({where:{id:b.id},data:{mockPayment:true,version:{increment:1}}});
      }
      if (!script) {
        await tx.bookingWeatherReschedule.update({where:{id:offer.id},data:{
          sourceCategory:'WEATHER',status:'REFUND_REQUESTED',
        }});
      }
      await this.recordRefundAdjustment(tx,b,row.cancellationId,offer?.id ?? null,now,script?.finalVendor);
      await tx.refund.update({where:{id},data:{version:{increment:1}}});
      await this.queueAutomatic(tx,b,id,script?.autoReason ?? weatherChoice,config,now);
      const action=script?'DEMO_QA_REFUND_RECONCILED':'DEMO_WEATHER_REFUND_RECONCILED';
      const metadata = {refundId:id,bookingId:b.id,evidence:check.evidence,reference,amount:row.amount.toString(),
        ...(script ? {scenario:script.autoReason, captured:b.amount.toString(), finalVendor:script.finalVendor.toString(),
          voyaRetained:script.retained.toString(),charge:row.cancellation.cancellationCharge!.toString()} :
          {offerId:offer.id,previousOfferStatus:offer.status,previousCategory:offer.sourceCategory})};
      await tx.bookingEvent.create({data:{bookingId:b.id,eventType:action,
        actorUserId:user.sub,actorRole:user.role,metadata}});
      await this.audit.write(tx,{actor:user,action,tenantId:b.vendorTenantId,
        entityType:'Refund',entityId:id,metadata,
        ...(verifying && {reason, beforeState:{mockPayment:false}, afterState:{mockPayment:true,confirmedTest:true}})});
      return {id, status:'PENDING', evidence:check.evidence};
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:20000});
  }

  async refunds(bookingId?: string, scope?: AdminRefundListQueryDto['scope']) {
    const where: Prisma.RefundWhereInput = { ...(bookingId && { bookingId }), ...(scope === 'automatic-failures' && automaticRefundAlertWhere) };
    const rows = await this.prisma.refund.findMany({ where,
      include: { vendorRecovery:{select:{amount:true,writtenOff:true,recovered:true,reserved:true,closedAt:true}}, cancellation: { include: { vendorSettlementResolution: true } }, booking: { select: { id: true, bookingCode: true, status: true, currency: true, customerName: true, vendorTenantId: true, channel: true, paymentOrder:{select:{method:true}}, ...testBookingSelect } } }, orderBy: { createdAt: 'asc' } });
    const [bookingCodes, refundCodes] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.BOOKING, rows.map((row) => row.booking.id)),
      publicIdentifierMap(this.prisma, PublicEntity.REFUND, rows.map((row) => row.id)),
    ]);
    return rows.map(row => {
      const { product, operationalSnapshot, paymentOrder, ...booking } = row.booking;
      return {
        ...row, ...(paymentOrder?.method==='HISTORICAL_SIMULATION' && {historicalSimulation:true}),
        testData: isTestBooking(row.booking), reviewState: refundReviewState(row),
        ...(refundCodes.get(row.id) ? { publicCode: refundCodes.get(row.id) } : {}),
        booking: { ...booking, publicCode: bookingCodes.get(booking.id) ?? null },
      };
    });
  }

  async refundReview(user: AuthUser, id: string) {
    const refund = await this.prisma.refund.findUnique({
      where: { id }, include: {
        cancellation: { include: { vendorSettlementResolution: true } },
        booking: { select: { id: true, bookingCode: true, channel: true, vendorTenant: { select: { name: true } },
          economicsSnapshot: { select: { voyaRevenue: true } } } },
      },
    });
    if (!refund) throw new NotFoundException('Refund not found');
    const requesterId = refund.createdById ?? refund.cancellation.initiatedByUserId;
    const [bookingCode, refundCode, people, assignment, evidence] = await Promise.all([
      publicIdentifier(this.prisma, PublicEntity.BOOKING, refund.booking.id),
      publicIdentifier(this.prisma, PublicEntity.REFUND, id),
      this.prisma.user.findMany({ where: { id: { in: [requesterId, refund.reviewedById].filter((key): key is string => Boolean(key)) } },
        select: { id: true, fullName: true } }),
      this.prisma.adminWorkItem.findUnique({ where: { type_referenceId: { type: 'REFUND', referenceId: id } }, select: { assigneeId: true } }),
      hasPermission(user, 'refund.view') && hasPermission(user, 'admin.booking.read')
        ? readRefundBookingEvidence(this.prisma, refund.booking.id) : null,
    ]);
    const reviewState = refundReviewState(refund);
    const canDecide = hasPermission(user, 'refund.manage') && requesterId !== user.sub &&
      (!assignment?.assigneeId || assignment.assigneeId === user.sub) &&
      refund.status === RefundStatus.PENDING && (reviewState === 'AWAITING_REVIEW' || reviewState === 'REJECTED');
    const recovery = refund.cancellation.vendorSettlementResolution?.vendorAdjustmentAmount;
    return {
      id, bookingId: refund.booking.id, bookingCode: bookingCode ?? refund.booking.bookingCode, refundCode, version: refund.version,
      reviewState, canDecide, status: refund.status, currency: refund.currency, amount: refund.amount.toString(),
      bookingAmount: refund.cancellation.bookingAmount.toString(), cancellationCharge: refund.cancellation.cancellationCharge.toString(),
      vendorRecovery: recovery?.negated().toString() ?? null, originalMargin: refund.booking.economicsSnapshot?.voyaRevenue?.toString() ?? null,
      reason: refund.cancellation.reason, reasonCategory: refund.cancellation.reasonCategory, vendor: refund.booking.vendorTenant.name,
      requestedBy: people.find(person => person.id === requesterId)?.fullName ?? null,
      reviewedBy: people.find(person => person.id === refund.reviewedById)?.fullName ?? null,
      reviewedAt: refund.reviewedAt, reviewReason: refund.reviewReason, evidence,
    };
  }

  async decideRefundReview(user: AuthUser, id: string, dto: DecideRefundReviewDto) {
    if (!hasPermission(user, 'refund.manage')) throw new ForbiddenException('Only authorized Finance staff can decide a refund review.');
    const reason = dto.reason?.trim() || null;
    await this.prisma.$transaction(async tx => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "Refund" WHERE id = ${id} FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Refund not found');
      const refund = await tx.refund.findUniqueOrThrow({ where: { id }, include: { booking: true, cancellation: true } });
      if (refund.autoReason) throw new ConflictException('Automatic refunds cannot be approved or rejected manually.');
      if (refund.booking.channel === 'VENDOR_WEBSITE') throw new ConflictException('The vendor website handles this refund.');
      const requesterId = refund.createdById ?? refund.cancellation.initiatedByUserId;
      if (requesterId === user.sub) throw new ForbiddenException('A different Finance reviewer must decide this refund.');
      if (refund.reviewDecision === dto.decision && refund.reviewedById === user.sub &&
        refund.version === dto.expectedVersion + 1 && refund.reviewReason === reason) return;
      if (refund.version !== dto.expectedVersion) throw new ConflictException('The refund changed. Reopen its review.');
      if (refund.status !== RefundStatus.PENDING || refund.cancellation.financialState !== CancellationFinancialState.REFUND_PENDING ||
        refund.reviewDecision === RefundReviewDecision.APPROVED)
        throw new ConflictException('This refund is no longer waiting for review.');
      if (refund.reviewDecision === RefundReviewDecision.REJECTED && dto.decision !== RefundReviewDecision.APPROVED)
        throw new ConflictException('This refund review is already rejected.');
      if ((dto.decision === RefundReviewDecision.REJECTED || refund.reviewDecision === RefundReviewDecision.REJECTED) && !reason)
        throw new ConflictException('Enter a review reason.');
      if (!refund.amount.gt(0) || !refund.amount.eq(refund.cancellation.refundEntitlement) || refund.currency !== refund.cancellation.currency)
        throw new ConflictException('The refund amount no longer matches the saved cancellation.');

      const key = { type: 'REFUND', referenceId: id };
      await tx.adminWorkItem.createMany({ data: [key], skipDuplicates: true });
      await tx.$queryRaw`SELECT id FROM "AdminWorkItem" WHERE type = 'REFUND' AND "referenceId" = ${id} FOR UPDATE`;
      const assignment = await tx.adminWorkItem.findUniqueOrThrow({ where: { type_referenceId: key } });
      if (assignment.assigneeId && assignment.assigneeId !== user.sub)
        throw new ConflictException('This refund is assigned to another reviewer.');
      const now = new Date();
      await tx.refund.update({ where: { id }, data: {
        reviewDecision: dto.decision, reviewedById: user.sub, reviewedAt: now, reviewReason: reason, version: { increment: 1 },
      } });
      if (dto.decision === RefundReviewDecision.REJECTED) {
        await tx.adminWorkItem.update({ where: { id: assignment.id }, data: {
          assigneeId: null, decision: 'REJECTED', decidedAt: now, decidedById: user.sub,
        } });
      } else if (refund.reviewDecision === RefundReviewDecision.REJECTED) {
        await tx.adminWorkItem.update({ where: { id: assignment.id }, data: { decision: null, decidedAt: null, decidedById: null } });
      }
      const action = dto.decision === RefundReviewDecision.APPROVED ? 'REFUND_APPROVED' : 'REFUND_REVIEW_REJECTED';
      await this.audit.write(tx, { actor: user, tenantId: refund.booking.vendorTenantId, action, entityType: 'Refund', entityId: id,
        reason: reason ?? undefined, beforeState: { reviewDecision: refund.reviewDecision },
        afterState: { reviewDecision: dto.decision, amount: refund.amount.toString(), currency: refund.currency } });
      await tx.bookingEvent.create({ data: { bookingId: refund.bookingId, eventType: action, fromStatus: BookingStatus.CANCELLED,
        toStatus: BookingStatus.CANCELLED, actorUserId: user.sub, actorRole: user.role, reason, metadata: { refundId: id } } });
    });
    return this.refundReview(user, id);
  }

  async operationalCancellations(query: AdminCancellationListQueryDto = {}) {
    const rows = await this.prisma.bookingCancellation.findMany({
      where: { ...(query.bookingId ? { bookingId: query.bookingId } : {}), ...(query.financialState ? { financialState: query.financialState } : {}), ...(query.initiator ? { initiator: query.initiator } : {}), ...(query.createdFrom || query.createdTo ? { createdAt: { ...(query.createdFrom ? { gte: new Date(`${query.createdFrom}T00:00:00.000Z`) } : {}), ...(query.createdTo ? { lte: new Date(`${query.createdTo}T23:59:59.999Z`) } : {}) } } : {}) },
      include: { vendorSettlementResolution: true, booking: { select: { id: true, bookingCode: true, economicsSnapshot: { select: { vendorPayable: true } }, vendorTenant: { select: { id: true, name: true } }, agentTenant: { select: { id: true, name: true } } } } },
      orderBy: { cancelledAt: 'desc' },
    });
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.BOOKING, rows.map((row) => row.booking.id));
    return rows.map((row) => ({ cancellationId: row.id, bookingCode: row.booking.bookingCode, publicCode: codes.get(row.booking.id) ?? null, vendor: row.booking.vendorTenant, agent: row.booking.agentTenant, initiator: row.initiator, reasonCategory: row.reasonCategory, reason: row.reason, bookingAmount: row.bookingAmount.toString(), currency: row.currency, cancellationCharge: row.cancellationCharge.toString(), refundEntitlement: row.refundEntitlement.toString(), financialState: row.financialState, cancelledAt: row.cancelledAt, vendorPayable: row.booking.economicsSnapshot?.vendorPayable?.toString() ?? null, finalVendorPayable: row.vendorSettlementResolution?.finalVendorPayable?.toString() ?? null, vendorSettlementResolved: Boolean(row.vendorSettlementResolution) }));
  }

  async confirmRefund(user: AuthUser, id: string, dto: RefundConfirmDto) {
    if (!dto.externalReference?.trim()) throw new ConflictException('External reference is required');
    return this.refundTransition(user, id, 'CONFIRM', dto.externalReference.trim(), dto.note?.trim(), dto.funder);
  }
  async failRefund(user: AuthUser, id: string, dto: RefundFailDto) { if (!dto.reason?.trim()) throw new ConflictException('Refund failure reason is required'); return this.refundTransition(user, id, 'FAIL', dto.reason.trim(), dto.reason); }
  async retryRefund(user: AuthUser, id: string) { return this.refundTransition(user, id, 'RETRY', 'retry', 'Explicit finance retry'); }

  async resolveFinancial(user: AuthUser, cancellationId: string, dto: FinancialResolutionDto) {
    if (!dto.reason?.trim()) throw new ConflictException('Resolution reason is required');
    const charge = this.financialMoney(dto.cancellationCharge, 'cancellationCharge');
    const refund = this.financialMoney(dto.refundEntitlement, 'refundEntitlement');
    const saved = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRawUnsafe<any[]>(`SELECT "id" FROM "public"."BookingCancellation" WHERE "id" = $1 FOR UPDATE`, cancellationId);
      if (!locked[0]) throw new NotFoundException('Cancellation not found');
      const cancellation = await tx.bookingCancellation.findUniqueOrThrow({ where: { id: cancellationId }, include: { booking: { include: { economicsSnapshot: true } }, refund: true } });
      if (cancellation.financialState !== CancellationFinancialState.CANCELLED_PENDING_FINANCIAL) throw new ConflictException('FINANCIAL_STATE_NOT_PENDING');
      if (cancellation.refund) throw new ConflictException('FINANCIAL_STATE_ALREADY_RESOLVED');
      const bookingAmount = this.round(this.money(cancellation.bookingAmount));
      const roundedCharge = this.round(charge); const roundedRefund = this.round(refund);
      if (roundedCharge.lt(0) || roundedRefund.lt(0)) throw new ConflictException('FINANCIAL_AMOUNT_NEGATIVE');
      if (roundedCharge.gt(bookingAmount)) throw new ConflictException('CANCELLATION_CHARGE_EXCEEDS_BOOKING_AMOUNT');
      if (roundedRefund.gt(bookingAmount)) throw new ConflictException('REFUND_ENTITLEMENT_EXCEEDS_BOOKING_AMOUNT');
      if (!roundedCharge.plus(roundedRefund).eq(bookingAmount)) throw new ConflictException('FINANCIAL_TOTAL_MISMATCH');
      const now = new Date(); const previousFinancialState = cancellation.financialState;
      const state = roundedRefund.eq(0) ? CancellationFinancialState.CANCELLED_NO_REFUND : CancellationFinancialState.REFUND_PENDING;
      const updated = await tx.bookingCancellation.update({ where: { id: cancellation.id }, data: { cancellationCharge: roundedCharge, refundEntitlement: roundedRefund, financialState: state, calculationSnapshot: { ...((cancellation.calculationSnapshot as any) ?? {}), financeResolution: { charge: roundedCharge.toString(), refund: roundedRefund.toString(), reason: dto.reason.trim() } } } });
      await this.addFinancialEvent(tx, { eventKey: `cancellation:${cancellationId}:financial-resolved`, bookingId: cancellation.bookingId, cancellationId, type: FinancialEventType.CANCELLATION_FINANCIAL_RESOLVED, status: FinancialEventStatus.POSTED, currency: cancellation.currency, amount: roundedCharge, components: { originalBookingAmount: bookingAmount.toString(), resolvedCancellationCharge: roundedCharge.toString(), resolvedRefundEntitlement: roundedRefund.toString(), initiator: cancellation.initiator, resolutionReason: dto.reason.trim(), previousFinancialState, newFinancialState: state, economicsSnapshotId: cancellation.booking.economicsSnapshot?.id ?? null }, reason: dto.reason.trim(), actorUserId: user.sub, occurredAt: now });
      if (!roundedRefund.eq(0)) await this.createRefund(tx, updated, roundedRefund, cancellation.currency, user.sub, now);
      await this.audit.write(tx, {
        actor: user, tenantId: cancellation.booking.vendorTenantId, action: 'CANCELLATION_FINANCIAL_RESOLVED',
        entityType: 'BookingCancellation', entityId: cancellation.id, reason: dto.reason,
        beforeState: { financialState: previousFinancialState },
        afterState: {
          financialState: state, currency: cancellation.currency,
          cancellationCharge: roundedCharge.toString(), refundEntitlement: roundedRefund.toString(),
        },
      });
      await this.outbox.enqueue(tx, { tenantId: cancellation.booking.vendorTenantId, eventType: 'CANCELLATION_FINANCIAL_RESOLVED', aggregateType: 'BookingCancellation', aggregateId: cancellation.id, payload: { bookingId: cancellation.bookingId, cancellationCharge: roundedCharge.toString(), refundEntitlement: roundedRefund.toString(), financialState: state } });
      return updated;
    }, { timeout: 30000, maxWait: 30000 });
    return saved;
  }

  async resolveWebsiteRefund(id: string, reference: string, failed: boolean) {
    return this.refundTransition(null, id, failed ? 'FAIL' : 'CONFIRM', reference, 'Vendor website payment refund', failed ? undefined : RefundFunder.VENDOR);
  }

  // The refund row doubles as a durable job. This pass never scans old manual refunds.
  @Cron('*/5 * * * * *')
  async runAutomaticRefunds() {
    if (!simulationAvailable() || process.env.DISABLE_SCHEDULED_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    const due = await this.prisma.refund.findMany({
      where: { autoReason: { not: null }, status: 'PENDING', nextAttemptAt: { lte: new Date() } },
      select: { id: true, version: true }, orderBy: { nextAttemptAt: 'asc' }, take: 25,
    });
    for (const item of due) {
      try {
        await this.refundTransition(null, item.id, 'CONFIRM', 'MOCK_AUTO', 'Automatic full refund', undefined, item.version);
      } catch (error) {
        // The gateway receipt and payment update roll back together in the demo provider.
        Logger.warn('Automatic refund deferred ' + item.id + ' (' + (error instanceof Error ? error.name : 'error') + ')', 'Refunds');
        await this.deferAutomaticRefund(item.id, item.version);
      }
    }
  }

  private async deferAutomaticRefund(id: string, version: number) {
    await this.prisma.$transaction(async tx => {
      const refund = await tx.refund.findUniqueOrThrow({where:{id},include:{booking:true}});
      if (!refund.autoReason || refund.version !== version || refund.status !== 'PENDING') return;
      const now = new Date();
      const next = afterFailure(refund.autoAttempts, refund.autoRetryLimit, now);
      const exhausted = !next.nextAttemptAt;
      const reason = exhausted ? 'Automatic refund failed. Finance must check the original payment before retrying.' : 'Automatic refund retry scheduled.';
      const claimed = await tx.refund.updateMany({where:{id,version,status:'PENDING'},data:{
        ...next, version:{increment:1}, failureReason: reason,
        ...(exhausted ? {status:'FAILED' as const,failedAt:now} : {}),
      }});
      if (!claimed.count) return;
      const action = exhausted ? 'REFUND_FAILED' : 'AUTO_REFUND_RETRY_SCHEDULED';
      const tenantId = refund.booking.vendorTenantId;
      const metadata = {attempt:next.autoAttempts, nextAttemptAt:next.nextAttemptAt?.toISOString() ?? null};
      await this.audit.write(tx,{tenantId,action,entityType:'Refund',entityId:id,reason,metadata});
      await tx.bookingEvent.create({data:{bookingId:refund.bookingId,eventType:action,reason,metadata:{...metadata,refundId:id}}});
      if (!exhausted) return;
      if (refund.autoReason === weatherChoice) await this.weatherProgress(tx, refund.bookingId, 'REFUND_FAILED');
      await tx.bookingCancellation.update({where:{id:refund.cancellationId},data:{financialState:'REFUND_FAILED'}});
      await this.addFinancialEvent(tx,{eventKey:'refund:'+id+':failed:'+(version+1),bookingId:refund.bookingId,
        cancellationId:refund.cancellationId,refundId:id,type:FinancialEventType.REFUND_FAILED,status:FinancialEventStatus.FAILED,
        currency:refund.currency,amount:refund.amount,components:{refundId:id,...metadata},reason,occurredAt:now});
      await this.outbox.enqueue(tx,{tenantId,eventType:'REFUND_FAILED',aggregateType:'Refund',aggregateId:id,
        payload:{bookingId:refund.bookingId,cancellationId:refund.cancellationId,amount:refund.amount.toString(),reason}});
    });
  }

  private async refundTransition(user: AuthUser | null, id: string, action: 'CONFIRM' | 'FAIL' | 'RETRY', value: string, note?: string, funder?: RefundFunder, jobVersion?: number) {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRawUnsafe<any[]>(`SELECT "id" FROM "public"."Refund" WHERE "id" = $1 FOR UPDATE`, id);
      if (!locked[0]) throw new NotFoundException('Refund not found');
      const refund = await tx.refund.findUniqueOrThrow({ where: { id }, include: { cancellation: {include:{vendorSettlementResolution:true}}, booking: true } });
      const automatic = jobVersion !== undefined;
      if (automatic && (!refund.autoReason || refund.version !== jobVersion || refund.status !== 'PENDING' ||
          !refund.nextAttemptAt || refund.nextAttemptAt > new Date())) return refund;
      if (refund.autoReason && !automatic && !(user && action === 'RETRY' && refund.status === 'FAILED'))
        throw new ConflictException('Automatic refunds are processed by the gateway worker.');
      if (!automatic && !user && (refund.booking.channel !== 'VENDOR_WEBSITE' || !refund.websiteAttemptedAt))
        throw new NotFoundException('Website refund not found');
      if (user && refund.booking.channel === 'VENDOR_WEBSITE' && refund.status === RefundStatus.PENDING && refund.websiteAttemptedAt)
        throw new ConflictException('Website payment refund reconciliation is in progress.');
      if (refund.booking.mockPayment && action==='CONFIRM' && refund.status===RefundStatus.CONFIRMED && value==='MOCK_AUTO') return refund;
      if (!refund.booking.mockPayment && value==='MOCK_AUTO') throw new ConflictException('A recorded payment reference is required');
      if (action === 'CONFIRM' && refund.status === RefundStatus.CONFIRMED) {
        if (refund.externalReference !== value) throw new ConflictException('REFUND_ALREADY_CONFIRMED_DIFFERENT_REFERENCE');
        if (!funder || refund.funder === funder) return refund;
        if (refund.funder) throw new ConflictException('Refund funding has already been recorded.');
        const updated = await tx.refund.update({ where: { id }, data: { funder, version: { increment: 1 } } });
        await this.audit.write(tx, {
          actor: user ?? undefined, tenantId: refund.booking.vendorTenantId, action: 'REFUND_FUNDER_RECORDED',
          entityType: 'Refund', entityId: id, reason: note,
          beforeState: { funder: null }, afterState: { funder },
        });
        return updated;
      }
      if (action === 'FAIL' && refund.status === RefundStatus.FAILED) return refund;
      if (action === 'RETRY' && refund.status !== RefundStatus.FAILED) throw new ConflictException('REFUND_RETRY_REQUIRES_FAILED');
      if (action !== 'RETRY' && refund.status !== RefundStatus.PENDING) throw new ConflictException(`REFUND_${refund.status}`);
      if (action !== 'RETRY' && user && refund.booking.channel !== 'VENDOR_WEBSITE' && refund.reviewDecision !== RefundReviewDecision.APPROVED)
        throw new ConflictException('Finance must approve this refund before payment evidence can be recorded.');
      const now = new Date();
      if (action === 'RETRY') {
        const updated = await tx.refund.update({ where: { id }, data: { status: RefundStatus.PENDING, failureReason: null, failedAt: null, ...(refund.autoReason ? {nextAttemptAt:now,autoAttempts:0} : {}), version: { increment: 1 } } });
        if (refund.cancellation.reasonCategory === 'WEATHER') await this.weatherProgress(tx, refund.bookingId, 'REFUND_REQUESTED');
        const restored = await tx.bookingCancellation.updateMany({ where: { id: refund.cancellationId, financialState: CancellationFinancialState.REFUND_FAILED }, data: { financialState: CancellationFinancialState.REFUND_PENDING } });
        if (restored.count !== 1) throw new ConflictException('REFUND_RETRY_STATE_MISMATCH');
        await this.audit.write(tx, { actor: user ?? undefined, tenantId: refund.booking.vendorTenantId, action: 'REFUND_RETRIED', entityType: 'Refund', entityId: id, reason: note });
        await this.outbox.enqueue(tx, { tenantId: refund.booking.vendorTenantId, eventType: 'REFUND_RETRIED', aggregateType: 'Refund', aggregateId: id, payload: { bookingId: refund.bookingId, cancellationId: refund.cancellationId, amount: refund.amount.toString() } });
        return updated;
      }
      const confirmed = action === 'CONFIRM';
      const scripted=automatic && (refund.autoReason===qaPartial || refund.autoReason===qaWeather);
      if (automatic && (!refund.booking.mockPayment || (refund.autoReason!==qaPartial && refund.autoReason!=='CUSTOMER_PARTIAL' && !refund.cancellation.cancellationCharge?.eq(0))
          || !refund.cancellation.refundEntitlement?.eq(refund.amount) || refund.cancellation.financialState !== 'REFUND_PENDING'
          || refund.reviewDecision || refund.externalReference)) throw new ConflictException('Refund eligibility changed');
      if(refund.booking.mockPayment) {
        if((!user && !automatic) || (confirmed && value!=='MOCK_AUTO')) throw new ConflictException('Use the mock gateway to process this refund');
        const order=await tx.paymentOrder.findUnique({where:{bookingId:refund.bookingId}});
        if(!order?.method || order.amount.lt(refund.amount) || refund.currency!=='INR') throw new ConflictException('Refund exceeds captured payment');
        let verified = false;
        if (automatic && refund.autoReason === weatherChoice) {
          const snapshot = refund.cancellation.calculationSnapshot as Record<string, unknown> | null;
          if (snapshot?.policy === weatherChoice && typeof snapshot.weatherOfferId === 'string' &&
              refund.cancellation.reasonCategory === 'WEATHER' && refund.cancellation.initiator === 'VENDOR') {
            verified = !!await tx.bookingWeatherReschedule.findFirst({where:{
              id:snapshot.weatherOfferId, bookingId:refund.bookingId, sourceCategory:'WEATHER', refundAllowed:true,
              status:'REFUND_REQUESTED', resolvedById:{not:null}, replacementSessionId:null,
            }});
          }
        }
        if (automatic && refund.autoReason && Object.hasOwn(policySettings,refund.autoReason)) {
          const row=await tx.refund.findUniqueOrThrow({where:{id},include:policyRefundInclude});
          const proof=this.verifyPolicy(row), resolution=row.cancellation.vendorSettlementResolution;
          if (!proof || proof.reason!==refund.autoReason || !resolution?.finalVendorPayable.eq(proof.finalVendor) ||
              !resolution.originalVendorPayable.eq(row.booking.economicsSnapshot!.vendorPayable) ||
              !resolution.vendorAdjustmentAmount.eq(proof.finalVendor.sub(resolution.originalVendorPayable)) ||
              row.booking.paymentOrder?.version!==order.version)
            throw new ConflictException('Payment, cancellation policy or settlement changed');
          note=proof.reason==='CUSTOMER_PARTIAL'?'Automatic partial customer refund':
            proof.reason==='CUSTOMER_FULL'?'Automatic full customer refund':'Automatic full weather refund';
        } else if (scripted) {
          const row=await tx.refund.findUniqueOrThrow({where:{id},include:historicalInclude});
          const proof=scriptedRefund(row);
          const receipt=row.booking.paymentOrder?.events;
          const settlement=row.cancellation.vendorSettlementResolution;
          if (!proof || proof.autoReason!==row.autoReason || row.booking.status!=='CANCELLED' ||
              row.booking.channel!=='VOYA_AGENT' || row.booking.recordType!=='CANONICAL' || row.currency!=='INR' ||
              row.booking.currency!=='INR' || row.booking.redemption || row.booking.refunds.length!==1 ||
              row.booking.vouchers.some(v=>v.status!=='VOID') || !settlement?.finalVendorPayable.eq(proof.finalVendor) ||
              !capturedInFull(row.booking,order) || order.vendorTenantId!==row.booking.vendorTenantId ||
              order.outletId!==row.booking.outletId || order.source!==proof.autoReason+':'+id ||
              order.method!=='HISTORICAL_SIMULATION' || receipt?.length!==1 || receipt[0].action!=='CAPTURE' ||
              receipt[0].state!=='CAPTURED' || receipt[0].method!==order.method ||
              receipt[0].version!==order.version || !receipt[0].amount?.eq(order.amount) ||
              receipt[0].receipt?.outcome!=='CAPTURED' || receipt[0].receipt.eventId!==receipt[0].reference)
            throw new ConflictException('Historical payment or cancellation evidence changed');
          note=proof.autoReason===qaPartial?'Automatic partial refund':'Automatic full weather refund';
        } else if (automatic && !validAutomaticRefund(refund, refund.booking, order, verified)) throw new ConflictException('Payment linkage changed');
        const result=await postGatewayResult(tx,order,confirmed?'REFUND':'FAIL_REFUND',user?.sub ?? 'SYSTEM_AUTO_REFUND',order.method,undefined,refund.amount);
        if(confirmed){value=result.reference;funder=RefundFunder.VOYA}
      }
      const updated = await tx.refund.update({ where: { id }, data: confirmed ? { status: RefundStatus.CONFIRMED, externalReference: value, confirmedAt: now, confirmedById: user?.sub, funder, ...(automatic ? {nextAttemptAt:null, failureReason:null, autoAttempts:{increment:1}} : {}), version: { increment: 1 } } : { status: RefundStatus.FAILED, failureReason: value, failedAt: now, version: { increment: 1 } } });
      await tx.bookingCancellation.update({ where: { id: refund.cancellationId }, data: { financialState: confirmed ? CancellationFinancialState.REFUNDED : CancellationFinancialState.REFUND_FAILED } });
      if (refund.cancellation.reasonCategory === 'WEATHER' && refund.booking.channel === 'VOYA_AGENT')
        await this.weatherProgress(tx, refund.bookingId, confirmed ? 'REFUNDED' : 'REFUND_FAILED');
      if (confirmed && automatic && refund.booking.mockPayment && funder===RefundFunder.VOYA &&
          refund.cancellation.vendorSettlementResolution?.reference?.includes('_RECOVERY:')) {
        await openRecovery(tx,this.audit,id,refund.cancellationId);
      }
      const eventType = confirmed ? FinancialEventType.REFUND_CONFIRMED : FinancialEventType.REFUND_FAILED;
      await this.addFinancialEvent(tx, { eventKey: `refund:${id}:${confirmed ? 'confirmed' : 'failed'}:${refund.version + 1}`, bookingId: refund.bookingId, cancellationId: refund.cancellationId, refundId: id, type: eventType, status: confirmed ? FinancialEventStatus.POSTED : FinancialEventStatus.FAILED, currency: refund.currency, amount: refund.amount, components: { refundId: id, status: confirmed ? 'CONFIRMED' : 'FAILED', ...(funder ? { funder } : {}) }, reason: confirmed ? note : value, reference: confirmed ? value : undefined, actorUserId: user?.sub, occurredAt: now });
      await tx.bookingEvent.create({ data: { bookingId: refund.bookingId, eventType: confirmed ? 'REFUND_CONFIRMED' : 'REFUND_FAILED', fromStatus: refund.booking.status, toStatus: refund.booking.status, actorUserId: user?.sub, actorRole: user?.role, reason: confirmed ? note : value, metadata: { refundId: id } } });
      await this.audit.write(tx, { actor: user ?? undefined, tenantId: refund.booking.vendorTenantId, action: confirmed ? 'REFUND_CONFIRMED' : 'REFUND_FAILED', entityType: 'Refund', entityId: id, reason: confirmed ? note : value, ...(funder ? { afterState: { funder } } : {}) });
      await this.outbox.enqueue(tx, { tenantId: refund.booking.vendorTenantId, eventType: confirmed ? 'REFUND_CONFIRMED' : 'REFUND_FAILED', aggregateType: 'Refund', aggregateId: id, payload: { bookingId: refund.bookingId, cancellationId: refund.cancellationId, amount: refund.amount.toString(), reference: confirmed ? value : null, reason: confirmed ? note ?? null : value } });
      return updated;
    }, { timeout: 30000, maxWait: 30000 });
  }

  private async createRefund(tx: ReservationTx, cancellation: any, amount: Prisma.Decimal, currency: string, userId: string | undefined, now: Date) { if (amount.lte(0)) throw new ConflictException('REFUND_AMOUNT_MUST_BE_POSITIVE'); const refund = await tx.refund.create({ data: { bookingId: cancellation.bookingId, cancellationId: cancellation.id, amount, currency, status: RefundStatus.PENDING, createdById: userId, requestedAt: now } }); const prefix = `RF-${String(now.getUTCFullYear()).slice(-2)}${String(now.getUTCMonth() + 1).padStart(2, '0')}`; await ensurePublicIdentifier(tx, PublicEntity.REFUND, refund.id, await allocatePublicCode(tx, PublicEntity.REFUND, prefix, 4)); await this.addFinancialEvent(tx, { eventKey: `refund:${refund.id}:created`, bookingId: cancellation.bookingId, cancellationId: cancellation.id, refundId: refund.id, type: FinancialEventType.REFUND_CREATED, status: FinancialEventStatus.PENDING, currency, amount, components: { refundId: refund.id, financialState: CancellationFinancialState.REFUND_PENDING }, occurredAt: now }); const booking = await tx.booking.findUniqueOrThrow({ where: { id: cancellation.bookingId }, select: { vendorTenantId: true } }); await this.outbox.enqueue(tx, { tenantId: booking.vendorTenantId, eventType: 'REFUND_CREATED', aggregateType: 'Refund', aggregateId: refund.id, payload: { bookingId: cancellation.bookingId, cancellationId: cancellation.id, amount: amount.toString() } }); return { ...refund, publicCode: await publicIdentifier(tx, PublicEntity.REFUND, refund.id) }; }
  private async addFinancialEvent(tx: ReservationTx, data: any) {
    let booking: any = null;
    if (data.bookingId && (tx as any).booking?.findUnique) booking = await (tx as any).booking.findUnique({ where: { id: data.bookingId }, select: { vendorTenantId: true, outletId: true, agentTenantId: true } });
    const create = { ...data, vendorTenantId: data.vendorTenantId ?? booking?.vendorTenantId, outletId: data.outletId ?? booking?.outletId ?? null, agentTenantId: data.agentTenantId ?? booking?.agentTenantId, vendorAmount: data.vendorAmount ?? null };
    if (!create.vendorTenantId && !(tx as any).booking) create.vendorTenantId = 'legacy-test-vendor';
    if (!create.vendorTenantId) throw new ConflictException('FINANCIAL_EVENT_VENDOR_TENANT_MISSING');
    return tx.financialEvent.upsert({ where: { eventKey: data.eventKey }, update: {}, create });
  }
  private async addBookingEvent(tx: ReservationTx, booking: any, eventType: string, fromStatus: BookingStatus, toStatus: BookingStatus, actor: AuthUser | null, reason: string) { return tx.bookingEvent.create({ data: { bookingId: booking.id, eventType, fromStatus, toStatus, actorUserId: actor?.sub, actorRole: actor?.role, reason } }); }
  private async lockBooking(tx: ReservationTx, id: string) { if ((tx as any).$executeRawUnsafe) await (tx as any).$executeRawUnsafe('SET LOCAL search_path TO public'); const rows = await tx.$queryRawUnsafe<any[]>(`SELECT * FROM "public"."Booking" WHERE "id" = $1 FOR UPDATE`, id); if (!rows[0]) throw new NotFoundException('Booking not found'); return tx.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude }); }
  private calculate(booking: any, now: Date): any {
    const snapshot = booking.operationalSnapshot; const economics = booking.economicsSnapshot; if (!snapshot || !economics) return { eligible: false, reasonCodes: ['BOOKING_SNAPSHOT_MISSING'] };
    const session = snapshot.sessionSnapshot as any; const timezone = snapshot.serviceTimezone ?? session.timezone ?? booking.serviceTimezone ?? 'UTC'; const serviceDateLocal = dateOnly(session.serviceDate ?? booking.serviceDate, timezone); const cancellationDateLocal = localDate(now, timezone); const daysBeforeService = dateDifference(serviceDateLocal, cancellationDateLocal); const startsAt = session.startsAt ? new Date(session.startsAt) : null;
    const policy = this.thresholdPolicy(snapshot);
    const serviceStart = policy ? this.refundServiceStart(snapshot) : startsAt;
    const unassigned = Boolean(booking.openValidFrom && !booking.sessionId);
    if (unassigned && cancellationDateLocal > dateOnly(booking.openValidTo, 'UTC')) return { eligible: false, reasonCodes: ['OPEN_TICKET_EXPIRED'], serviceTimezone: timezone, serviceDateLocal, cancellationDateLocal, daysBeforeService };
    if (policy && !serviceStart && !unassigned) return { eligible: false, reasonCodes: ['CANCELLATION_START_TIME_MISSING'], serviceTimezone: timezone, serviceDateLocal, cancellationDateLocal, daysBeforeService };
    if (serviceStart && now >= serviceStart) return { eligible: false, reasonCodes: ['SERVICE_ALREADY_STARTED'], serviceTimezone: timezone, serviceDateLocal, cancellationDateLocal, daysBeforeService };
    const rules = Array.isArray(snapshot.cancellationPolicySnapshot) ? snapshot.cancellationPolicySnapshot : []; const hoursBeforeStart = serviceStart ? (serviceStart.valueOf() - now.valueOf()) / 3600000 : null;
    const refundPct = policy ? (unassigned ? policy.finalRefundPct : hoursBeforeStart != null ? refundAt(policy, hoursBeforeStart) : null) : null;
    const matches = refundPct != null
      ? [{ chargeType: 'PERCENTAGE', chargeValue: 100 - refundPct, refundPct }]
      : rules.filter((rule: any) => daysBeforeService >= Number(rule.minDaysBefore) && (rule.maxDaysBefore == null || daysBeforeService <= Number(rule.maxDaysBefore))); if (!matches.length) return { eligible: false, reasonCodes: ['CANCELLATION_POLICY_NO_MATCH'], serviceTimezone: timezone, serviceDateLocal, cancellationDateLocal, daysBeforeService }; if (matches.length > 1) return { eligible: false, reasonCodes: ['CANCELLATION_POLICY_AMBIGUOUS'], serviceTimezone: timezone, serviceDateLocal, cancellationDateLocal, daysBeforeService };
    const rule = matches[0]; const bookingAmount = this.money(economics.finalAmount); const rawCharge = rule.chargeType === 'PERCENTAGE' ? bookingAmount.mul(this.money(rule.chargeValue)).div(100) : this.money(rule.chargeValue); const cancellationCharge = this.round(rawCharge.gt(bookingAmount) ? bookingAmount : rawCharge); const refundEntitlement = this.round(bookingAmount.minus(cancellationCharge)); const financialState = refundEntitlement.eq(0) ? CancellationFinancialState.CANCELLED_NO_REFUND : CancellationFinancialState.REFUND_PENDING; const base = { eligible: true, reasonCodes: [], serviceTimezone: timezone, serviceDateLocal, cancellationDateLocal, daysBeforeService, policyFingerprint: snapshot.cancellationPolicyFingerprint, matchedPolicyRule: rule, bookingAmount, currency: economics.currency, cancellationCharge, refundEntitlement, financialState }; return { ...base, cancellationFingerprint: this.hash({ bookingId: booking.id, status: booking.status, version: booking.version, policyFingerprint: base.policyFingerprint, matchedPolicyRule: rule, daysBeforeService, bookingAmount: bookingAmount.toString(), cancellationCharge: cancellationCharge.toString(), refundEntitlement: refundEntitlement.toString(), serviceTimezone: timezone }) };
  }
  private refundServiceStart(snapshot: any) {
    const session = snapshot?.sessionSnapshot;
    if (session?.startsAt) return new Date(session.startsAt);
    const timezone = snapshot?.serviceTimezone ?? session?.timezone ?? 'UTC';
    const time = snapshot?.ratePlanSnapshot?.dateLevelCutoffTime;
    return session?.serviceDate && time ? zonedTimeToUtc(new Date(dateOnly(session.serviceDate, timezone) + 'T00:00:00Z'), time, timezone) : null;
  }

  private thresholdPolicy(snapshot: any): ActivityRefundPolicy | undefined {
    const policy = snapshot?.cancellationPolicySnapshot?.[0];
    return policy?.kind === 'THRESHOLD_REFUND' ? policy : undefined;
  }

  private operationalProvenance(booking: any, now: Date) { const snapshot = booking.operationalSnapshot as any; const session = snapshot?.sessionSnapshot as any; const serviceTimezone = snapshot?.serviceTimezone ?? session?.timezone ?? booking.serviceTimezone ?? 'UTC'; const serviceDateLocal = dateOnly(session?.serviceDate ?? booking.serviceDate, serviceTimezone); const cancellationDateLocal = localDate(now, serviceTimezone); return { serviceTimezone, serviceDateLocal, cancellationDateLocal, daysBeforeService: dateDifference(serviceDateLocal, cancellationDateLocal) }; }
  private pendingCalculation(booking: any, now: Date) { const provenance = this.operationalProvenance(booking, now); const base = { eligible: true, reasonCodes: [], ...provenance, policyFingerprint: null, matchedPolicyRule: null, bookingAmount: this.money(booking.amount), currency: booking.currency, cancellationCharge: this.money(0), refundEntitlement: this.money(0), financialState: CancellationFinancialState.CANCELLED_PENDING_FINANCIAL }; return { ...base, cancellationFingerprint: this.hash({ bookingId: booking.id, status: booking.status, version: booking.version, pendingWithdrawal: true, serviceTimezone: provenance.serviceTimezone }) }; }
  private adminCancellationInventoryBlocker(booking: {
    status: BookingStatus; openValidFrom: Date | null; sessionId: string | null;
    inventoryAllocations: { status: string }[]; inventoryHolds: { status: string }[];
  }) {
    const unassignedOpenTicket = booking.openValidFrom && !booking.sessionId;
    if (booking.status === BookingStatus.CONFIRMED) {
      const count = booking.inventoryAllocations.filter(allocation => allocation.status === 'CONFIRMED').length;
      if (count > 1) return 'CANCELLATION_ALLOCATION_AMBIGUOUS';
      if (!count && !unassignedOpenTicket) return 'CANCELLATION_ALLOCATION_MISSING';
    } else if (!unassignedOpenTicket) {
      const count = booking.inventoryHolds.filter(hold => hold.status === 'ACTIVE').length;
      if (count > 1) return 'CANCELLATION_HOLD_AMBIGUOUS';
      if (!count) return 'CANCELLATION_HOLD_MISSING';
    }
    return null;
  }

  private previewProjection(booking: any, initiator: CancellationInitiator) { if (booking.recordType !== BookingRecordType.CANONICAL) return { eligible: false, bookingCode: booking.bookingCode, reasonCodes: ['LEGACY_CANCELLATION_COMPATIBILITY_ONLY'] }; if (booking.cancellation) return this.roleProjection(booking, booking.cancellation, initiator); if (![BookingStatus.CONFIRMED, BookingStatus.PENDING_VENDOR_CONFIRMATION, BookingStatus.PENDING_MANUAL_REVIEW].includes(booking.status as any)) return { eligible: false, bookingCode: booking.bookingCode, reasonCodes: ['BOOKING_NOT_CANCELLABLE'], status: booking.status }; if (initiator !== CancellationInitiator.AGENT) {
      if (initiator === CancellationInitiator.ADMIN) {
        const blocker = this.adminCancellationInventoryBlocker(booking);
        if (blocker) return { eligible: false, bookingCode: booking.bookingCode, reasonCodes: [blocker], status: booking.status };
        const websitePayment = booking.channel === 'VENDOR_WEBSITE';
        const amount = this.money(booking.amount);
        const financialState = !websitePayment ? CancellationFinancialState.CANCELLED_PENDING_FINANCIAL
          : amount.gt(0) ? CancellationFinancialState.REFUND_PENDING : CancellationFinancialState.CANCELLED_NO_REFUND;
        return {
          eligible: true, bookingCode: booking.bookingCode, status: booking.status, initiator, financialState,
          bookingAmount: amount.toString(), currency: booking.currency, bookingVersion: booking.version,
          ...(websitePayment && { websitePayment, cancellationCharge: '0', refundEntitlement: amount.toString() }),
        };
      }
      const policy = initiator === CancellationInitiator.VENDOR && booking.status === BookingStatus.CONFIRMED ? this.thresholdPolicy(booking.operationalSnapshot) : undefined;
      const serviceStart = policy ? this.refundServiceStart(booking.operationalSnapshot) : null;
      return {
        eligible: true, bookingCode: booking.bookingCode, status: booking.status, initiator,
        financialState: booking.channel === 'VENDOR_WEBSITE' ? CancellationFinancialState.REFUND_PENDING : CancellationFinancialState.CANCELLED_PENDING_FINANCIAL,
        ...(booking.channel === 'VENDOR_WEBSITE' && { refundEntitlement: booking.amount?.toString(), websitePayment: true }),
        weatherPolicy: policy?.weather,
        bookingVersion: booking.version,
        noShowRefundPct: serviceStart && serviceStart <= new Date() ? policy?.finalRefundPct : undefined,
        refundBaseAmount: policy ? booking.amount?.toString() : undefined,
        currency: booking.currency,
      };
    } const calculation = booking.status === BookingStatus.CONFIRMED ? this.calculate(booking, new Date()) : this.pendingCalculation(booking, new Date()); return { ...this.agentCalculationProjection(booking, calculation), status: booking.status, initiator };
  }
  private agentCalculationProjection(booking: any, calculation: any) { return { eligible: calculation.eligible, bookingCode: booking.bookingCode, serviceDate: booking.serviceDate, serviceTimezone: calculation.serviceTimezone, daysBeforeService: calculation.daysBeforeService, matchedPolicy: calculation.matchedPolicyRule ?? null, bookingAmount: calculation.bookingAmount?.toString() ?? null, cancellationCharge: calculation.cancellationCharge?.toString() ?? null, refundEntitlement: calculation.refundEntitlement?.toString() ?? null, currency: calculation.currency ?? booking.currency, financialState: calculation.financialState ?? null, cancellationFingerprint: calculation.cancellationFingerprint ?? null, reasonCodes: calculation.reasonCodes ?? [] }; }
  private agentProjection(booking: any, cancellation: any) { return { id: booking.id, bookingCode: booking.bookingCode, status: booking.status, serviceDate: booking.serviceDate, serviceTimezone: cancellation.serviceTimezone, financialState: cancellation.financialState, cancellation: { id: cancellation.id, initiator: cancellation.initiator, reasonCategory: cancellation.reasonCategory, reason: cancellation.reason, cancellationCharge: cancellation.cancellationCharge.toString(), refundEntitlement: cancellation.refundEntitlement.toString(), currency: cancellation.currency, cancelledAt: cancellation.cancelledAt, daysBeforeService: cancellation.daysBeforeService }, refund: cancellation.refund ? { id: cancellation.refund.id, amount: cancellation.refund.amount.toString(), currency: cancellation.refund.currency, status: cancellation.refund.status, ...(cancellation.refund.autoReason ? {autoReason:cancellation.refund.autoReason} : {}), externalReference: cancellation.refund.externalReference } : null }; }
  private roleProjection(booking: any, cancellation: any, _requestedInitiator: CancellationInitiator) { return { ...this.agentProjection(booking, cancellation), initiator: cancellation.initiator, financialReviewPending: cancellation.financialState === CancellationFinancialState.CANCELLED_PENDING_FINANCIAL }; }
  private requireAgent(user: AuthUser) { if (user.role !== UserRole.TRAVEL_AGENT || !user.tenantId) throw new ForbiddenException('Travel Agent access required'); return user.tenantId; }
  private requireVendor(user: AuthUser) { if (user.role !== UserRole.VENDOR || !user.tenantId) throw new ForbiddenException('Vendor access required'); return user.tenantId; }
  private requestFingerprint(bookingId: string, key: string, category: CancellationReasonCategory, reason: string) { return this.hash({ bookingId, key, category, reason: reason.trim() }); }
  private hash(value: unknown) { return fingerprint(value); }
  private money(value: unknown) { return new Prisma.Decimal(String(value ?? 0)); }
  private financialMoney(value: unknown, field: string) { if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) throw new ConflictException(`${field} must be a non-negative decimal with at most 2 fractional digits`); return this.money(value); }
  private requirePendingHold(holds: any[]) { if (holds.length === 0) throw new ConflictException('CANCELLATION_HOLD_MISSING'); if (holds.length > 1) throw new ConflictException('CANCELLATION_HOLD_AMBIGUOUS'); return holds[0]; }
  private round(value: Prisma.Decimal) { return value.toDecimalPlaces(2); }
}

function localDate(value: Date, timezone: string) { const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value); const map = Object.fromEntries(parts.map((part) => [part.type, part.value])); return `${map.year}-${map.month}-${map.day}`; }
function dateOnly(value: unknown, timezone: string) { if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10); return localDate(new Date(value as any), timezone); }
function dateDifference(later: string, earlier: string) { const parse = (value: string) => { const [y, m, d] = value.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((parse(later) - parse(earlier)) / 86400000); }
