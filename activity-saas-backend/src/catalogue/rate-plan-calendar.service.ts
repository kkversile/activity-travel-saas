import { assertCloneSetupIdle } from './product-clone-availability';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SessionStatus, TravellerType } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { AuthUser } from '../common/auth.types';
import { OutboxService } from '../outbox/outbox.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, dateKey, isoDate } from '../schedules/schedule-utils';
import { SessionMaterializerService } from '../schedules/session-materializer.service';
import { sellingAnniversary } from '../common/vendor-editor-rules';
import { exceedsTicketMrp } from '../commercial/rate-plan-calendar-pricing';
import { CatalogueService, isProtectedLegacyRatePlan } from './catalogue.service';

const DAY = '*';
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const amountPattern = /^\d{1,9}(\.\d{1,2})?$/;
const priceTypes = new Set<string>([...Object.values(TravellerType), 'GROUP']);

// Check the same plan and schedule on read and under the write locks. An older
// editor draft may use the dated calendar without converting its commercial terms.
const calendarLink = {
  scheduleTemplate: { include: { _count: { select: { ratePlanMappings: { where: { active: true } } } } } },
  ratePlan: { select: {
    variantId: true, validFrom: true, validTo: true, sourcePayload: true,
    variant: { select: { status: true, product: { select: { status: true } } } },
    channelMappings: { where: { OR: [{ status: 'ACTIVE' }, { enabled: true }] }, select: { status: true, enabled: true }, take: 1 },
    _count: { select: { scheduleMappings: { where: { active: true } }, bookings: true } },
    commercialVersions: { where: { status: { in: ['DRAFT', 'ACTIVE'] } }, take: 2, orderBy: { versionNumber: 'desc' },
      select: { status: true, sourcePayload: true } },
  } },
} satisfies Prisma.RatePlanScheduleInclude;

function calendarRules(link: Prisma.RatePlanScheduleGetPayload<{ include: typeof calendarLink }>) {
  const { ratePlan: plan, scheduleTemplate: schedule } = link;
  const source = plan.sourcePayload as Prisma.JsonObject | null;
  const scheduleSource = schedule.sourcePayload as Prisma.JsonObject | null;
  const current = plan.commercialVersions[0];
  const bookingType = (current?.sourcePayload as Prisma.JsonObject | null)?.availabilityBookingType;
  const dated = bookingType === 'DATE' || bookingType === 'SLOT';
  const modern = source?.vendorEditorV2 === true;
  const legacyDraft = dated && source?.createdFromActivityEditor === true && scheduleSource?.createdFromActivityEditor === true &&
    plan.variant.product.status === 'DRAFT' && plan.variant.status === 'ACTIVE' && plan._count.bookings === 0 &&
    plan.commercialVersions.length === 1 && current.status === 'DRAFT';
  const dedicated = plan.variantId === schedule.variantId && plan._count.scheduleMappings === 1 && schedule._count.ratePlanMappings === 1;
  return {
    canEditSellingPeriod: schedule.status === 'ACTIVE' && dedicated && (modern || legacyDraft) && !isProtectedLegacyRatePlan(plan),
    // Dated booking eligibility uses a half-open window, even when a legacy
    // materializer has created an extra session on the exclusive end date.
    exclusiveEnd: modern || dated || !!scheduleSource?.operatingStart,
  };
}

class CalendarEdit {
  @Matches(datePattern) date!: string;
  @IsOptional() @IsString() @MaxLength(80) slot?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100000) capacity?: number | null;
  @IsOptional() @IsBoolean() closed?: boolean;
  @IsOptional() @IsObject() prices?: Record<string, string>;
  @IsOptional() @IsObject() pricePatch?: Record<string, string | null>;
}

export class SaveRatePlanCalendarDto {
  @IsOptional() @IsBoolean() published?: boolean;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1860)
  @ValidateNested({ each: true }) @Type(() => CalendarEdit) edits!: CalendarEdit[];
}

