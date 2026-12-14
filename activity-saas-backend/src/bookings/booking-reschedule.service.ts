import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { BookingMode, BookingRescheduleStatus, BookingStatus, Prisma, UserRole, type BookingRescheduleRequest } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { CommercialService } from '../commercial/commercial.service';
import { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { requireTenant } from '../common/tenant';
import { EligibilityService } from '../eligibility/eligibility.service';
import { normalizeTravellers } from '../eligibility/traveller-normalization';
import { FulfilmentLifecycleService } from '../fulfilment/fulfilment-lifecycle.service';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { zonedTimeToUtc } from '../schedules/schedule-utils';
import { fingerprint } from './booking-fingerprint';
import { amendmentIssue, type AmendmentTerms } from '../common/amendment-terms';
import { bookingSessionSnapshot } from './booking-snapshot.service';
import { CancellationPolicyService } from './cancellation-policy.service';

export const bookingRescheduleSummary = {
  id: true, status: true, originalSession: true, requestedSession: true,
  reason: true, decisionNote: true, decidedAt: true, createdAt: true,
} satisfies Prisma.BookingRescheduleRequestSelect;

const include = {
  _count: { select: { rescheduleRequests: { where: { status: 'APPROVED' } } } },
  operationalSnapshot: true, economicsSnapshot: true, travellers: true,
  cancellation: { select: { id: true } }, redemption: { select: { id: true } },
  fulfilment: { select: { id: true } },
  session: { include: { scheduleTemplate: true } },
} satisfies Prisma.BookingInclude;
const targetInclude = { scheduleTemplate: true, slotTemplate: true } satisfies Prisma.ServiceSessionInclude;
type Booking = Prisma.BookingGetPayload<{ include: typeof include }>;
type Session = Prisma.ServiceSessionGetPayload<{ include: typeof targetInclude }>;
type Decision = 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
type RescheduleInput = { sessionId: string; requestKey: string; reason: string };
type AmendmentInput = RescheduleInput & { bookingVersion: number; departureFingerprint: string; vendorConfirmed: boolean; settledLateFee?: number };

const amounts = [
  'supplierGrossBasis', 'supplierCommission', 'vendorPayable', 'voyaRevenue',
  'agentFacingAmount', 'agentCommission', 'taxAmount', 'promotionAmount', 'focAmount', 'finalAmount',
] as const;

@Injectable()
export class BookingRescheduleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eligibility: EligibilityService,
    private readonly commercial: CommercialService,
    private readonly policy: CancellationPolicyService,
    private readonly inventory: InventoryReservationService,
    private readonly fulfilment: FulfilmentLifecycleService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async options(user: AuthUser, bookingId: string, date: string) {
    const serviceDate = this.departureDate(date);
    const booking = await this.load(this.prisma, bookingId, requireTenant(user));
    return this.availableDepartures(booking, serviceDate);
  }

  async adminOptions(user: AuthUser, bookingId: string, date: string) {
    this.assertStaffCanAmend(user);
    const serviceDate = this.departureDate(date);
    const booking = await this.load(this.prisma, bookingId);
    await this.assertNoPending(this.prisma, booking.id);
    const choices = await this.availableDepartures(booking, serviceDate, true);
    const lateFee = this.assertAmendable(booking, new Date(), true);
    return {
      bookingVersion: booking.version, ...(lateFee ? { lateFee } : {}),
      vendorConfirmationRequired: booking.bookingMode !== BookingMode.INSTANT,
      departures: choices.map(choice => ({ ...choice, departureFingerprint: fingerprint(choice) })),
    };
  }

  private departureDate(date: string) {
    const serviceDate = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(+serviceDate) || serviceDate.toISOString().slice(0, 10) !== date)
      throw new BadRequestException('Enter a valid service date.');
    return serviceDate;
  }

  private async availableDepartures(booking: Booking, serviceDate: Date, staff = false) {
    const now = new Date();
    this.assertAmendable(booking, now, staff);
    const sessions = await this.prisma.serviceSession.findMany({
      where: { ...this.sessionFilter(booking), serviceDate }, include: targetInclude,
      orderBy: [{ localStartTime: 'asc' }, { id: 'asc' }], take: 60,
    });
    const choices = [];
    for (const session of sessions) {
      if (await this.sameTerms(this.prisma, booking, session, now)) choices.push(bookingSessionSnapshot(session));
    }
    return choices;
  }

  async request(user: AuthUser, bookingId: string, input: RescheduleInput) {
    const tenantId = requireTenant(user);
    const reason = this.requireReason(input.reason);
    return this.prisma.$transaction(async tx => {
      await this.lockBooking(tx, bookingId);
      const booking = await this.load(tx, bookingId, tenantId);
      const replay = await tx.bookingRescheduleRequest.findUnique({
        where: { bookingId_requestKey: { bookingId, requestKey: input.requestKey } },
        select: { ...bookingRescheduleSummary, requestedSessionId: true },
      });
      if (replay) {
        if (replay.requestedSessionId !== input.sessionId || replay.reason !== reason)
          throw new ConflictException('This request was already used for a different change.');
        return replay;
      }
      await this.assertNoPending(tx, bookingId);
      const now = new Date();
      this.assertAmendable(booking, now);
      const target = await this.target(tx, booking, input.sessionId, now);
      const request = await tx.bookingRescheduleRequest.create({
        data: {
          bookingId, requestKey: input.requestKey, originalVersion: booking.version,
          originalSession: JSON.parse(JSON.stringify(bookingSessionSnapshot(booking.session!))),
          requestedSessionId: target.id, requestedSession: JSON.parse(JSON.stringify(bookingSessionSnapshot(target))),
          reason, requestedById: user.sub,
        }, select: bookingRescheduleSummary,
      });
      await this.record(tx, booking, user, 'BOOKING_RESCHEDULE_REQUESTED', reason, { requestId: request.id, sessionId: target.id });
      return request;
    }, { timeout: 30_000 });
  }

  async amend(user: AuthUser, bookingId: string, input: AmendmentInput) {
    this.assertStaffCanAmend(user);
    const reason = this.requireReason(input.reason);
    return this.prisma.$transaction(async tx => {
      await this.lockBooking(tx, bookingId);
      const booking = await this.load(tx, bookingId);
      const replay = await tx.bookingRescheduleRequest.findUnique({
        where: { bookingId_requestKey: { bookingId, requestKey: input.requestKey } },
      });
      if (replay) {
        if (replay.requestedById !== user.sub || replay.decidedById !== user.sub || replay.status !== 'APPROVED'
          || replay.originalVersion !== input.bookingVersion || replay.requestedSessionId !== input.sessionId
          || replay.reason !== reason || fingerprint(replay.requestedSession) !== input.departureFingerprint)
          throw new ConflictException('This request was already used for a different change.');
        return this.summary(tx, replay.id);
      }
      if (booking.version !== input.bookingVersion) throw new ConflictException('The booking changed. Search for departures again.');
      await this.assertNoPending(tx, bookingId);
      const now = new Date();
      const fee = this.assertAmendable(booking, now, true);
      if (fee !== (input.settledLateFee ?? 0)) throw new ConflictException('Review the current late fee and confirm settlement before amending.');
      this.assertVendorConfirmation(booking, input.vendorConfirmed);
      const target = await this.target(tx, booking, input.sessionId, now);
      const departure = bookingSessionSnapshot(target);
      if (fingerprint(departure) !== input.departureFingerprint)
        throw new ConflictException('The departure time changed. Search for departures again.');
      const request = await tx.bookingRescheduleRequest.create({
        data: {
          bookingId, requestKey: input.requestKey, originalVersion: booking.version,
          originalSession: JSON.parse(JSON.stringify(bookingSessionSnapshot(booking.session!))),
          requestedSessionId: target.id, requestedSession: JSON.parse(JSON.stringify(departure)),
          reason, requestedById: user.sub, status: 'APPROVED', decidedById: user.sub, decidedAt: now,
        },
      });
      await this.moveDeparture(tx, booking, request, user, reason, fee);
      await this.recordDecision(tx, booking, request, user, 'APPROVED', reason, input.vendorConfirmed, true, fee);
      return this.summary(tx, request.id);
    }, { timeout: 30_000 });
  }

  async decide(user: AuthUser, bookingId: string, requestId: string, decision: Decision, note: string, vendorConfirmed = false) {
    const tenantId = decision === 'WITHDRAWN' ? requireTenant(user) : undefined;
    const reason = this.requireReason(note);
    return this.prisma.$transaction(async tx => {
      await this.lockBooking(tx, bookingId);
      const booking = await this.load(tx, bookingId, tenantId);
      const request = await tx.bookingRescheduleRequest.findFirst({ where: { id: requestId, bookingId } });
      if (!request) throw new NotFoundException('Reschedule request not found.');
      if (request.status === decision) return this.summary(tx, request.id);
      if (request.status !== BookingRescheduleStatus.PENDING)
        throw new ConflictException('This reschedule request has already been closed.');
      if (decision === 'APPROVED') {
        if (booking.version !== request.originalVersion) throw new ConflictException('The booking changed after the request was submitted.');
        this.assertAmendable(booking, new Date());
        this.assertVendorConfirmation(booking, vendorConfirmed);
        await this.moveDeparture(tx, booking, request, user, reason);
      }
      const updated = await tx.bookingRescheduleRequest.update({ where: { id: request.id }, data: {
        status: decision, decidedById: user.sub, decisionNote: reason, decidedAt: new Date(),
      }, select: bookingRescheduleSummary });
      await this.recordDecision(tx, booking, request, user, decision, reason, vendorConfirmed);
      return updated;
    }, { timeout: 30_000 });
  }

  private async moveDeparture(tx: Prisma.TransactionClient, booking: Booking,
    request: Pick<BookingRescheduleRequest, 'id' | 'requestedSessionId' | 'requestedSession'>, actor: AuthUser, reason: string, settledLateFee = 0) {
    const bookingId = booking.id;
    const sessionIds = [booking.sessionId!, request.requestedSessionId].sort();
    await tx.$queryRaw`SELECT "id" FROM "ServiceSession" WHERE "id" IN (${Prisma.join(sessionIds)}) ORDER BY "id" FOR UPDATE`;
    for (const id of sessionIds) await this.inventory.lockStateForBooking(tx, id);
    const now = new Date();
    if (this.assertAmendable(booking, now, settledLateFee > 0) !== settledLateFee)
      throw new ConflictException('The amendment fee changed. Refresh and retry.');
    const target = await this.target(tx, booking, request.requestedSessionId, now);
    const snapshot = bookingSessionSnapshot(target);
    if (fingerprint(snapshot) !== fingerprint(request.requestedSession))
      throw new ConflictException('The requested time changed. Review the departure again.');

    const allocations = await tx.inventoryAllocation.findMany({
      where: { bookingId, status: 'CONFIRMED' }, select: { id: true, quantity: true, inventoryState: { select: { sessionId: true } } },
    });
    if (allocations.length !== 1 || allocations[0].inventoryState.sessionId !== booking.sessionId
      || allocations[0].quantity !== booking.capacityConsumption)
      throw new ConflictException('The original inventory allocation is no longer valid.');
    await this.inventory.confirmDirectInTransaction(tx, {
      sessionId: target.id, quantity: allocations[0].quantity, bookingId,
      referenceKey: 'reschedule:' + request.id, reason, actor,
    });
    await this.inventory.releaseAllocationInTransaction(tx, allocations[0].id, reason, actor);
    await this.fulfilment.voidForTerminalOutcomeInTransaction(tx, bookingId, actor, reason, 'BOOKING_RESCHEDULED');
    const updated = await tx.booking.update({ where: { id: bookingId }, data: {
      sessionId: target.id, serviceDate: target.serviceDate, serviceTimezone: target.scheduleTemplate.timezone, version: { increment: 1 },
    } });
    await tx.bookingSnapshot.update({ where: { bookingId }, data: {
      sessionId: target.id, scheduleTemplateId: target.scheduleTemplateId, sessionSnapshot: JSON.parse(JSON.stringify(snapshot)),
    } });
    await this.fulfilment.prepareReplacementInTransaction(tx, updated, actor);
  }

  private assertStaffCanAmend(user: AuthUser) {
    if ((user.role !== UserRole.ADMIN && user.role !== UserRole.SUPER_ADMIN) || !hasPermission(user, 'booking.manual.decide'))
      throw new ForbiddenException('You do not have access to amend bookings.');
  }

  private assertVendorConfirmation(booking: Booking, vendorConfirmed: boolean) {
    if (booking.bookingMode !== BookingMode.INSTANT && !vendorConfirmed)
      throw new BadRequestException('Confirm that the vendor accepted the requested time.');
  }

  private async assertNoPending(tx: Prisma.TransactionClient, bookingId: string) {
    if (await tx.bookingRescheduleRequest.findFirst({ where: { bookingId, status: 'PENDING' }, select: { id: true } }))
      throw new ConflictException('There is already a pending reschedule request.');
  }

  private async recordDecision(tx: Prisma.TransactionClient, booking: Booking, request: BookingRescheduleRequest,
    actor: AuthUser, decision: Decision, reason: string, vendorConfirmed: boolean, staffAmendment = false, settledLateFee = 0) {
    await this.record(tx, booking, actor, 'BOOKING_RESCHEDULE_' + decision, reason, {
      requestId: request.id, originalSessionId: booking.sessionId, requestedSessionId: request.requestedSessionId,
      ...(decision === 'APPROVED' ? { vendorConfirmed, serviceDate: (request.requestedSession as { serviceDate: string }).serviceDate } : {}),
      ...(staffAmendment && { staffAmendment: true }), ...(settledLateFee ? { settledLateFee, currency: booking.currency } : {}),
    });
    if (decision !== 'WITHDRAWN') await this.outbox.enqueue(tx, {
      tenantId: booking.agentTenantId, eventType: 'BOOKING_RESCHEDULE_AGENT_EMAIL_REQUESTED',
      aggregateType: 'BookingRescheduleRequest', aggregateId: request.id, payload: staffAmendment ? { notifyBookingAgent: true } : {},
    });
  }

  private async lockBooking(tx: Prisma.TransactionClient, bookingId: string) {
    await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${bookingId} FOR UPDATE`;
  }

  private async load(db: Prisma.TransactionClient, id: string, agentTenantId?: string) {
    const booking = await db.booking.findFirst({ where: { id, channel: 'VOYA_AGENT', recordType: 'CANONICAL', agentTenantId }, include });
    if (!booking) throw new NotFoundException('Booking not found.');
    return booking;
  }

  private assertAmendable(booking: Booking, now: Date, staff = false) {
    const snapshot = booking.operationalSnapshot;
    if (booking.status !== BookingStatus.CONFIRMED || !booking.session || !booking.ratePlanId || !booking.bookingMode
      || !booking.variantId || !booking.productRevisionId
      || !booking.agentTenantId || !booking.capacityConsumption || !snapshot || !booking.economicsSnapshot
      || !booking.fulfilment || booking.cancellation || booking.redemption || booking.openValidFrom) {
      throw new ConflictException('Only confirmed agent bookings with a current departure can be rescheduled.');
    }
    const terms = snapshot.productSnapshot as { amendmentPolicy?: string; amendmentTerms?: AmendmentTerms; qaOnlyTestFixture?: boolean };
    const custom = terms.amendmentPolicy === 'CUSTOM' ? terms.amendmentTerms : undefined;
    if (terms.qaOnlyTestFixture || (terms.amendmentPolicy !== 'DATE_CHANGE_24H' && (custom?.mode !== 'CUSTOM' || amendmentIssue(custom))))
      throw new ConflictException('The booked amendment policy does not allow this date change.');
    if (custom && booking._count.rescheduleRequests >= custom.maxChanges!)
      throw new ConflictException('The maximum number of date changes for this booking has been reached.');
    const bookedSession = snapshot.sessionSnapshot as { startsAt?: string | null; timezone?: string };
    const cutoffTime = (snapshot.ratePlanSnapshot as { dateLevelCutoffTime?: string }).dateLevelCutoffTime ?? '00:00';
    const starts = bookedSession.startsAt ? new Date(bookedSession.startsAt)
      : zonedTimeToUtc(booking.serviceDate, cutoffTime, bookedSession.timezone ?? booking.session.scheduleTemplate.timezone);
    const remaining = starts.getTime() - now.getTime();
    if (!Number.isFinite(remaining) || remaining <= 0)
      throw new ConflictException('Date changes require a future departure.');
    const hours = custom?.freeHours ?? 24;
    if (remaining >= hours * 3_600_000) return 0;
    if (custom?.lateFee && booking.currency === 'INR') {
      if (staff) return custom.lateFee;
      throw new ConflictException('Late changes require a fee of ₹' + custom.lateFee + '. Contact support to arrange this change.');
    }
    throw new ConflictException('Date changes require at least ' + hours + ' hours before the original departure.');
  }

  private sessionFilter(booking: Booking): Prisma.ServiceSessionWhereInput {
    return {
      id: { not: booking.sessionId! }, status: 'OPEN', archivedAt: null,
      scheduleTemplateId: booking.session!.scheduleTemplateId,
      scheduleTemplate: {
        status: 'ACTIVE', archivedAt: null, capacityUnit: booking.operationalSnapshot!.capacityUnit,
        capacityUnitReviewRequired: false, variant: {
          id: booking.variantId!, revisionId: booking.productRevisionId!, status: 'ACTIVE', archivedAt: null,
          product: { id: booking.productId, currentRevisionId: booking.productRevisionId, status: 'LIVE', deletedAt: null },
        },
        ratePlanMappings: { some: { active: true, ratePlanId: booking.ratePlanId! } },
      },
    };
  }

  private async target(db: Prisma.TransactionClient, booking: Booking, id: string, now: Date) {
    if (id === booking.sessionId) throw new BadRequestException('Choose a different service date or time.');
    const target = await db.serviceSession.findFirst({
      where: { ...this.sessionFilter(booking), id }, include: targetInclude,
    });
    if (!target || !(await this.sameTerms(db, booking, target, now)))
      throw new ConflictException('The requested departure is no longer available on the booked terms.');
    return target;
  }

  private async sameTerms(db: Prisma.TransactionClient, booking: Booking, session: Session, now: Date) {
    const snapshot = booking.operationalSnapshot!;
    const economics = booking.economicsSnapshot!;
    const order = (economics.calculationInputs ?? {}) as {
      visitorCategory?: 'INDIAN' | 'FOREIGN' | 'SAARC'; visitorEligibilityVerified?: boolean; pickupOption?: 'STANDARD' | 'DISTANT';
    };
    const addOns = Array.isArray(snapshot.addOns) ? (snapshot.addOns as { id: string; quantity: number }[])
      .filter(line => line.id !== 'distant-pickup').map(({ id, quantity }) => ({ id, quantity })) : [];
    const travellers = normalizeTravellers(booking.travellers.map(({ travellerType, quantity }) => ({ travellerType, quantity }))).normalizedTravellers;
    const inputs = { ratePlanId: booking.ratePlanId!, agentTenantId: booking.agentTenantId!, units: booking.units ?? 1,
      travellers, openDated: false, addOns, includeProductAddOns: true, visitorCategory: order.visitorCategory,
      visitorEligibilityVerified: order.visitorEligibilityVerified };
    const eligibility = await this.eligibility.evaluate({ ...inputs, channelCode: booking.channel, sessionId: session.id, now }, { client: db });
    if (!eligibility.eligible || eligibility.capacityConsumption !== booking.capacityConsumption) return false;
    const quote = await this.commercial.evaluateInternal({
      ...inputs, channel: booking.channel, serviceDate: session.serviceDate, activityStartsAt: session.startsAt,
      scheduleTemplateId: session.scheduleTemplateId, slotCode: session.slotTemplate?.slotCode ?? session.sessionKey,
      pickupOption: order.pickupOption,
    }, db);
    if (!quote.ready || quote.currency !== booking.currency || quote.bookingMode !== booking.bookingMode
      || !quote.finalAmount || !new Prisma.Decimal(quote.finalAmount).equals(booking.amount)) return false;
    const next = this.commercial.toBookingSnapshotData(quote);
    if (amounts.some(field => next[field] == null || !new Prisma.Decimal(next[field]).equals(economics[field]))
      || next.taxMode !== economics.taxMode || next.supplierCommercialModel !== economics.supplierCommercialModel
      || next.promotionFunder !== economics.promotionFunder) return false;
    try {
      const policy = await this.policy.load(db, booking.ratePlanId!, quote.ratePlanCommercialVersionId);
      return policy.fingerprint === snapshot.cancellationPolicyFingerprint;
    } catch (cause) {
      if (cause instanceof ConflictException) return false;
      throw cause;
    }
  }

  private requireReason(reason: string) {
    const text = reason.trim();
    if (!text) throw new BadRequestException('Enter a reason.');
    return text;
  }

  private summary(tx: Prisma.TransactionClient, id: string) {
    return tx.bookingRescheduleRequest.findUniqueOrThrow({ where: { id }, select: bookingRescheduleSummary });
  }

  private async record(tx: Prisma.TransactionClient, booking: Booking, actor: AuthUser,
    eventType: string, reason: string, metadata: Prisma.InputJsonObject) {
    await tx.bookingEvent.create({ data: { bookingId: booking.id, eventType, fromStatus: booking.status, toStatus: booking.status,
      actorUserId: actor.sub, actorRole: actor.role, reason, metadata } });
    await this.audit.write(tx, { actor, tenantId: booking.vendorTenantId, action: eventType,
      entityType: 'Booking', entityId: booking.id, reason, metadata });
    await this.outbox.enqueue(tx, { tenantId: booking.vendorTenantId, eventType, aggregateType: 'Booking', aggregateId: booking.id,
      payload: { ...metadata, bookingCode: booking.bookingCode, agentTenantId: booking.agentTenantId } });
  }
}
