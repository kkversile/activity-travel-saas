import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, TravellerType } from '@prisma/client';
import { cacheQuoteReads, CommercialService } from '../commercial/commercial.service';
import { roundCurrency } from '../commercial/commercial-calculator.service';
import { productionBookingSql } from '../common/booking-reporting';
import { PickupOption, pickupOptions } from '../common/pickup-options';
import { PrismaService } from '../prisma/prisma.service';

type Boost = { id: string; ratePlanId: string; vendorId: string; from: string; to?: string; weekdays: string[]; effectiveTo: Date | null };
type Scenario = {
  day: string;
  startsAt: string | null;
  agentId: string | null;
  channel: string;
  slotCode: string | null;
  scheduleId: string | null;
  units: number | null;
  travellers: Partial<Record<TravellerType, number>> | null;
  visitorCategory: 'INDIAN' | 'FOREIGN' | 'SAARC' | null;
  visitorVerified: boolean | null;
  pickup: PickupOption | null;
  addOns: { id: string; quantity: number }[] | null;
};
type HistoryRow = { scenario: Scenario; bookingCount: number; totalBookings: number };
type Estimate = { pricedBookings: number; totals: { currency: string; amount: string }[] };

const dayMs = 86_400_000;
const comparisonOffset = 52 * 7 * dayMs;
const isoDay = (date: number) => new Date(date).toISOString().slice(0, 10);
const weekdayCodes = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const quoteLimit = 200;
const quoteBatch = 8;

function comparisonPeriod(boost: Boost, now: Date) {
  const today = Date.parse(isoDay(now.getTime()));
  const from = Date.parse(boost.from);
  const first = boost.to ? from : Math.max(from, today);
  const last = boost.to ? Date.parse(boost.to) : first + 29 * dayMs;
  const lastVersionDay = boost.effectiveTo ? Date.parse(isoDay(boost.effectiveTo.getTime() - 1)) : Infinity;
  // Only compare with activity dates that have already finished.
  const pastFirst = first - comparisonOffset;
  const pastLast = Math.min(last, lastVersionDay, today + comparisonOffset - dayMs) - comparisonOffset;
  return pastFirst <= pastLast ? { from: isoDay(pastFirst), to: isoDay(pastLast) } : null;
}

