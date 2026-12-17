import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { weatherEnabled, capturedInFull } from './automatic-refund';
import { gatewayId, simulationAvailable } from './payment-flow';
import { Booking, BookingStatus, CancellationReasonCategory, Prisma } from '@prisma/client';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { requireTenant } from '../common/tenant';
import { FulfilmentLifecycleService } from '../fulfilment/fulfilment-lifecycle.service';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { calculatedAvailable } from '../inventory/inventory.types';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { ScheduleOperationalStateService } from '../schedules/schedule-operational-state.service';
import { zonedTimeToUtc } from '../schedules/schedule-utils';
import { bookingSessionSnapshot } from './booking-snapshot.service';

const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const include = {
  operationalSnapshot: true,
  product: { select: { currentRevisionId: true, deletedAt: true, outletId: true } },
} as const;
const sessionInclude = { scheduleTemplate: true, inventoryState: true } as const;
type WeatherBooking = Prisma.BookingGetPayload<{ include: typeof include }>;
type Session = Prisma.ServiceSessionGetPayload<{ include: typeof sessionInclude }>;

export class WeatherOptionsQueryDto {
  @IsOptional() @Matches(isoDay) date?: string;
}

export class WeatherReplacementDto {
  @IsUUID() sessionId!: string;
}

@Injectable()
export class WeatherReschedulingService {
  constructor(private readonly prisma: PrismaService, private readonly inventory: InventoryReservationService,
    private readonly fulfilment: FulfilmentLifecycleService, private readonly audit: AuditService,
    private readonly outbox: OutboxService, private readonly operational: ScheduleOperationalStateService) {}

  async offerInTransaction(tx: Prisma.TransactionClient, booking: Booking & { operationalSnapshot?: WeatherBooking['operationalSnapshot'] },
    user: AuthUser, reason: string, refundAllowed: boolean, sourceCategory: CancellationReasonCategory) {
    if (!booking.sessionId || !booking.operationalSnapshot || (!booking.agentTenantId && booking.channel !== 'VENDOR_WEBSITE'))
      throw new ConflictException('This booking has no reschedulable service or agent.');
    await tx.$queryRaw`SELECT "id" FROM "ServiceSession" WHERE "id" = ${booking.sessionId} FOR UPDATE`;
    const allocations = await tx.inventoryAllocation.findMany({ where: { bookingId: booking.id, status: 'CONFIRMED' }, include: { inventoryState: true } });
    if (allocations.length !== 1 || allocations[0].inventoryState.sessionId !== booking.sessionId)
      throw new ConflictException('This booking has no single confirmed allocation for the original session.');
    await this.inventory.releaseAllocationInTransaction(tx, allocations[0].id, reason, user);
    const original = await tx.serviceSession.findUniqueOrThrow({ where: { id: booking.sessionId } });
    if (original.status === 'OPEN') await this.operational.setException(tx, {
      scheduleTemplateId: original.scheduleTemplateId, serviceDate: original.serviceDate, slotTemplateId: original.slotTemplateId,
      type: 'CLOSED', reason,
    });
    const offer = await tx.bookingWeatherReschedule.create({ data: {
      bookingId: booking.id, originalSessionId: booking.sessionId, originalSession: booking.operationalSnapshot.sessionSnapshot as Prisma.InputJsonValue,
      reason, refundAllowed, sourceCategory, openedById: user.sub,
    } });
    const updated = await tx.booking.update({ where: { id: booking.id }, data: {
      status: BookingStatus.WEATHER_RESCHEDULING, version: { increment: 1 },
    } });
    await this.fulfilment.voidForTerminalOutcomeInTransaction(tx, booking.id, user, reason, 'WEATHER_RESCHEDULING');
    await this.record(tx, user, booking, updated, 'BOOKING_WEATHER_RESCHEDULE_OFFERED', reason, { offerId: offer.id, refundAllowed });
    return { id: booking.id, bookingCode: booking.bookingCode, status: updated.status, weatherReschedule: offer };
  }

