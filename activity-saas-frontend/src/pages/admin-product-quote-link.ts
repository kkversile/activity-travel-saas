export const quoteTravellerLabels = {
  ADULT: 'Adults', CHILD: 'Children', SENIOR: 'Seniors', YOUTH: 'Youth', INFANT: 'Infants', GROUP: 'Groups',
};
export type QuoteTravellerType = keyof typeof quoteTravellerLabels;

export type ProductQuoteContext = {
  ratePlanId: string;
  channel: string;
  serviceDate: string;
  slotCode?: string | null;
  sessionId?: string | null;
  openDated: boolean;
  units: number;
  travellers: Array<{ travellerType: QuoteTravellerType; quantity: number }>;
};

export function productQuoteHref(quote: ProductQuoteContext) {
  return import.meta.env.BASE_URL + 'admin/commercial?' + new URLSearchParams({ quote: JSON.stringify(quote) });
}

export function readProductQuoteContext(search: string): ProductQuoteContext | undefined {
  const value = new URLSearchParams(search).get('quote');
  if (!value || value.length > 2000) return;
  try {
    const quote: ProductQuoteContext = JSON.parse(value);
    if (!quote || typeof quote.ratePlanId !== 'string' || !quote.ratePlanId.trim() || quote.ratePlanId.length > 120 ||
      typeof quote.channel !== 'string' || !quote.channel.trim() || quote.channel.length > 120 ||
      typeof quote.serviceDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(quote.serviceDate) ||
      new Date(quote.serviceDate + 'T00:00:00Z').toISOString().slice(0, 10) !== quote.serviceDate ||
      typeof quote.openDated !== 'boolean' || !Number.isInteger(quote.units) || quote.units < 1 ||
      (quote.slotCode != null && (typeof quote.slotCode !== 'string' || quote.slotCode.length > 200)) ||
      (quote.sessionId != null && (typeof quote.sessionId !== 'string' || !quote.sessionId.trim() || quote.sessionId.length > 120 || quote.openDated)) ||
      !Array.isArray(quote.travellers) || !quote.travellers.length ||
      !quote.travellers.every(row => row && Object.hasOwn(quoteTravellerLabels, row.travellerType) &&
        Number.isInteger(row.quantity) && row.quantity > 0) ||
      new Set(quote.travellers.map(row => row.travellerType)).size !== quote.travellers.length) return;
    return quote;
  } catch {
    return;
  }
}
