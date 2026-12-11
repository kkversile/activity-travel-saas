import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Input = { serviceDate: Date; scheduleTemplateId?: string; slotCode?: string };
const weekdays = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export function minimumMrpForOverride(
  amount: string,
  model: string | null,
  visitor?: { indian: string; foreign: string; saarc?: string },
) {
  const price = new Prisma.Decimal(amount);
  const scale = visitor && new Prisma.Decimal(visitor.indian).gt(0) ? price.div(visitor.indian) : null;
  const band = (value?: string) => value == null ? new Prisma.Decimal(0) : (scale ? scale.times(value).toDecimalPlaces(2) : new Prisma.Decimal(value));
  return Prisma.Decimal.max(price, band(visitor?.foreign), band(visitor?.saarc)).times(model === 'NET_RATE' ? 1.05 : 1);
}

export async function applyDateRateTerms(db: PrismaService | Prisma.TransactionClient, ratePlanId: string, version: any, input: Input) {
  const serviceDate = new Date(input.serviceDate.toISOString().slice(0, 10) + 'T00:00:00Z');
  const override = input.scheduleTemplateId ? await db.ratePlanCalendarPrice.findMany({
    where: { ratePlanId, scheduleTemplateId: input.scheduleTemplateId, serviceDate, slotKey: { in: ['*', input.slotCode || 'DATE'] } },
  }) : [];
  const asPrices = (key: string) => (override.find(item => item.slotKey === key)?.prices ?? {}) as Record<string, string>;
  const prices = { ...asPrices('*'), ...asPrices(input.slotCode || 'DATE') };
  const payload = version.sourcePayload || {};
  const boost = payload.commissionBoost;
  const date = serviceDate.toISOString().slice(0, 10);
  const agreement = Number(version.supplierCommissionPercent);
  const boosted = version.supplierModel === 'COMMISSIONABLE' && Number(boost?.percent) > agreement && Number(boost.percent) <= 40 &&
    (!boost.from || (boost.from <= date && date <= boost.to && boost.weekdays?.includes(weekdays[serviceDate.getUTCDay()])));
  const changed = Object.keys(prices).length > 0;
  if (!changed && !boosted) return { version, trace: null };
  const visitorPrices = (payload.visitorPrices || []).map((row: any) => {
    const amount = prices[row.travellerType];
    if (amount === undefined) return row;
    const factor = Number(row.indian) > 0 ? new Prisma.Decimal(amount).div(row.indian) : null;
    return { ...row, indian: amount, ...(factor ? {
      foreign: factor.times(row.foreign).toFixed(2),
      ...(row.saarc != null ? { saarc: factor.times(row.saarc).toFixed(2) } : {}),
    } : {}) };
  });
  return {
    version: {
      ...version,
      ...(boosted ? { supplierCommissionPercent: boost.percent, agreementCommissionBeforeBoost: agreement } : {}),
      ...(changed ? {
        supplierBaseAmount: prices.GROUP ?? version.supplierBaseAmount,
        travellerPrices: (version.travellerPrices || []).map((row: any) => ({ ...row, amount: prices[row.travellerType] ?? row.amount })),
        sourcePayload: { ...payload, visitorPrices, ratePeriods: [] },
      } : {}),
    },
    trace: { ...(boosted ? { commissionBoost: { agreementPercent: agreement, ...boost } } : {}), ...(changed ? { calendarPrices: prices } : {}) },
  };
}