  async choices(user: AuthUser | null, bookingId: string, offerId: string, date?: string) {
    const booking = await this.owned(this.prisma, user, bookingId);
    const offer = await this.offer(this.prisma, bookingId, offerId);
    if (booking.status !== BookingStatus.WEATHER_RESCHEDULING || offer.status !== 'PENDING')
      throw new ConflictException('The weather rescheduling offer is closed.');
    const now = new Date();
    const dateFilter = date ? this.validDate(date) : undefined;
    const where = this.candidateFilter(booking, now, offer.originalSessionId);
    const rows = await this.prisma.serviceSession.findMany({
      where: { ...where, ...(dateFilter ? { serviceDate: dateFilter } : {}) }, include: sessionInclude,
      orderBy: [{ serviceDate: 'asc' }, { localStartTime: 'asc' }, { id: 'asc' }], take: dateFilter ? 120 : 250,
    });
    const automatic = !!user && offer.refundAllowed && offer.sourceCategory === 'WEATHER' && booking.mockPayment
      && simulationAvailable() && weatherEnabled(booking, await this.prisma.paymentGatewayConfig.findUnique({where:{id:gatewayId}}))
      && capturedInFull(booking, await this.prisma.paymentOrder.findUnique({where:{bookingId}}));
    return {
      automatic, id: offer.id, reason: offer.reason, refundAllowed: offer.refundAllowed,
      sessions: rows.filter(session => this.available(session, booking, now)).slice(0, 60)
        .map(session => ({ id: session.id, serviceDate: session.serviceDate, localStartTime: session.localStartTime, timezone: session.scheduleTemplate.timezone })),
    };
  }

