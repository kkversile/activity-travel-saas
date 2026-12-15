import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { openDatedValidity } from '../bookings/open-dated';
import { checkPlatformMargin, readPlatformMarginPolicy } from '../commercial/commercial-margin';
import { cacheQuoteReads, CommercialService } from '../commercial/commercial.service';
import { groupGuestRule, vendorGroupPricing } from '../common/vendor-group-pricing';
import { PrismaService } from '../prisma/prisma.service';

type QuoteInput = Parameters<CommercialService['evaluateInternal']>[0];
type ProductPlans = { id: string; planIds: string[]; previewOnly: boolean };
type Departure = Pick<QuoteInput, 'serviceDate' | 'activityStartsAt' | 'slotCode' | 'scheduleTemplateId'> & { sessionId?: string };
type Channel = { code: string; name: string };

const website = { code: 'VOYA_WEB', name: 'Website & App' };
const dayMs = 86_400_000;
const quoteBatch = 8;

const planInclude = {
  travellerRules: { orderBy: { type: 'asc' } },
  commercialVersions: { where: { status: 'ACTIVE' }, select: { effectiveFrom: true, effectiveTo: true, sourcePayload: true } },
  variant: { select: { unitRows: { orderBy: { rank: 'asc' }, take: 1, select: { minPax: true, maxPax: true } } } },
} satisfies Prisma.RatePlanInclude;

type Plan = Prisma.RatePlanGetPayload<{ include: typeof planInclude }>;

export type AdminProductQuote = {
  currency: string;
  amount: number;
  marginPercent: number | null;
  marginGuardrail?: Pick<ReturnType<typeof checkPlatformMargin>, 'minimumPercent' | 'status'>;
  ratePlanId: string;
  ratePlanName: string;
  channel: Channel;
  serviceDate: string;
  departureTime: string | null;
  slotCode: string | null;
  sessionId: string | null;
  scheduleTemplateId: string | null;
  openDated: boolean;
  preview: boolean;
  travellers: QuoteInput['travellers'];
  units: number;
};

function minimumParty(plan: Plan): QuoteInput['travellers'] | null {
  const group = vendorGroupPricing(plan);
  const minPax = Math.max(1, group?.minPax ?? plan.minPax);
  const maxPax = group?.maxPax ?? plan.maxPax;
  const minAdults = Math.max(Number(plan.adultRequired), plan.minAdultRequired);
  const rules = plan.travellerRules.length ? plan.travellerRules : [groupGuestRule];
  if (minAdults && !rules.some(rule => rule.type === 'ADULT')) return null;
  const party = rules.map(rule => ({
    travellerType: rule.type,
    quantity: Math.max(rule.minCount, rule.type === 'ADULT' ? minAdults : 0),
    max: rule.maxCount,
  }));
  const required = party.reduce((total, guest) => total + guest.quantity, 0);
  if (required > maxPax || minPax > maxPax || party.some(guest => guest.quantity > guest.max)) return null;
  let missing = Math.max(0, minPax - required);
  for (const guest of party) {
    const additional = Math.min(missing, guest.max - guest.quantity);
    guest.quantity += additional;
    missing -= additional;
  }
  return missing ? null : party.flatMap(({ travellerType, quantity }) => quantity ? [{ travellerType, quantity }] : []);
}

function nextRateDates(plan: Plan, today: Date) {
  const dates = new Map<string, { serviceDate: Date; openDated: boolean }>();
  for (const version of plan.commercialVersions) {
    const start = Math.max(today.getTime(), plan.validFrom.getTime(), version.effectiveFrom.getTime());
    const end = Math.min(plan.validTo.getTime(), version.effectiveTo?.getTime() ?? Infinity);
    const day = Math.ceil(start / dayMs) * dayMs;
    const payload = version.sourcePayload as { pricingDays?: string[]; pricingSlotCodes?: string[]; availabilityBookingType?: string } | null;
    const openDated = openDatedValidity(version.sourcePayload) != null;
    if (!openDated && (payload?.availabilityBookingType === 'OPEN' || payload?.pricingSlotCodes?.length)) continue;
    const attempts = !openDated && payload?.pricingDays?.length ? 7 : 1;
    for (let offset = 0; offset < attempts && day + offset * dayMs < end; offset++) {
      const serviceDate = new Date(day + offset * dayMs);
      dates.set(serviceDate.toISOString() + openDated, { serviceDate, openDated });
    }
  }
  return [...dates.values()].sort((a, b) => a.serviceDate.getTime() - b.serviceDate.getTime() || Number(a.openDated) - Number(b.openDated));
}

