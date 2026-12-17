import { ConflictException } from '@nestjs/common';
import {
  CommercialVersionStatus, OperatingModel, Prisma, PricingUnit, ProductRevisionStatus, RatePlanStatus,
  ScheduleStatus, SupplierCommercialModel, VariantStatus, type Product, type ProductRevision,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { exceedsTicketMrp } from '../commercial/rate-plan-calendar-pricing';
import { visitorRateIssue, type VisitorRow } from '../common/visitor-rates';
import { bulkRateHistory } from './bulk-rate-update';
import { dueVendorCommercialWhere } from '../commercial/vendor-commercial-schedule';
import { addDays, dateKey, isoDate } from '../schedules/schedule-utils';
import { validVendorPricingAgreement } from './vendor-pricing-agreement';

type Json = Prisma.JsonValue;
const object = (value: Json | undefined): Prisma.JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const dates = (a: Date, b: Date) => a.getTime() - b.getTime();
const maxDate = (a: Date, b: Date) => a > b ? a : b;

export function cloneLocalDay(now: Date, timezone: string) {
  try {
    return isoDate(new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: timezone }).format(now));
  } catch {
    throw new ConflictException({ code: 'CLONE_TIMEZONE_INVALID', message: 'Correct the source pricing or schedule timezone before cloning.' });
  }
}

export type CloneScheduleJob = { optionId: string; scheduleId: string; expectedVersion: number; from: string; through: string };
export type ClonePricingIssue = { optionId: string; code: 'RATES_REQUIRED' | 'AGREEMENT_REVIEW' | 'PROTECTED_RATES' | 'AVAILABILITY_REQUIRED' | 'RESOURCE_REVIEW' | 'SCHEDULE_CHANGED' | 'SETUP_FAILED'; scheduleId?: string; rateFrom?: string; rateTo?: string };
export type CloneAvailabilityProgress = { jobs: CloneScheduleJob[]; issues: ClonePricingIssue[]; setupActorId?: string };

export function cloneScheduleWindow(
  schedule: { timezone: string; effectiveFrom: Date; effectiveTo: Date | null; sourcePayload: Json },
  now: Date,
) {
  const from = maxDate(cloneLocalDay(now, schedule.timezone), schedule.effectiveFrom);
  const through = schedule.effectiveTo
    ? addDays(schedule.effectiveTo, object(schedule.sourcePayload).operatingStart ? -1 : 0)
    : null;
  return { from, through };
}

const optionInclude = {
  ticketTypes: { orderBy: { rank: 'asc' } },
  unitRows: { orderBy: { rank: 'asc' } },
  ratePlans: { include: {
    cancellationRules: true, travellerRules: true,
    channelMappings: { select: { status: true, enabled: true } },
    commercialVersions: { include: { travellerPrices: true }, orderBy: [{ effectiveFrom: 'asc' }, { versionNumber: 'asc' }] },
  } },
  schedules: { include: {
    slotTemplates: { where: { archivedAt: null } },
    ratePlanMappings: true,
    resourceRequirements: { where: { archivedAt: null, active: true } },
  } },
} satisfies Prisma.ProductVariantInclude;

type Option = Prisma.ProductVariantGetPayload<{ include: typeof optionInclude }>;
type Plan = Option['ratePlans'][number];
type Schedule = Option['schedules'][number];
type Rate = Plan['commercialVersions'][number];
type Agreement = { defaultSupplierModel: SupplierCommercialModel | null; defaultSupplierCommissionPercent: Prisma.Decimal | null };

const rateKeys = [
  'editorV2', 'agreementPricing', 'ticketMrp', 'visitorPrices', 'visitorEligibilityBasis', 'visitorVerificationMode',
  'pricingTimezone', 'pricingDays', 'pricingSlotCodes', 'maxPassengersPerResource', 'mrpMode', 'mrpAmount',
  'availabilityBookingType', 'openDatedValidityDays', 'bookingRules',
  'ratePlanId', 'variantId', 'scheduleId', 'scheduleTemplateId', 'slotTemplateId', 'commercialVersionId',
];
const scheduleKeys = ['createdFromActivityEditor', 'operatingStart', 'operatingEnd', 'capacityScope',
  'slotPattern', 'slotGeneration', 'capacitySemantics', 'variantId', 'ratePlanId', 'scheduleTemplateId'];