  async replace(user: AuthUser | null, bookingId: string, offerId: string, sessionId: string) {
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${bookingId} FOR UPDATE`;
      const booking = await this.owned(tx, user, bookingId);
      const offer = await this.offer(tx, bookingId, offerId);
      if (offer.status === 'RESCHEDULED' && offer.replacementSessionId === sessionId)
        return { id: bookingId, status: booking.status, weatherReschedule: offer };
      if (booking.status !== BookingStatus.WEATHER_RESCHEDULING || offer.status !== 'PENDING')
        throw new ConflictException('The weather rescheduling offer is closed.');
      if (offer.originalSessionId === sessionId) throw new ConflictException('Choose a different service date or time.');
      await tx.$queryRaw`SELECT "id" FROM "ServiceSession" WHERE "id" = ${sessionId} FOR UPDATE`;
      const now = new Date();
      const target = await tx.serviceSession.findFirst({
        where: { ...this.candidateFilter(booking, now, offer.originalSessionId), id: sessionId }, include: sessionInclude,
      });
      if (!target || !this.available(target, booking, now)) throw new ConflictException('That date or time is no longer available.');
      await this.inventory.confirmDirectInTransaction(tx, { sessionId, quantity: booking.capacityConsumption!,
        bookingId, referenceKey: `weather:${offer.id}`, reason: 'Weather reschedule', actor: user });
      const updated = await tx.booking.update({ where: { id: bookingId }, data: {
        sessionId, serviceDate: target.serviceDate, serviceTimezone: target.scheduleTemplate.timezone,
        status: BookingStatus.CONFIRMED, version: { increment: 1 },
      } });
      await tx.bookingSnapshot.update({ where: { bookingId }, data: { sessionId, scheduleTemplateId: target.scheduleTemplateId,
        sessionSnapshot: JSON.parse(JSON.stringify(bookingSessionSnapshot(target))) as Prisma.InputJsonValue } });
      const resolved = await tx.bookingWeatherReschedule.update({ where: { id: offerId }, data: {
        status: 'RESCHEDULED', replacementSessionId: sessionId, resolvedById: user?.sub, resolvedAt: now,
      } });
      await this.fulfilment.prepareReplacementInTransaction(tx, updated, user);
      await this.record(tx, user, booking, updated, 'BOOKING_WEATHER_RESCHEDULED', offer.reason, {
        offerId, originalSessionId: offer.originalSessionId, replacementSessionId: sessionId,
      });
      return { id: bookingId, status: updated.status, serviceDate: updated.serviceDate, weatherReschedule: resolved };
    }, { timeout: 30_000 });
  }

  private async owned(db: Prisma.TransactionClient, user: AuthUser | null, id: string) {
    const booking = await db.booking.findFirst({ where: { id, ...(user ? { agentTenantId: requireTenant(user) } : { channel: 'VENDOR_WEBSITE' }), recordType: 'CANONICAL' }, include });
    if (!booking) throw new NotFoundException('Booking not found');
    return booking;
  }

  private async offer(db: Prisma.TransactionClient, bookingId: string, id: string) {
    const offer = await db.bookingWeatherReschedule.findFirst({ where: { id, bookingId } });
    if (!offer) throw new NotFoundException('Weather rescheduling offer not found');
    return offer;
  }

  private candidateFilter(booking: WeatherBooking, now: Date, originalSessionId: string): Prisma.ServiceSessionWhereInput {
    const snapshot = booking.operationalSnapshot;
    const code = (snapshot?.variantSnapshot as { variantCode?: string } | undefined)?.variantCode;
    const revisionId = booking.product.currentRevisionId;
    if (!snapshot || !code || !revisionId || booking.product.deletedAt || booking.product.outletId !== booking.outletId)
      throw new ConflictException('The booked option is unavailable for rescheduling.');
    const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: booking.serviceTimezone ?? 'Asia/Kolkata',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const ratePlan: Prisma.RatePlanWhereInput = revisionId === booking.productRevisionId
      ? { id: booking.ratePlanId ?? '' } : { status: 'ACTIVE' };
    return {
      id: { not: originalSessionId }, status: 'OPEN', archivedAt: null, serviceDate: { gte: this.validDate(localDate) },
      scheduleTemplate: { status: 'ACTIVE', archivedAt: null, capacityUnit: snapshot.capacityUnit, capacityUnitReviewRequired: false,
        variant: { productId: booking.productId, status: 'ACTIVE', archivedAt: null, revisionId, variantCode: code },
        ratePlanMappings: { some: { active: true, ratePlan } },
      },
    };
  }

  private available(session: Session, booking: WeatherBooking, now: Date) {
    const state = session.inventoryState;
    if (!state || !booking.capacityConsumption || calculatedAvailable(state.totalCapacity, state.blockedCapacity,
      state.heldCapacity, state.confirmedCapacity, session.status) < booking.capacityConsumption) return false;
    const cutoff = (booking.operationalSnapshot?.ratePlanSnapshot as { dateLevelCutoffTime?: string } | undefined)?.dateLevelCutoffTime || '23:59';
    const starts = session.startsAt ?? zonedTimeToUtc(session.serviceDate, cutoff, session.scheduleTemplate.timezone);
    return starts > now;
  }

  private validDate(date: string) {
    const value = new Date(date + 'T00:00:00Z');
    if (!isoDay.test(date) || !Number.isFinite(+value) || value.toISOString().slice(0, 10) !== date) throw new BadRequestException('Enter a valid service date.');
    return value;
  }

  private async record(tx: Prisma.TransactionClient, user: AuthUser | null, original: Booking, updated: Booking,
    eventType: string, reason: string, metadata: Prisma.InputJsonObject) {
    await tx.bookingEvent.create({ data: { bookingId: original.id, eventType, fromStatus: original.status,
      toStatus: updated.status, actorUserId: user?.sub, actorRole: user?.role, reason, metadata } });
    await this.audit.write(tx, { actor: user ?? undefined, tenantId: original.vendorTenantId, action: eventType, entityType: 'Booking',
      entityId: original.id, reason, metadata });
    await this.outbox.enqueue(tx, { tenantId: original.vendorTenantId, eventType, aggregateType: 'Booking',
      aggregateId: original.id, payload: { ...metadata, bookingCode: original.bookingCode, agentTenantId: original.agentTenantId } });
  }
}