export async function readCommissionBoostHistory(db: PrismaService, commercial: CommercialService, boost: Boost,
  canViewRevenue: boolean, now: Date) {
  const period = comparisonPeriod(boost, now);
  const empty: Estimate = { pricedBookings: 0, totals: [] };
  if (!period) return { period, bookingCount: 0, estimate: canViewRevenue ? empty : null };

  const weekdayNumbers = weekdayCodes.flatMap((code, index) => boost.weekdays.includes(code) ? [index] : []);
  const weekdayFilter = !boost.weekdays.length ? Prisma.empty : weekdayNumbers.length
    ? Prisma.sql`AND EXTRACT(DOW FROM b."serviceDate") IN (${Prisma.join(weekdayNumbers)})` : Prisma.sql`AND FALSE`;
  const where = Prisma.sql`
    b."vendorTenantId" = ${boost.vendorId} AND b."ratePlanId" = ${boost.ratePlanId}
    AND b."serviceDate" BETWEEN ${period.from}::date AND ${period.to}::date ${weekdayFilter}
    AND b.status IN ('CONFIRMED', 'FULFILLED', 'REDEEMED', 'COMPLETED')
    AND b."openValidFrom" IS NULL AND ${productionBookingSql}`;
  if (!canViewRevenue) {
    const [count] = await db.$queryRaw<{ bookingCount: number }[]>`
      SELECT count(*)::int AS "bookingCount" FROM "Booking" b WHERE ${where}`;
    return { period, bookingCount: count.bookingCount, estimate: null };
  }

  // Group bookings with the same inputs so a busy departure needs only one quote.
  const rows = await db.$queryRaw<HistoryRow[]>`
    WITH history AS (
      SELECT jsonb_build_object(
        'day', b."serviceDate", 'startsAt', departure."startsAt" AT TIME ZONE 'UTC',
        'agentId', b."agentTenantId", 'channel', coalesce(e."calculationInputs"->>'channel', channel.code, b.channel),
        'slotCode', coalesce(slot."slotCode", departure."sessionKey"), 'scheduleId', departure."scheduleTemplateId", 'units', b.units,
        'travellers', CASE WHEN b."paxBreakdown" <> '{}'::jsonb THEN b."paxBreakdown" ELSE (
          SELECT jsonb_object_agg(traveller."travellerType", traveller.quantity) FROM (
            SELECT "travellerType", sum(quantity)::int AS quantity FROM "BookingTraveller" WHERE "bookingId" = b.id GROUP BY "travellerType"
          ) traveller
        ) END,
        'visitorCategory', e."calculationInputs"->'visitorCategory', 'visitorVerified', e."calculationInputs"->'visitorEligibilityVerified',
        'pickup', e."calculationInputs"->'pickupOption', 'addOns', (
          SELECT jsonb_agg(jsonb_build_object('id', item->'id', 'quantity', item->'quantity') ORDER BY item->>'id')
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(e."calculationInputs"->'pricedAddOns') = 'array'
            THEN e."calculationInputs"->'pricedAddOns' ELSE '[]'::jsonb END) AS item
          WHERE item->>'id' <> 'distant-pickup'
        )
      ) AS scenario
      FROM "Booking" b
      LEFT JOIN "BookingEconomicsSnapshot" e ON e."bookingId" = b.id
      LEFT JOIN "DistributionChannel" channel ON channel.id = b."distributionChannelId"
      LEFT JOIN "ServiceSession" departure ON departure.id = b."sessionId"
      LEFT JOIN "ScheduleSlotTemplate" slot ON slot.id = departure."slotTemplateId"
      WHERE ${where}
    ), grouped AS (
      SELECT scenario, count(*)::int AS "bookingCount" FROM history GROUP BY scenario
    )
    SELECT scenario, "bookingCount", (sum("bookingCount") OVER ())::int AS "totalBookings" FROM grouped
    ORDER BY "bookingCount" DESC, scenario
    LIMIT ${quoteLimit}`;

  const read = cacheQuoteReads();
  const totals = new Map<string, Prisma.Decimal>();
  let pricedBookings = 0;
  async function price({ scenario, bookingCount }: HistoryRow) {
    const serviceDate = new Date(Date.parse(scenario.day) + comparisonOffset);
    const activityStartsAt = scenario.startsAt ? new Date(Date.parse(scenario.startsAt) + comparisonOffset) : undefined;
    const travellers = Object.values(TravellerType).flatMap(travellerType => {
      const quantity = scenario.travellers?.[travellerType];
      return typeof quantity === 'number' && Number.isInteger(quantity) && quantity > 0 ? [{ travellerType, quantity }] : [];
    });
    try {
      const quote = await commercial.evaluateInternal({
        ratePlanId: boost.ratePlanId, serviceDate, activityStartsAt, openDated: false,
        channel: scenario.channel, agentTenantId: scenario.agentId ?? undefined,
        agentFacingRequired: scenario.channel === 'VOYA_AGENT' || Boolean(scenario.agentId),
        units: scenario.units ?? 1, travellers, slotCode: scenario.slotCode ?? undefined, scheduleTemplateId: scenario.scheduleId ?? undefined,
        visitorCategory: scenario.visitorCategory ?? undefined, visitorEligibilityVerified: scenario.visitorVerified === true,
        pickupOption: scenario.pickup && pickupOptions.includes(scenario.pickup) ? scenario.pickup : undefined,
        addOns: scenario.addOns ?? undefined,
      }, db, read, { commissionBoost: { versionId: boost.id, expectedBookings: bookingCount } });
      const estimate = 'commissionBoostEstimate' in quote ? quote.commissionBoostEstimate : undefined;
      if (estimate?.status === 'READY' && estimate.total !== undefined) {
        const total = totals.get(estimate.currency) ?? new Prisma.Decimal(0);
        totals.set(estimate.currency, total.plus(estimate.total));
        pricedBookings += bookingCount;
      }
    } catch (error) {
      if (!(error instanceof ConflictException || error instanceof NotFoundException)) throw error;
    }
  }
  for (let offset = 0; offset < rows.length; offset += quoteBatch) {
    await Promise.all(rows.slice(offset, offset + quoteBatch).map(price));
  }
  const estimate: Estimate = { pricedBookings, totals: Array.from(totals, ([currency, amount]) => ({
    currency, amount: roundCurrency(amount).toFixed(2),
  })).sort((left, right) => left.currency.localeCompare(right.currency)) };
  return { period, bookingCount: rows[0]?.totalBookings ?? 0, estimate };
}