function copyJsonField(key: string, value: Json, ids: Map<string, string>): Prisma.InputJsonValue | null {
  if (key !== 'id' && !/(?:Id|Ids)$/.test(key)) return safeJson(value, ids);
  const reference = (id: Json) => {
    if (id === null) return null;
    const mapped = typeof id === 'string' && ids.get(id);
    if (!mapped) throw new ConflictException({
      code: 'CLONE_REFERENCE_INVALID', message: 'A copied configuration field links to an unavailable record.',
    });
    return mapped;
  };
  return Array.isArray(value) ? value.map(reference) : reference(value);
}

function safeJson(value: Json, ids: Map<string, string>): Prisma.InputJsonValue | null {
  if (Array.isArray(value)) return value.map(item => safeJson(item, ids));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).flatMap(([key, child]) =>
      child === undefined || /^(admin|approval|evidence|import|migration|proof|source|verified|activated|reviewed|submitted)/i.test(key)
        ? [] : [[ids.get(key) ?? key, copyJsonField(key, child, ids)]],
    ));
  }
  return typeof value === 'string' ? ids.get(value) ?? value : value;
}

function copyJson(value: Json | undefined, keys: string[], ids: Map<string, string>): Prisma.InputJsonObject {
  const payload = object(value);
  return safeJson(Object.fromEntries(keys.flatMap(key => {
    const field = payload[key];
    return field === undefined ? [] : [[key, field]];
  })), ids) as Prisma.InputJsonObject;
}

function cloneVariantPrototype(option: Option, ids: Map<string, string>) {
  const source = object(object(option.sourcePayload).prototype);
  if (!Object.keys(source).length) return undefined;
  const fields = copyJson(source, ['unitType', 'unitMinPax', 'unitMaxPax', 'paxIncluded', 'extraPerPerson', 'unitsPerSlot'], ids);
  return {
    ...fields,
    ...(!option.ticketTypes.length && Array.isArray(source.ticketTypes) ? {
      ticketTypes: source.ticketTypes.map(row => copyJson(row, ['name', 'ageFrom', 'ageTo', 'needsAdult', 'countsCapacity'], ids)),
    } : {}),
    ...(!option.unitRows.length && Array.isArray(source.unitRows) ? {
      unitRows: source.unitRows.map(row => copyJson(row, ['name', 'minPax', 'maxPax', 'paxIncluded', 'extraPerPerson', 'unitsPerSlot'], ids)),
    } : {}),
  };
}

function cloneRatePayload(rate: Rate, from: Date, to: Date | null, ids: Map<string, string>) {
  const source = object(rate.sourcePayload);
  const start = dateKey(from);
  const end = to ? dateKey(addDays(to, -1)) : null;
  const periods = Array.isArray(source.ratePeriods) ? source.ratePeriods.flatMap(period => {
    const row = object(period);
    if (typeof row.from !== 'string' || typeof row.to !== 'string' || row.to < start || (end && row.from > end)) return [];
    return [{
      ...copyJson(period, ['name', 'days', 'adjustmentType', 'adjustmentValue', 'ratePlanId', 'scheduleId'], ids),
      from: row.from < start ? start : row.from,
      to: end && row.to > end ? end : row.to,
    }];
  }) : [];
  return {
    ...copyJson(rate.sourcePayload, rateKeys, ids),
    ...(periods.length ? { ratePeriods: periods } : {}),
    createdFromActivityEditor: true,
  };
}

export async function currentCloneAgreement(tx: Prisma.TransactionClient, tenantId: string, now: Date): Promise<Agreement | null> {
  const due = await tx.vendorCommercialChangeRequest.findFirst({
    where: { tenantId, ...dueVendorCommercialWhere(now) },
    select: { proposedSupplierModel: true, proposedCommissionPercent: true },
  });
  if (due) return { defaultSupplierModel: due.proposedSupplierModel, defaultSupplierCommissionPercent: due.proposedCommissionPercent };
  return tx.vendorProfile.findUnique({ where: { tenantId }, select: { defaultSupplierModel: true, defaultSupplierCommissionPercent: true } });
}

