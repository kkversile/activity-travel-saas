import type { RatePlanCommercialVersion, RatePlanTravellerPrice } from '@prisma/client';

type RateAuditVersion = Pick<RatePlanCommercialVersion, 'effectiveFrom' | 'effectiveTo' | 'supplierModel' | 'currency' |
  'pricingUnit' | 'supplierBaseAmount' | 'supplierCommissionPercent' | 'bookingMode' |
  'confirmationSlaMinutes' | 'sourcePayload'> & {
  travellerPrices: Pick<RatePlanTravellerPrice, 'travellerType' | 'amount'>[];
};

const ticketTypes = new Set(['ADULT', 'CHILD', 'SENIOR', 'YOUTH', 'INFANT', 'GROUP']);
const date = (value: Date | null) => value == null ? null : new Date(value).toISOString().replace(/T00:00:00\.000Z$/, '');

export function rateAuditValues(version: RateAuditVersion) {
  const amount = (value: string | number | { toString(): string }) => `${version.currency} ${value.toString()}`;
  const tickets: Record<string, string> = {};
  for (const row of version.travellerPrices ?? []) {
    tickets[row.travellerType.toLowerCase() + 'TicketPrice'] = amount(row.amount);
  }
  const source = version.sourcePayload;
  if (source && typeof source === 'object' && !Array.isArray(source) && Array.isArray(source.visitorPrices)) {
    for (const row of source.visitorPrices) {
      if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.travellerType !== 'string' || !ticketTypes.has(row.travellerType)) continue;
      for (const [key, label] of [['indian', 'IndianVisitorPrice'], ['foreign', 'ForeignVisitorPrice'], ['saarc', 'SaarcVisitorPrice']] as const) {
        const value = row[key];
        if ((typeof value === 'string' || typeof value === 'number') && /^\d+(?:\.\d+)?$/.test(String(value))) {
          tickets[row.travellerType.toLowerCase() + label] = amount(value);
        }
      }
    }
  }
  return {
    ...Object.fromEntries(Object.entries(tickets).sort(([a], [b]) => a.localeCompare(b))),
    ...(version.pricingUnit !== 'PER_PERSON' && version.supplierBaseAmount != null && { supplierBaseAmount: amount(version.supplierBaseAmount) }),
    supplierModel: version.supplierModel ?? null,
    pricingUnit: version.pricingUnit ?? null,
    supplierCommissionPercent: version.supplierCommissionPercent?.toString() ?? null,
    bookingMode: version.bookingMode ?? null,
    confirmationSlaMinutes: version.confirmationSlaMinutes ?? null,
    effectiveFrom: date(version.effectiveFrom),
    effectiveToExclusive: date(version.effectiveTo),
  };
}

export function rateActivationAudit(next: RateAuditVersion, previous: RateAuditVersion[]) {
  if (previous.length <= 1) {
    return { beforeState: previous[0] && rateAuditValues(previous[0]), afterState: rateAuditValues(next) };
  }
  return {
    beforeState: { rateWindows: [...previous].sort((a, b) => +a.effectiveFrom - +b.effectiveFrom).map(rateAuditValues) },
    afterState: { rateWindows: [rateAuditValues(next)] },
  };
}
