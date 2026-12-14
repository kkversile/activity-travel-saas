import { dateOnly, iso, remaining, slotEdit, type Calendar, type Draft, type Session } from '../components/product-wizard/vendorCalendar';

export type Plan = { id: string; code: string; option: string; name: string; schedule: {
  id: string; scheduleCode: string; defaultCapacity: number | null; effectiveFrom: string; timezone: string;
  slotTemplates: { slotCode: string; defaultCapacity: number | null }[];
} };
export type Product = { id: string; name: string; code: string; plans: Plan[] };
export type Entry = { plan: Plan; calendar: Calendar; row: Session };
export const planKey = (p: Plan) => p.id + '|' + p.schedule.id;
export const pathFor = (product: Product, p: Plan) => '/products/' + product.id + '/rate-plans/' + p.id + '/calendar/' + p.schedule.id;
export const monthOf = (date: string) => date.slice(0, 7);
export function monthDays(month: string, offset = 0) {
  const first = new Date(month + '-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth() + offset);
  const last = new Date(first);
  last.setUTCMonth(first.getUTCMonth() + 1, 0);
  return Array.from({ length: last.getUTCDate() }, (_, index) => iso(new Date(+first + index * 86400000)));
}

export function daySummary(entries: Entry[]) {
  const unique = [...new Map(entries.map(entry => [entry.plan.schedule.id + '|' + entry.row.sessionKey, entry])).values()];
  const open = unique.filter(({ row }) => row.status === 'OPEN');
  const left = open.reduce((n, entry) => n + remaining(entry.row), 0);
  const mixed = new Set(open.map(e => e.calendar.capacityUnit)).size > 1;
  const status = !unique.length ? 'No slots' : !open.length ? unique.every(e => e.row.status === 'BLACKOUT') ? 'Blackout' : 'Closed'
    : !left ? 'Full' : mixed ? 'Open' : left + ' left';
  return { status, count: open.length };
}

export function details({ row, plan, calendar }: Entry) {
  const date = dateOnly(row.serviceDate);
  const version = calendar.versions?.find(v => v.status === 'ACTIVE' && dateOnly(v.effectiveFrom) <= date &&
    (!v.effectiveTo || date < dateOnly(v.effectiveTo)));
  const base: Record<string, string> = !version ? {} : version.pricingUnit === 'PER_PERSON'
    ? Object.fromEntries(version.travellerPrices.map(t => [t.travellerType, t.amount]))
    : version.supplierBaseAmount != null ? { GROUP: version.supplierBaseAmount } : {};
  const prices = (key: string) => calendar.prices.find(p => dateOnly(p.serviceDate) === date && p.slotKey === key)?.prices;
  const stock = (key: string) => calendar.stock.find(p => dateOnly(p.serviceDate) === date && p.slotKey === key);
  const normal = stock('*')?.capacity ?? plan.schedule.slotTemplates.find(s => s.slotCode === row.sessionKey)?.defaultCapacity
    ?? plan.schedule.defaultCapacity ?? undefined;
  const inherited = { ...base, ...prices('*') };
  const actual = { ...inherited, ...prices(row.sessionKey) };
  return { date, base, inherited, normal, actual, basis: version?.pricingUnit,
    wholeDay: stock('*')?.closed, closed: stock(row.sessionKey)?.closed,
    changed: !!(stock(row.sessionKey) || prices(row.sessionKey)) };
}

export function editFor(entry: Entry, draft: Draft) {
  const { date, base, inherited, actual, normal } = details(entry);
  const prices = { ...draft.prices };
  if (prices.ADULT && Number(actual.ADULT) > 0) {
    for (const key of Object.keys(base)) {
      if (prices[key] == null) prices[key] = String(Math.round(Number(actual[key]) * Number(prices.ADULT) / Number(actual.ADULT) * 100) / 100);
    }
  }
  return slotEdit(date, entry.row.sessionKey, { ...draft, prices }, Object.keys(base), base, inherited, normal);
}