export function eligibleCloneVersion(rate: Rate, product: Pick<Product, 'currency'>, plan: Pick<Plan, 'currency'>, v2: boolean, agreement: Agreement | null) {
  const payload = object(rate.sourcePayload);
  if (payload.specialTermsId || payload.specialContract || payload.agentSpecific || payload.promotional) return false;
  if (rate.currency !== product.currency || plan.currency !== product.currency || !/^[A-Z]{3}$/.test(rate.currency)) return false;
  if (!rate.supplierModel || !['NET_RATE', 'COMMISSIONABLE'].includes(rate.supplierModel) || !rate.pricingUnit ||
      !rate.bookingMode || rate.supplierBaseAmount == null || (rate.pricingUnit === PricingUnit.PER_PERSON && !rate.travellerPrices.length)) return false;
  if (!v2 && !payload.agreementPricing) return rate.supplierModel !== 'COMMISSIONABLE' || rate.supplierCommissionPercent != null;
  // The same amount represents supplier net or retail depending on the agreement. A model change requires new rates.
  if (payload.agreementPricing !== true || !validVendorPricingAgreement(agreement) || agreement!.defaultSupplierModel !== rate.supplierModel) return false;
  const restrictions = object(rate.sourcePayload);
  const caps = object(restrictions.ticketMrp) as Record<string, string>;
  const visitorPrices = Array.isArray(restrictions.visitorPrices) ? restrictions.visitorPrices as unknown as VisitorRow[] : [];
  const prices = rate.pricingUnit === PricingUnit.PER_PERSON ? rate.travellerPrices :
    [{ travellerType: 'GROUP', amount: rate.supplierBaseAmount }];
  try {
    if (visitorPrices.some(row => row.categoryMrp)) {
      if (visitorRateIssue(visitorPrices, prices.map(price => ({ travellerType: price.travellerType, amount: String(price.amount) })), caps)) return false;
    } else if (v2 && prices.some(price => {
      const cap = caps[price.travellerType];
      const visitor = visitorPrices.find(row => row.travellerType === price.travellerType);
      return (!cap && rate.supplierModel === 'NET_RATE') || (cap != null && exceedsTicketMrp(String(price.amount), cap, visitor));
    })) return false;
  } catch {
    return false;
  }
  if (rate.currency !== 'INR') return true;
  const validAmount = (amount: unknown, infant = false) => amount != null && Number.isInteger(Number(amount)) && Number(amount) >= (infant ? 0 : 1);
  const pricesValid = rate.pricingUnit === PricingUnit.PER_PERSON
    ? rate.travellerPrices.every(price => validAmount(price.amount, price.travellerType === 'INFANT'))
    : validAmount(rate.supplierBaseAmount);
  return pricesValid && (!Array.isArray(payload.visitorPrices) || payload.visitorPrices.every(price => {
    const row = object(price);
    const infant = row.travellerType === 'INFANT';
    return ['indian', 'foreign', 'saarc'].every(key => row[key] == null || validAmount(row[key], infant));
  }));
}

type ChosenVersion = { rate: Rate; from: Date; to: Date | null; id: string; priceIds: Map<string, string> };
type ChosenPlan = { plan: Plan; versions: ChosenVersion[]; from: Date };
const openEnd = new Date('9999-12-31T00:00:00Z');
type ChosenSchedule = { schedule: Schedule; from: Date; through: Date | null };
type ChosenOption = { option: Option; plans: ChosenPlan[]; schedules: ChosenSchedule[] };

function checkSlot(schedule: Schedule, key: string) {
  if (key === '*' || (key === 'DATE' && ![OperatingModel.FIXED_SLOT, OperatingModel.MULTIPLE_SLOTS].some(model => model === schedule.operatingModel))
      || schedule.slotTemplates.some(slot => slot.slotCode === key && slot.active)) return;
  throw new ConflictException({ code: 'CLONE_CALENDAR_SLOT_INVALID', message: 'A current calendar override references a missing or inactive slot.' });
}