export class SaveSellingPeriodDto {
  @Matches(datePattern) from!: string;
  @Matches(datePattern) through!: string;
  @IsInt() @Min(1) expectedVersion!: number;
}

@Injectable()
export class RatePlanCalendarService {
  constructor(private readonly db: PrismaService, private readonly catalogue: CatalogueService, private readonly audit: AuditService,
    private readonly materializer: SessionMaterializerService, private readonly outbox?: OutboxService) {}

  private async authorize(user: AuthUser, productId: string, planId: string, scheduleId: string) {
    const product = await this.catalogue.product(user, productId);
    const mapping = await this.db.ratePlanSchedule.findFirst({
      where: { ratePlanId: planId, scheduleTemplateId: scheduleId, active: true,
        ratePlan: { status: 'ACTIVE', variant: { productId, archivedAt: null } },
        scheduleTemplate: { archivedAt: null } },
      include: calendarLink,
    });
    if (!mapping) throw new NotFoundException('Schedule is not linked to this rate plan.');
    return { tenantId: product.tenantId, schedule: mapping.scheduleTemplate, ...calendarRules(mapping) };
  }

  async get(user: AuthUser, productId: string, planId: string, scheduleId: string, from: string, to: string) {
    const { schedule, canEditSellingPeriod, exclusiveEnd } = await this.authorize(user, productId, planId, scheduleId);
    const first = isoDate(from), last = isoDate(to);
    const days = (+last - +first) / 86400000;
    if (days < 0 || days > 62) throw new BadRequestException('Choose a range of up to 63 days.');
    const dates = { gte: first < schedule.effectiveFrom ? schedule.effectiveFrom : first,
      lte: last, ...(exclusiveEnd && schedule.effectiveTo ? { lt: schedule.effectiveTo } : {}) };
    const where = { scheduleTemplateId: scheduleId, serviceDate: dates };
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: schedule.timezone, dateStyle: 'short' }).format(new Date());
    const future = { scheduleTemplateId: scheduleId, serviceDate: { gte: isoDate(today) < schedule.effectiveFrom ? schedule.effectiveFrom : isoDate(today),
      ...(exclusiveEnd && schedule.effectiveTo ? { lt: schedule.effectiveTo } : {}) } };
    const [sessions, stock, prices, versions] = await Promise.all([
      this.db.serviceSession.findMany({
        where: { ...where, archivedAt: null },
        select: { serviceDate: true, sessionKey: true, localStartTime: true, localEndTime: true, status: true,
          inventoryState: { select: { totalCapacity: true, blockedCapacity: true, heldCapacity: true, confirmedCapacity: true } } },
        orderBy: [{ serviceDate: 'asc' }, { localStartTime: 'asc' }],
      }),
      this.db.scheduleCalendarOverride.findMany({ where: future, orderBy: [{ serviceDate: 'asc' }, { slotKey: 'asc' }] }),
      this.db.ratePlanCalendarPrice.findMany({ where: { ...future, ratePlanId: planId }, orderBy: [{ serviceDate: 'asc' }, { slotKey: 'asc' }] }),
      this.db.ratePlanCommercialVersion.findMany({ where: { ratePlanId: planId, status: { in: ['ACTIVE', 'DRAFT'] },
        effectiveFrom: { lte: dates.lte }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: dates.gte } }] },
        orderBy: { versionNumber: 'desc' }, select: { status: true, effectiveFrom: true, effectiveTo: true, pricingUnit: true, supplierBaseAmount: true,
          travellerPrices: { select: { travellerType: true, amount: true } } } }),
    ]);
    return { timezone: schedule.timezone, capacityUnit: schedule.capacityUnit, operatingDays: schedule.operatingDays, effectiveFrom: schedule.effectiveFrom, effectiveTo: schedule.effectiveTo,
      scheduleVersion: schedule.version, canEditSellingPeriod, exclusiveEnd, sessions, stock, prices, versions };
  }

  async setSellingPeriod(user: AuthUser, productId: string, planId: string, scheduleId: string, dto: SaveSellingPeriodDto) {
    const from = isoDate(dto.from), through = isoDate(dto.through);
    if (dateKey(from) !== dto.from || dateKey(through) !== dto.through || through < from || dto.through > sellingAnniversary(dto.from)) {
      throw new BadRequestException('Choose a selling period of up to one year from the start date.');
    }
    const until = addDays(through, 1);
    const { tenantId, canEditSellingPeriod } = await this.authorize(user, productId, planId, scheduleId);
    if (!canEditSellingPeriod) throw new ConflictException('Selling dates are read-only for this rate plan.');

    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
      await assertCloneSetupIdle(tx, productId);
      await tx.$queryRaw`SELECT "id" FROM "RatePlan" WHERE "id" = ${planId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "ScheduleTemplate" WHERE "id" = ${scheduleId} FOR UPDATE`;
      const link = await tx.ratePlanSchedule.findFirst({ where: { ratePlanId: planId, scheduleTemplateId: scheduleId, active: true,
        ratePlan: { status: 'ACTIVE', variant: { productId, archivedAt: null } }, scheduleTemplate: { status: 'ACTIVE', archivedAt: null } },
        include: calendarLink });
      if (!link || !calendarRules(link).canEditSellingPeriod) throw new ConflictException('This rate plan or schedule changed. Reload the calendar.');
      const { scheduleTemplate: schedule, ratePlan } = link;
      if (+schedule.effectiveFrom === +from && schedule.effectiveTo?.getTime() === +until) return { saved: true };
      if (schedule.version !== dto.expectedVersion) throw new ConflictException('The schedule changed. Reload the calendar before changing selling dates.');
      if (from > schedule.effectiveFrom || !schedule.effectiveTo || until < schedule.effectiveTo) {
        const today = isoDate(new Intl.DateTimeFormat('sv-SE', { timeZone: schedule.timezone, dateStyle: 'short' }).format(new Date()));
        const reserved = await tx.serviceSession.findFirst({
          where: { scheduleTemplateId: scheduleId, archivedAt: null, OR: [{ serviceDate: { lt: from } }, { serviceDate: { gte: until } }],
            serviceDate: { gte: schedule.effectiveFrom > today ? schedule.effectiveFrom : today, ...(schedule.effectiveTo ? { lt: schedule.effectiveTo } : {}) },
            inventoryState: { is: { OR: [{ heldCapacity: { gt: 0 } }, { confirmedCapacity: { gt: 0 } }] } } },
          select: { serviceDate: true },
        });
        if (reserved) throw new ConflictException(`Keep ${dateKey(reserved.serviceDate)} in the selling period. It has held or confirmed bookings.`);
      }

      // Extend the outer price windows, preserving prices inside the period.
      for (const status of ['ACTIVE', 'DRAFT'] as const) {
        const prices = await tx.ratePlanCommercialVersion.findMany({
          where: { ratePlanId: planId, status }, orderBy: { effectiveFrom: 'asc' },
          select: { effectiveFrom: true, effectiveTo: true },
        });
        const first = prices[0]?.effectiveFrom;
        if (first && from < first) await tx.ratePlanCommercialVersion.updateMany({
          where: { ratePlanId: planId, status, effectiveFrom: first }, data: { effectiveFrom: from },
        });
        if (prices.length && prices.every(price => price.effectiveTo != null)) {
          const last = new Date(Math.max(...prices.map(price => +price.effectiveTo!)));
          if (until > last) await tx.ratePlanCommercialVersion.updateMany({
            where: { ratePlanId: planId, status, effectiveTo: last }, data: { effectiveTo: until },
          });
        }
      }
      await tx.ratePlan.update({ where: { id: planId }, data: {
        validFrom: from < ratePlan.validFrom ? from : ratePlan.validFrom,
        validTo: until > ratePlan.validTo ? until : ratePlan.validTo,
      } });
      const updated = await tx.scheduleTemplate.update({ where: { id: scheduleId },
        data: { effectiveFrom: from, effectiveTo: until, version: { increment: 1 } } });
      let scheduleVersion = updated.version;
      if (from < schedule.effectiveFrom) {
        const firstLast = through < schedule.effectiveFrom ? through : addDays(schedule.effectiveFrom, -1);
        await this.materializer.materializeInTransaction(tx, scheduleId, {
          dateFrom: dto.from, dateTo: dateKey(firstLast), expectedVersion: scheduleVersion,
        });
        scheduleVersion += 1;
      }
      if (schedule.effectiveTo && through >= schedule.effectiveTo) {
        const lastFirst = from > schedule.effectiveTo ? from : schedule.effectiveTo;
        await this.materializer.materializeInTransaction(tx, scheduleId, {
          dateFrom: dateKey(lastFirst), dateTo: dto.through, expectedVersion: scheduleVersion,
        });
      }
      await this.audit.write(tx, { actor: user, tenantId, action: 'RATE_PLAN_SELLING_PERIOD_UPDATED', entityType: 'RatePlan', entityId: planId,
        afterState: { scheduleId, from: dto.from, through: dto.through } });
      return { saved: true };
    }, { maxWait: 10000, timeout: 180000 });
  }

  async save(user: AuthUser, productId: string, planId: string, scheduleId: string, dto: SaveRatePlanCalendarDto) {
    const { schedule, tenantId, exclusiveEnd } = await this.authorize(user, productId, planId, scheduleId);
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: schedule.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const keys = new Set<string>();
    for (const edit of dto.edits) {
      const key = edit.date + '|' + (edit.slot || DAY);
      if (keys.has(key)) throw new BadRequestException('A date or slot may appear only once per save.');
      keys.add(key);
      if (edit.date < today) throw new BadRequestException('Calendar edits must be for today or a future date.');
      if (edit.pricePatch === null || (edit.pricePatch && (edit.prices !== undefined || Object.entries(edit.pricePatch).some(([type, value]) =>
        !priceTypes.has(type) || (value !== null && (typeof value !== 'string' || !amountPattern.test(value))))))) {
        throw new BadRequestException('Set valid ticket overrides, or clear an override with a null value.');
      }
      if (edit.closed === null || edit.prices === null || (edit.prices && Object.entries(edit.prices).some(([key, value]) => !priceTypes.has(key) || typeof value !== 'string' || !amountPattern.test(value)))) {
        throw new BadRequestException('Set a valid ticket price with up to two decimal places.');
      }
    }
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
      await assertCloneSetupIdle(tx, productId);
      await tx.$queryRaw`SELECT "id" FROM "ScheduleTemplate" WHERE "id" = ${scheduleId} FOR UPDATE`;
      if (dto.published) {
        const product = await tx.product.findFirst({ where: { id: productId, status: 'LIVE', deletedAt: null,
          currentRevision: { status: 'PUBLISHED' }, outlet: { status: 'ACTIVE' } }, select: { currentRevisionId: true } });
        if (!product?.currentRevisionId || !await tx.ratePlanSchedule.findFirst({
          where: { ratePlanId: planId, scheduleTemplateId: scheduleId, active: true,
            scheduleTemplate: { status: 'ACTIVE', archivedAt: null, variantId: schedule.variantId },
            ratePlan: { status: 'ACTIVE', commercialVersions: { some: { status: 'ACTIVE' } },
              variant: { id: schedule.variantId, productId, revisionId: product.currentRevisionId, status: 'ACTIVE', archivedAt: null } } },
        })) throw new ConflictException('This schedule changed. Reload Availability.');
      }
      const dates = [...new Set(dto.edits.map(edit => edit.date))].map(isoDate);
      const current = await tx.scheduleTemplate.findUniqueOrThrow({ where: { id: scheduleId } });
      if (dates.some(date => date < current.effectiveFrom || (current.effectiveTo &&
        (exclusiveEnd || (current.sourcePayload as { operatingStart?: string } | null)?.operatingStart ? date >= current.effectiveTo : date > current.effectiveTo)))) {
        throw new ConflictException('Choose dates inside the current selling period.');
      }
      const where = { scheduleTemplateId: scheduleId, serviceDate: { in: dates } };
      const sessions = await tx.serviceSession.findMany({
        where: { ...where, archivedAt: null, status: { not: 'ARCHIVED' } },
        include: { slotTemplate: true }, orderBy: { id: 'asc' },
      });
      const exceptions = await tx.scheduleException.findMany({ where: { ...where, archivedAt: null } });
      const [stock, originalPrices, versions] = await Promise.all([
        tx.scheduleCalendarOverride.findMany({ where }),
        tx.ratePlanCalendarPrice.findMany({ where: { ...where, ratePlanId: planId } }),
        tx.ratePlanCommercialVersion.findMany({ where: { ratePlanId: planId, status: dto.published ? 'ACTIVE' : { in: ['DRAFT', 'ACTIVE'] },
          effectiveFrom: { lte: new Date(Math.max(...dates.map(date => date.getTime()))) } },
          orderBy: { versionNumber: 'desc' }, include: { travellerPrices: true } }),
      ]);
      const pricesByDate = new Map(originalPrices.map(row => [dateKey(row.serviceDate) + '|' + row.slotKey, row.prices]));
      const lookup = new Map(stock.map(row => [dateKey(row.serviceDate) + '|' + row.slotKey, row]));
      const before = new Map(lookup);
      const stockKeys = new Set<string>();
      for (const edit of dto.edits) {
        const slotKey = edit.slot || DAY;
        const targets = sessions.filter(session => dateKey(session.serviceDate) === edit.date && (slotKey === DAY || session.sessionKey === slotKey));
        if (!targets.length) throw new BadRequestException('Choose a date on the selling calendar and an existing slot.');
        const key = { scheduleTemplateId: scheduleId, serviceDate: isoDate(edit.date), slotKey };
        if (edit.prices !== undefined || edit.pricePatch !== undefined) {
          const prices = edit.prices ?? { ...(pricesByDate.get(edit.date + '|' + slotKey) as Record<string, string> | undefined) };
          for (const [ticket, price] of Object.entries(edit.pricePatch ?? {})) {
            if (price === null) delete prices[ticket];
            else prices[ticket] = price;
          }
          if (Object.keys(prices).length) {
            const version = versions.find(row => row.effectiveFrom <= key.serviceDate && (!row.effectiveTo || row.effectiveTo > key.serviceDate));
            if (!version) throw new BadRequestException('There is no plan price for this date.');
            const payload = (version.sourcePayload ?? {}) as { ticketMrp?: Record<string, string>; visitorPrices?: { travellerType: string; indian: string; foreign: string; saarc?: string }[] };
            for (const [type, amount] of Object.entries(prices)) {
              const declared = version.pricingUnit === 'PER_PERSON' ? version.travellerPrices.some(item => item.travellerType === type) : type === 'GROUP';
              if (!declared) throw new BadRequestException('Choose a ticket that is sold on this rate plan.');
              const cap = payload.ticketMrp?.[type];
              if (cap) {
                const visitor = payload.visitorPrices?.find(item => item.travellerType === type);
                if (exceedsTicketMrp(amount, cap, visitor)) throw new BadRequestException({
                  message: 'The price override must fit within the ticket MRP.',
                  details: { field: 'price', slot: slotKey, ticket: type, date: edit.date },
                });
              }
            }
          }
          const where = { ratePlanId_scheduleTemplateId_serviceDate_slotKey: { ...key, ratePlanId: planId } };
          if (Object.keys(prices).length) await tx.ratePlanCalendarPrice.upsert({ where, create: { ...key, ratePlanId: planId, prices }, update: { prices } });
          else await tx.ratePlanCalendarPrice.deleteMany({ where: { ...key, ratePlanId: planId } });
        }
        if (edit.capacity !== undefined || edit.closed !== undefined) {
          const mapKey = edit.date + '|' + slotKey;
          const current = lookup.get(mapKey);
          const next = {
            ...key,
            capacity: edit.capacity === undefined ? current?.capacity ?? null : edit.capacity,
            closed: edit.closed ?? current?.closed ?? false,
          };
          if (next.capacity !== null || next.closed) {
            await tx.scheduleCalendarOverride.upsert({ where: { scheduleTemplateId_serviceDate_slotKey: key }, create: next, update: { capacity: next.capacity, closed: next.closed } });
            lookup.set(mapKey, next);
          } else {
            await tx.scheduleCalendarOverride.deleteMany({ where: key });
            lookup.delete(mapKey);
          }
          for (const target of targets) stockKeys.add(target.id);
        }
      }
      for (const session of sessions.filter(item => stockKeys.has(item.id))) {
        const locked = await tx.$queryRaw<Array<{ id: string; blockedCapacity: number; heldCapacity: number; confirmedCapacity: number; totalCapacity: number }>>
          `SELECT "id", "blockedCapacity", "heldCapacity", "confirmedCapacity", "totalCapacity" FROM "InventoryState" WHERE "sessionId" = ${session.id} FOR UPDATE`;
        const dayKey = dateKey(session.serviceDate) + '|';
        const day = lookup.get(dayKey + DAY);
        const slot = lookup.get(dayKey + session.sessionKey);
        const priorDay = before.get(dayKey + DAY);
        const priorSlot = before.get(dayKey + session.sessionKey);
        const applies = exceptions.filter(item => dateKey(item.serviceDate) === dateKey(session.serviceDate) && (!item.slotTemplateId || item.slotTemplateId === session.slotTemplateId));
        const override = slot?.capacity ?? day?.capacity;
        const baseline = session.slotTemplate?.defaultCapacity ?? schedule.defaultCapacity;
        const recalculateCapacity = override !== undefined && override !== null || priorSlot?.capacity != null || priorDay?.capacity != null;
        if (recalculateCapacity) {
          const capacity = override ?? baseline;
          const state = locked[0];
          if (capacity == null) throw new ConflictException('Set a default capacity before clearing this override.');
          if (state && capacity < state.blockedCapacity + state.heldCapacity + state.confirmedCapacity) {
            throw new ConflictException({
              message: `Capacity on ${dateKey(session.serviceDate)} is below held or booked stock.`,
              details: { field: 'capacity', slot: session.sessionKey, date: dateKey(session.serviceDate) },
            });
          }
          if (!state || state.totalCapacity !== capacity) await tx.inventoryState.upsert({
            where: { sessionId: session.id }, create: { sessionId: session.id, totalCapacity: capacity },
            update: { totalCapacity: capacity, version: { increment: 1 } },
          });
        }
        const status = applies.some(item => item.type === 'BLACKOUT') || session.status === 'BLACKOUT' ? SessionStatus.BLACKOUT
          : applies.some(item => item.type === 'CLOSED') || day?.closed || slot?.closed ? SessionStatus.CLOSED
          : priorDay?.closed || priorSlot?.closed ? SessionStatus.OPEN : session.status;
        if (status !== session.status) await tx.serviceSession.update({ where: { id: session.id }, data: { status, version: { increment: 1 } } });
      }
      await this.audit.write(tx, { actor: user, tenantId, action: 'RATE_PLAN_CALENDAR_UPDATED', entityType: 'RatePlan', entityId: planId, afterState: { scheduleId, edits: dto.edits } as unknown as Prisma.InputJsonValue });
      if (stockKeys.size) await this.outbox?.enqueue(tx, { tenantId, eventType:'SESSION_AVAILABILITY_CHANGED',
        aggregateType:'ScheduleTemplate', aggregateId:scheduleId, payload:{ scheduleId } });
      if (dto.edits.some(edit => edit.prices || edit.pricePatch)) await this.outbox?.enqueue(tx, { tenantId,
        eventType:'RATE_CALENDAR_CHANGED', aggregateType:'RatePlan', aggregateId:planId, payload:{ ratePlanId:planId } });
      return { saved: dto.edits.length };
    }, { timeout: 60000 });
  }
}