function quotePriority(quote: AdminProductQuote) {
  return Number(quote.preview) * 2 + Number(quote.channel.code !== website.code);
}

export async function readAdminProductQuotes(db: PrismaService, commercial: CommercialService, products: ProductPlans[], includeMargin: boolean, now = new Date()) {
  const result = new Map<string, AdminProductQuote[]>();
  const planIds = products.flatMap(product => product.planIds);
  if (!planIds.length) return result;

  const today = new Date(now.toISOString().slice(0, 10));
  const [plans, channels, departures, marginPolicy] = await Promise.all([
    db.ratePlan.findMany({ where: { id: { in: planIds }, status: 'ACTIVE', validTo: { gt: today } }, include: planInclude, orderBy: { id: 'asc' } }),
    db.$queryRaw<Array<Channel & { planId: string }>>`
      SELECT r."ratePlanId" AS "planId", c.code, c.name
      FROM "RatePlanChannelMapping" r
      JOIN "RatePlan" p ON p.id = r."ratePlanId"
      JOIN "ProductVariant" v ON v.id = p."variantId"
      JOIN "DistributionChannel" c ON c.id = r."channelId" AND c.active
      JOIN "ProductChannelMapping" pc ON pc."channelId" = c.id AND pc."productId" = v."productId" AND pc.status = 'ACTIVE'
      JOIN "VariantChannelMapping" vc ON vc."channelId" = c.id AND vc."variantId" = v.id AND vc.status = 'ACTIVE'
      WHERE r."ratePlanId" IN (${Prisma.join(planIds)}) AND r.status = 'ACTIVE' AND r.enabled
      ORDER BY r."ratePlanId", CASE c.code WHEN 'VOYA_WEB' THEN 0 WHEN 'VOYA_AGENT' THEN 1 ELSE 2 END, c.code`,
    db.$queryRaw<Array<Departure & { planId: string }>>`
      SELECT p.id AS "planId", departure.* FROM "RatePlan" p
      CROSS JOIN LATERAL (
        SELECT s.id AS "sessionId", s."serviceDate", s."startsAt" AS "activityStartsAt", s."scheduleTemplateId",
          COALESCE(slot."slotCode", s."sessionKey") AS "slotCode"
        FROM "RatePlanSchedule" m
        JOIN "ScheduleTemplate" t ON t.id = m."scheduleTemplateId" AND t."variantId" = p."variantId"
        JOIN "ServiceSession" s ON s."scheduleTemplateId" = t.id
        LEFT JOIN "ScheduleSlotTemplate" slot ON slot.id = s."slotTemplateId"
        WHERE m."ratePlanId" = p.id AND m.active AND t.status = 'ACTIVE' AND t."archivedAt" IS NULL
          AND s.status = 'OPEN' AND s."archivedAt" IS NULL
          AND (slot.id IS NULL OR (slot.active AND slot."archivedAt" IS NULL))
          AND s."serviceDate" >= GREATEST(${today}::date, p."validFrom", t."effectiveFrom")
          AND s."serviceDate" < p."validTo" AND (t."effectiveTo" IS NULL OR s."serviceDate" < t."effectiveTo")
          AND (s."startsAt" IS NULL OR s."startsAt" >= ${now})
          AND EXISTS (SELECT 1 FROM "RatePlanCommercialVersion" v WHERE v."ratePlanId" = p.id AND v.status = 'ACTIVE'
            AND v."effectiveFrom" <= s."serviceDate" AND (v."effectiveTo" IS NULL OR v."effectiveTo" > s."serviceDate"))
        ORDER BY s."serviceDate", s."localStartTime", s.id
        LIMIT 8
      ) departure
      WHERE p.id IN (${Prisma.join(planIds)})
      ORDER BY p.id, departure."serviceDate", departure."activityStartsAt", departure."slotCode", departure."scheduleTemplateId"`,
    includeMargin ? readPlatformMarginPolicy(db) : null,
  ]);

  const channelsByPlan = new Map<string, Channel[]>();
  for (const { planId, code, name } of channels) {
    const existing = channelsByPlan.get(planId) ?? [];
    existing.push({ code, name });
    channelsByPlan.set(planId, existing);
  }
  const departuresByPlan = new Map<string, Departure[]>();
  for (const { planId, ...departure } of departures) {
    const existing = departuresByPlan.get(planId) ?? [];
    existing.push(departure);
    departuresByPlan.set(planId, existing);
  }
  const read = cacheQuoteReads();
  const quotesByPlan = new Map<string, AdminProductQuote>();

  async function quotePlan(plan: Plan) {
    const party = minimumParty(plan);
    if (!party) return;
    const travellers = party;
    const mappedChannels = channelsByPlan.get(plan.id);
    async function price(channel: Channel, { sessionId, ...departure }: Departure, openDated: boolean, preview: boolean) {
      try {
        const quote = await commercial.evaluateInternal({ ...departure, ratePlanId: plan.id, channel: channel.code,
          agentFacingRequired: false, openDated, travellers, units: 1 }, db, read);
        const amount = Number(quote.finalAmount);
        if (!quote.ready || !Number.isFinite(amount) || amount < 0) return false;
        const margin = marginPolicy && channel.code !== 'VENDOR_WEBSITE' ? checkPlatformMargin({ finalAmount: quote.finalAmount,
          voyaRevenue: quote.voya?.revenue, agentCommission: quote.agent?.commission,
          voyaPromotionFunding: quote.promotionFundingBreakdown?.VOYA, channelCode: channel.code }, marginPolicy) : null;
        quotesByPlan.set(plan.id, { currency: quote.currency, amount, marginPercent: margin?.netPercent ?? null,
          ...(margin && { marginGuardrail: { minimumPercent: margin.minimumPercent, status: margin.status } }),
          ratePlanId: plan.id, ratePlanName: plan.name,
          channel, serviceDate: departure.serviceDate.toISOString().slice(0, 10), departureTime: departure.activityStartsAt?.toISOString() ?? null,
          slotCode: departure.slotCode ?? null, sessionId: sessionId ?? null, scheduleTemplateId: departure.scheduleTemplateId ?? null,
          openDated, preview: preview || !mappedChannels, travellers, units: 1 });
        return true;
      } catch (error) {
        if (!(error instanceof ConflictException || error instanceof NotFoundException)) throw error;
        return false;
      }
    }
    const possibleDays = nextRateDates(plan, today);
    for (const channel of mappedChannels ?? [website]) {
      for (const departure of departuresByPlan.get(plan.id) ?? []) {
        if (await price(channel, departure, false, false)) return;
      }
      for (const { serviceDate, openDated } of possibleDays) {
        if (await price(channel, { serviceDate }, openDated, true)) return;
      }
    }
  }

  for (let offset = 0; offset < plans.length; offset += quoteBatch) {
    await Promise.all(plans.slice(offset, offset + quoteBatch).map(quotePlan));
  }
  for (const product of products) {
    const quotes = product.planIds.flatMap(id => quotesByPlan.get(id) ?? []);
    quotes.sort((a, b) => quotePriority(a) - quotePriority(b) || a.amount - b.amount || a.ratePlanId.localeCompare(b.ratePlanId));
    const currencies = new Map<string, AdminProductQuote>();
    for (const quote of quotes) if (!currencies.has(quote.currency)) currencies.set(quote.currency, quote);
    result.set(product.id, [...currencies.values()].sort((a, b) => a.currency.localeCompare(b.currency))
      .map(quote => product.previewOnly ? { ...quote, preview: true } : quote));
  }
  return result;
}