export async function copyClonePricing(
  tx: Prisma.TransactionClient, input: {
    source: Product; selected: ProductRevision; target: Pick<Product, 'id'>; revisionId: string;
    actorId: string; moved: boolean; now: Date; ids: Map<string, string>; isProtected: (plan: Plan) => boolean;
  },
) {
  const { source, selected, target, revisionId, actorId, moved, now } = input;
  const published = selected.status === ProductRevisionStatus.PUBLISHED;
  const v2 = object(selected.sourcePayload).editorVersion === 2;
  const candidates = await tx.productVariant.findMany({
    where: { productId: source.id, archivedAt: null, status: { not: VariantStatus.ARCHIVED },
      OR: [{ revisionId: selected.id }, ...(source.currentRevisionId === selected.id ? [{ revisionId: null }] : [])] },
    include: optionInclude, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (new Set(candidates.map(row => row.variantCode)).size !== candidates.length) {
    throw new ConflictException({ code: 'CLONE_OPTIONS_AMBIGUOUS', message: 'Two source options have the same option code. Resolve them before cloning.' });
  }
  const agreement = candidates.some(option => option.ratePlans.some(plan => plan.commercialVersions.some(
    version => object(version.sourcePayload).agreementPricing === true,
  ))) ? await currentCloneAgreement(tx, source.tenantId, now) : null;
  if (!candidates.length && published && await tx.productVariant.count({
    where: { productId: source.id, archivedAt: null, status: VariantStatus.ACTIVE, revision: { status: ProductRevisionStatus.SUPERSEDED } },
  })) throw new ConflictException({ code: 'CLONE_OPTIONS_AMBIGUOUS', message: 'The published option ownership could not be verified.' });
  const specialTerms = await tx.optionSpecialTerms.findMany({
    where: { productId: source.id, status: { in: ['PENDING', 'APPROVED'] }, activityTo: { gte: cloneLocalDay(now, 'Asia/Kolkata') } },
    select: { optionCode: true },
  });
  const ids = input.ids;
  const assign = (id: string) => { ids.set(id, randomUUID()); };
  const toId = (id: string) => ids.get(id)!;
  const progress: CloneAvailabilityProgress = { jobs: [], issues: [] };
  const report = (optionId: string, code: ClonePricingIssue['code'], scheduleId?: string) => {
    if (!progress.issues.some(issue => issue.optionId === optionId && issue.code === code && issue.scheduleId === scheduleId))
      progress.issues.push({ optionId, code, ...(scheduleId ? { scheduleId } : {}) });
  };

  const chosen: ChosenOption[] = candidates.map(option => {
    assign(option.id);
    if (specialTerms.some(terms => terms.optionCode === option.variantCode)) report(toId(option.id), 'PROTECTED_RATES');
    option.ticketTypes.forEach(row => assign(row.id));
    option.unitRows.forEach(row => assign(row.id));
    const schedules = option.schedules.flatMap(schedule => {
      if (schedule.archivedAt || schedule.status === ScheduleStatus.ARCHIVED) return [];
      const { from, through } = cloneScheduleWindow(schedule, now);
      if (through && through < from) return [];
      assign(schedule.id);
      schedule.slotTemplates.forEach(slot => assign(slot.id));
      return [{ schedule, from, through }];
    });
    const plans = option.ratePlans.flatMap(plan => {
      if (plan.status !== RatePlanStatus.ACTIVE) return [];
      const timezone = option.schedules.find(schedule => schedule.ratePlanMappings.some(link => link.ratePlanId === plan.id && link.active))?.timezone;
      const today = cloneLocalDay(now, timezone ?? 'Asia/Kolkata');
      if (plan.validTo <= today) return [];
      if (plan.affiliates.length || input.isProtected(plan)) {
        report(toId(option.id), 'PROTECTED_RATES');
        return [];
      }
      const currentVersions = plan.commercialVersions.flatMap(rate => {
        if (rate.status !== CommercialVersionStatus.ACTIVE && (published || rate.status !== CommercialVersionStatus.DRAFT)) return [];
        const rateTimezone = object(rate.sourcePayload).pricingTimezone;
        const rateDay = typeof rateTimezone === 'string' ? cloneLocalDay(now, rateTimezone) : today;
        const from = maxDate(plan.validFrom, maxDate(rateDay, rate.effectiveFrom));
        const limit = rate.effectiveTo && rate.effectiveTo < plan.validTo ? rate.effectiveTo : plan.validTo;
        if (limit <= from) return [];
        return [{ rate, effectiveFrom: from, effectiveTo: limit, versionNumber: rate.versionNumber, status: rate.status }];
      });
      const versions: ChosenVersion[] = bulkRateHistory(currentVersions).flatMap(segment => {
        const rate = segment.value.rate as Rate;
        const from = segment.effectiveFrom;
        const to = segment.effectiveTo >= openEnd && !rate.effectiveTo ? null : segment.effectiveTo;
        if (!eligibleCloneVersion(rate, source, plan, v2, agreement)) {
          if (option.status === VariantStatus.ACTIVE) progress.issues.push({
            optionId: toId(option.id), code: 'AGREEMENT_REVIEW',
            rateFrom: dateKey(from), ...(to ? { rateTo: dateKey(to) } : {}),
          });
          return [];
        }
        const id = randomUUID();
        if (!ids.has(rate.id)) ids.set(rate.id, id);
        const priceIds = new Map(rate.travellerPrices.map(price => [price.id, randomUUID()]));
        for (const [priorId, priceId] of priceIds) if (!ids.has(priorId)) ids.set(priorId, priceId);
        return [{ rate, from, to, id, priceIds }];
      });
      if (!versions.length) return [];
      assign(plan.id);
      return [{ plan, versions, from: maxDate(plan.validFrom, today) }];
    });
    if (option.status === VariantStatus.ACTIVE && !plans.length) report(toId(option.id), 'RATES_REQUIRED');
    return { option, plans, schedules };
  });

  for (const { option, plans, schedules } of chosen) {
    const optionId = toId(option.id);
    const logistics = copyJson(object(option.sourcePayload).editorLogistics, ['v2', 'reportMinutes',
      ...(!moved ? ['venue', 'latitude', 'longitude', 'endVenue', 'farPickupFee', 'pickupPostalZones', 'pinRequired', 'useBasics', 'sameEnd'] : [])], ids);
    const prototype = cloneVariantPrototype(option, ids);
    await tx.productVariant.create({ data: {
      id: optionId, productId: target.id, revisionId, variantCode: option.variantCode, name: option.name, description: option.description,
      status: option.status, durationMinutes: option.durationMinutes, minPax: option.minPax, maxPax: option.maxPax,
      cutOffMinutes: option.cutOffMinutes, privateShared: option.privateShared, vehicleType: option.vehicleType,
      pickupIncluded: option.pickupIncluded, pickupType: option.pickupType, pickupInput: moved ? null : option.pickupInput,
      pickupTimings: moved ? null : option.pickupTimings, dropoffIncluded: option.dropoffIncluded,
      dropoffTimings: moved ? null : option.dropoffTimings, mealIncluded: option.mealIncluded, mealType: option.mealType,
      menu: option.menu, mealVariety: option.mealVariety, pointsOfInterest: option.pointsOfInterest,
      inclusions: option.inclusions, exclusions: option.exclusions, suitableFor: option.suitableFor,
      sourcePayload: { ...copyJson(option.sourcePayload, ['ticketTypeId', 'unitId', 'ratePlanId', 'scheduleId'], ids),
        ...((object(option.sourcePayload).editorLogistics || (moved && !option.pickupIncluded)) ? { editorLogistics: {
          ...logistics, ...(moved && !option.pickupIncluded ? { pinRequired: true } : {}),
        } } : {}),
        ...(prototype ? { prototype } : {}) },
      ticketTypes: { create: option.ticketTypes.map(row => ({
        id: toId(row.id), name: row.name, ageFrom: row.ageFrom, ageTo: row.ageTo,
        needsAdult: row.needsAdult, countsCapacity: row.countsCapacity, rank: row.rank,
      })) },
      unitRows: { create: option.unitRows.map(row => ({
        id: toId(row.id), name: row.name, minPax: row.minPax, maxPax: row.maxPax, paxIncluded: row.paxIncluded,
        extraPerPerson: row.extraPerPerson, unitsPerSlot: row.unitsPerSlot, rank: row.rank,
      })) },
    } });

    for (const { plan, versions, from } of plans) {
      const sorted = versions.sort((a, b) => dates(a.from, b.from) || a.rate.versionNumber - b.rate.versionNumber);
      await tx.ratePlan.create({ data: {
        id: toId(plan.id), variantId: optionId, ratePlanCode: plan.ratePlanCode, name: plan.name, description: plan.description,
        status: RatePlanStatus.ACTIVE, validFrom: from, validTo: plan.validTo, currency: plan.currency, unitType: plan.unitType,
        basePrice: sorted[0].rate.supplierBaseAmount!, freehold: plan.freehold, minPax: plan.minPax, maxPax: plan.maxPax,
        instantConfirmation: plan.instantConfirmation, cutOffMinutes: plan.cutOffMinutes, dateLevelCutoffTime: plan.dateLevelCutoffTime,
        adultRequired: plan.adultRequired, minAdultRequired: plan.minAdultRequired,
        sourcePayload: copyJson(plan.sourcePayload, ['createdFromActivityEditor', 'vendorEditorV2', 'variantId', 'scheduleId', 'scheduleTemplateId'], ids),
        travellerRules: { create: plan.travellerRules.map(rule => ({
          type: rule.type, displayName: rule.displayName, description: rule.description, minAge: rule.minAge, maxAge: rule.maxAge,
          minCount: rule.minCount, maxCount: rule.maxCount,
        })) },
        cancellationRules: { create: plan.cancellationRules.map(rule => ({
          minDaysBefore: rule.minDaysBefore, maxDaysBefore: rule.maxDaysBefore, chargeValue: rule.chargeValue, chargeType: rule.chargeType,
        })) },
        commercialVersions: { create: sorted.map(({ rate, from, to, id, priceIds }, index) => ({
          id, versionNumber: index + 1, status: CommercialVersionStatus.DRAFT, effectiveFrom: from, effectiveTo: to,
          supplierModel: rate.supplierModel, currency: rate.currency, pricingUnit: rate.pricingUnit, supplierBaseAmount: rate.supplierBaseAmount,
          supplierCommissionPercent: object(rate.sourcePayload).agreementPricing === true
            ? (rate.supplierModel === 'COMMISSIONABLE' ? agreement!.defaultSupplierCommissionPercent : null)
            : rate.supplierCommissionPercent,
          bookingMode: rate.bookingMode, confirmationSlaMinutes: rate.confirmationSlaMinutes, createdById: actorId,
          sourcePayload: cloneRatePayload(rate, from, to, new Map([...ids, ...priceIds, [rate.id, id]])),
          travellerPrices: { create: rate.travellerPrices.map(price => ({
            id: priceIds.get(price.id), travellerType: price.travellerType, amount: price.amount,
          })) },
        })) },
      } });
    }

    for (const { schedule, from, through } of schedules) {
      const scheduleId = toId(schedule.id);
      const links = schedule.ratePlanMappings.filter(link => link.active);
      for (const link of links) if (!option.ratePlans.some(plan => plan.id === link.ratePlanId))
        throw new ConflictException({ code: 'CLONE_RATE_MAPPING_INVALID', message: 'A source schedule is linked to a rate plan owned by a different option.' });
      const mappedPlans = links.filter(link => ids.has(link.ratePlanId));
      const hasApplicableRates = plans.some(entry => mappedPlans.some(link => link.ratePlanId === entry.plan.id) &&
        entry.versions.some(version => (!through || version.from <= through) && (!version.to || version.to > from)));
      const shouldActivate = option.status === VariantStatus.ACTIVE && schedule.status === ScheduleStatus.ACTIVE && hasApplicableRates;
      await tx.scheduleTemplate.create({ data: {
        id: scheduleId, variantId: optionId, scheduleCode: schedule.scheduleCode, name: schedule.name,
        status: schedule.status === ScheduleStatus.ACTIVE ? ScheduleStatus.INACTIVE : schedule.status,
        operatingModel: schedule.operatingModel, timezone: schedule.timezone, effectiveFrom: from, effectiveTo: schedule.effectiveTo,
        operatingDays: schedule.operatingDays, capacityUnit: schedule.capacityUnit,
        capacityUnitReviewRequired: schedule.capacityUnitReviewRequired, defaultCapacity: schedule.defaultCapacity,
        sourcePayload: copyJson(schedule.sourcePayload, scheduleKeys, ids),
        slotTemplates: { create: schedule.slotTemplates.map(slot => ({
          id: toId(slot.id), slotCode: slot.slotCode, label: slot.label, startTime: slot.startTime, endTime: slot.endTime,
          rank: slot.rank, active: slot.active, defaultCapacity: slot.defaultCapacity,
        })) },
        ratePlanMappings: { create: mappedPlans.map(link => ({ ratePlanId: toId(link.ratePlanId), active: true })) },
        resourceRequirements: { create: schedule.resourceRequirements.map((requirement, index) => ({
          resourceType: requirement.resourceType, quantity: requirement.quantity, required: requirement.required,
          requirementKey: [scheduleId, requirement.resourceType, index].join(':'),
        })) },
      } });
      const where = { scheduleTemplateId: schedule.id, serviceDate: { gte: from, ...(through ? { lte: through } : {}) } };
      const [stock, prices, exceptions] = await Promise.all([
        tx.scheduleCalendarOverride.findMany({ where }),
        tx.ratePlanCalendarPrice.findMany({ where }),
        tx.scheduleException.findMany({ where: { ...where, archivedAt: null } }),
      ]);
      if (stock.length) await tx.scheduleCalendarOverride.createMany({ data: stock.map(row => {
        checkSlot(schedule, row.slotKey);
        return { ...row, scheduleTemplateId: scheduleId };
      }) });
      const calendarPrices = prices.flatMap(row => {
        const entry = plans.find(plan => plan.plan.id === row.ratePlanId);
        if (!entry || row.serviceDate > entry.plan.validTo || !mappedPlans.some(link => link.ratePlanId === row.ratePlanId)) return [];
        const applicable = entry.versions.find(version => row.serviceDate >= version.from && (!version.to || row.serviceDate < version.to));
        if (!applicable) return [];
        checkSlot(schedule, row.slotKey);
        const values = safeJson(row.prices, ids);
        const payload = object(applicable.rate.sourcePayload);
        const caps = object(payload.ticketMrp) as Record<string, string>;
        const visitor = Array.isArray(payload.visitorPrices) ? payload.visitorPrices as unknown as VisitorRow[] : [];
        if (!values || Array.isArray(values) || typeof values !== 'object' || Object.entries(values).some(([ticket, amount]) =>
          (typeof amount !== 'string' && typeof amount !== 'number') || !/^\d+(?:\.\d{1,4})?$/.test(String(amount)) ||
          (caps[ticket] != null && exceedsTicketMrp(String(amount), caps[ticket], visitor.find(band => band.travellerType === ticket)))
        )) throw new ConflictException({ code: 'CLONE_CALENDAR_PRICE_INVALID', message: 'A current source calendar price is invalid or exceeds its ticket MRP.' });
        return [{ ...row, scheduleTemplateId: scheduleId, ratePlanId: toId(row.ratePlanId), prices: values }];
      });
      if (calendarPrices.length) await tx.ratePlanCalendarPrice.createMany({ data: calendarPrices });
      if (exceptions.length) await tx.scheduleException.createMany({ data: exceptions.map(row => {
        if (row.slotTemplateId && !schedule.slotTemplates.some(slot => slot.id === row.slotTemplateId && slot.active))
          throw new ConflictException({ code: 'CLONE_EXCEPTION_SLOT_INVALID', message: 'A current blackout references a missing or inactive slot.' });
        const slotTemplateId = row.slotTemplateId ? toId(row.slotTemplateId) : null;
        return { scheduleTemplateId: scheduleId, slotTemplateId, serviceDate: row.serviceDate, type: row.type, reason: row.reason,
          exceptionKey: [scheduleId, dateKey(row.serviceDate), slotTemplateId ?? 'ALL'].join(':') };
      }) });
      if (option.status === VariantStatus.ACTIVE && schedule.status === ScheduleStatus.ACTIVE && !shouldActivate)
        report(optionId, 'AVAILABILITY_REQUIRED', scheduleId);
      if (shouldActivate) {
        progress.jobs.push({ optionId, scheduleId, expectedVersion: 1, from: dateKey(from), through: dateKey(through ?? addDays(from, 90)) });
      }
      if (shouldActivate && schedule.resourceRequirements.some(requirement => requirement.required)) report(optionId, 'RESOURCE_REVIEW', scheduleId);
    }
    if (option.status === VariantStatus.ACTIVE && !progress.jobs.some(job => schedules.some(({ schedule }) => ids.get(schedule.id) === job.scheduleId))) {
      report(optionId, 'AVAILABILITY_REQUIRED');
    }
  }
  return progress;
}
