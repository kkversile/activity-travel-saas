import { BadRequestException } from '@nestjs/common';
import { resolveProductAddOns, type ProductAddOn } from '../common/product-add-ons';
import type { TicketAgeBand } from '../common/vendor-editor-rules';

export type PreviewLimits = {
  available: number; unit: string; min: number; max: number; adults: number;
  ages: TicketAgeBand[]; minAge?: number; maxAge?: number;
  rules: { type: string; minCount: number; maxCount: number }[];
};

export function eligibleTicket(ticket: string, limits: PreviewLimits) {
  if (ticket === 'GROUP') return true;
  const age = limits.ages.find(a => a.travellerType === ticket);
  const min = Math.max(limits.minAge ?? 0, age?.minAge ?? 0);
  const max = Math.min(limits.maxAge ?? 130, age?.maxAge ?? (ticket === 'INFANT' ? 2 : ticket === 'CHILD' ? 17 : 130));
  return min <= max && (limits.rules.length === 0 || limits.rules.some(r => r.type === ticket && r.maxCount > 0));
}

// A product may store the age restriction only on its enabled tickets.
export function previewMinimum(limits: PreviewLimits) {
  if (limits.unit !== 'PERSON') return limits.minAge;
  const enabled = limits.ages.filter(age => eligibleTicket(age.travellerType, limits));
  if (!enabled.length || enabled.some(age => age.minAge == null)) return limits.minAge;
  return Math.max(limits.minAge ?? 0, Math.min(...enabled.map(age => age.minAge!)));
}

export function previewBasket(raw: string, limits: PreviewLimits, extras: ProductAddOn[], tickets: string[], bands: readonly (string | undefined)[]) {
  const invalid = () => new BadRequestException('Check the selected tickets and extras.');
  if (typeof raw !== 'string' || raw.length > 3000) throw invalid();
  let value;
  try { value = JSON.parse(raw); } catch { throw invalid(); }
  const { counts, band, addOns } = value ?? {};
  if (!counts || typeof counts !== 'object' || Array.isArray(counts) || !bands.includes(band) ||
      !Array.isArray(addOns) || addOns.some(item => typeof item?.id !== 'string')) throw invalid();
  const pricedAddOns = resolveProductAddOns(extras, addOns);
  if (!pricedAddOns) throw invalid();
  const travellers = Object.keys(counts).map(travellerType => {
    const quantity: number = counts[travellerType];
    if (!tickets.includes(travellerType) || !Number.isInteger(quantity) || quantity < 1 || quantity > 9999) throw invalid();
    return { travellerType, quantity };
  });
  const total = travellers.reduce((sum, t) => sum + t.quantity, 0);
  const group = tickets.includes('GROUP');
  const units = group ? total : 1;
  const capacity = limits.unit === 'PERSON' ? total : units;
  let issue: string | undefined;
  if (!total || capacity > limits.available || (group && limits.unit !== 'UNIT' && units > 1))
    issue = 'Check the remaining availability for this departure.';
  else if (!group) {
    if (total < limits.min || total > limits.max) issue = 'Select ' + limits.min + ' to ' + limits.max + ' guests.';
    else if ((counts.ADULT ?? 0) < limits.adults ||
      (limits.ages.some(a => a.needsAdult && counts[a.travellerType]) && !counts.ADULT && !counts.SENIOR))
      issue = 'Include an accompanying adult.';
    else if (limits.rules.some(r => (counts[r.type] ?? 0) < r.minCount || (counts[r.type] ?? 0) > r.maxCount))
      issue = 'Check the minimum and maximum for each ticket.';
  }
  return { issue, units, travellers: group ? [] : travellers, pricedAddOns,
    visitorCategory: band?.toUpperCase() as 'INDIAN' | 'FOREIGN' | 'SAARC' | undefined };
}
