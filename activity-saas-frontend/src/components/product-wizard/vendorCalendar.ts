import type { Offer } from './VendorRatePlanV2';

export type Schedule = NonNullable<Offer['schedules']>[number];
export type Stock = { serviceDate: string; slotKey: string; capacity: number | null; closed: boolean };
export type Price = { serviceDate: string; slotKey: string; prices: Record<string, string> };
export type Session = {
  serviceDate: string; sessionKey: string; localStartTime?: string; localEndTime?: string; status: string;
  inventoryState?: { totalCapacity: number; blockedCapacity: number; heldCapacity: number; confirmedCapacity: number };
};
export type Version = { effectiveFrom: string; effectiveTo?: string | null; pricingUnit: string; supplierBaseAmount?: string;
  travellerPrices: { travellerType: string; amount: string }[] };
export type Calendar = { sessions: Session[]; stock: Stock[]; prices: Price[]; versions?: Version[]; operatingDays?: string[]; effectiveFrom?: string; effectiveTo?: string | null;
  capacityUnit?: 'PERSON' | 'BOOKING' | 'UNIT'; scheduleVersion?: number; canEditSellingPeriod?: boolean; exclusiveEnd?: boolean };
export type Draft = { prices?: Record<string, string>; capacity?: string; open?: boolean; percent?: number };
export type Edit = { date: string; slot?: string; prices?: Record<string, string>; pricePatch?: Record<string, string | null>; capacity?: number | null; closed?: boolean };

export const iso = (day: Date) => day.toISOString().slice(0, 10);
export const dateOnly = (value: string) => value.slice(0, 10);
export const inclusiveEnd = (value: string) => iso(new Date(Date.parse(dateOnly(value)) - 86400000));
const fullDate = new Intl.DateTimeFormat('en-IN', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const shortDate = new Intl.DateTimeFormat('en-IN', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const dayName = (value: string) => fullDate.format(new Date(value + 'T00:00:00Z'));
export const dateLabel = (value: string) => shortDate.format(new Date(value + 'T00:00:00Z'));
export const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const ticketTitle = (key: string, basis?: string) => key === 'GROUP'
  ? basis === 'PER_UNIT' ? 'Unit' : basis ? 'Group' : 'Base'
  : key[0] + key.slice(1).toLowerCase();
export const slotTitle = (row: Session) => row.sessionKey === 'DATE' ? 'Day' : [row.localStartTime, row.localEndTime].filter(Boolean).join('–') || row.sessionKey;
export const remaining = (row: Session) => {
  const stock = row.inventoryState;
  return row.status === 'OPEN' && stock ? Math.max(0, stock.totalCapacity - stock.heldCapacity - stock.confirmedCapacity - stock.blockedCapacity) : 0;
};

export function dateRanges(keys: string[]) {
  const ranges: { start: string; end: string }[] = [];
  for (const key of [...new Set(keys)].sort()) {
    const last = ranges.at(-1);
    if (last && Date.parse(key) - Date.parse(last.end) === 86400000) last.end = key;
    else ranges.push({ start: key, end: key });
  }
  return ranges.map(({ start, end }) => start === end ? dateLabel(start) : dateLabel(start) + ' – ' + dateLabel(end)).join(' · ');
}

export function commonValue(values: (string | number | undefined)[]) {
  const first = values[0];
  return first != null && values.every(value => value != null && Number(value) === Number(first)) ? String(first) : '';
}

export function priceAfterPercent(base: string, percent: number) {
  // Each fill starts from the normal ticket rate, even after a previous fill or a date override.
  return percent === 0 ? base : String(Math.round(Number(base) * (100 + percent) / 100));
}

export function priceForInput(row: Draft | undefined, ticket: string, base: string) {
  return row?.prices?.[ticket] ?? (row?.percent == null ? undefined : priceAfterPercent(base, row.percent));
}

// Send only fields the vendor touched. Clearing a field or matching the inherited value
// removes its override, preserving unrelated prices and inventory on each date.
export function slotEdit(date: string, slot: string, row: Draft, tickets: string[], base: Record<string, string>,
  inherited: Record<string, string>, defaultCapacity?: number): Edit | undefined {
  const edit: Edit = { date, slot };
  const patch: Record<string, string | null> = {};
  for (const ticket of tickets) {
    const amount = priceForInput(row, ticket, base[ticket]);
    if (amount !== undefined) patch[ticket] = amount === '' || Number(amount) === Number(inherited[ticket]) ? null : amount;
  }
  if (Object.keys(patch).length) edit.pricePatch = patch;
  if (row.capacity !== undefined) edit.capacity = row.capacity === '' || Number(row.capacity) === defaultCapacity ? null : Number(row.capacity);
  if (row.open !== undefined) edit.closed = !row.open;
  return edit.pricePatch || edit.capacity !== undefined || edit.closed !== undefined ? edit : undefined;
}
