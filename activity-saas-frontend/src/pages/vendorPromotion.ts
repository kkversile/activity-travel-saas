export type Promotion = { currency?: string; id: string; name: string; productId: string; productName: string; promotionType: string; discountPercent: number; discountAmount?: number | null; conditionValue?: number | null; startsAt: string | null; endsAt: string | null; bookingStartsAt?: string | null; bookingEndsAt?: string | null; bookings: number | null; sales: number | null; active: boolean; draft?: boolean; impactTrackingAvailable?: boolean; fundingOwner?: string; validWeekdays?: string[]; stackWithPlatform?: boolean; maxDiscountedBookings?: number | null; adminPauseReason?: string | null };
export const promotionTypes = [
  ['PERCENTAGE_OFF','Percentage off','Save a percentage on selected dates.'],
  ['FLAT_OFF','Flat amount off','Take a fixed amount off each booking.'],
  ['EARLY_BIRD','Early bird','Reward bookings made ahead of the activity.'],
  ['LAST_MINUTE','Last minute','Discount near the activity date.'],
  ['GROUP_DISCOUNT','Group discount','Discount bookings above a guest threshold.'],
];
export const promotionMoney = (amount: number, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 }).format(amount);
export const fixedPromotion = (row: Promotion) => row.promotionType === 'FLAT_OFF' || (row.discountAmount != null && row.discountPercent === 0);

const activityDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function promotionDates({ startsAt, endsAt }: Pick<Promotion, 'startsAt' | 'endsAt'>) {
  if (!startsAt || !endsAt) return 'Dates not set';
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const startYear = start.getUTCFullYear() === end.getUTCFullYear() ? '' : ' ' + start.getUTCFullYear();
  return `${activityDay.format(start)}${startYear} – ${activityDay.format(end)} ${end.getUTCFullYear()}`;
}

export function promotionDiscount(row: Promotion) {
  const discount = fixedPromotion(row) ? promotionMoney(row.discountAmount ?? 0, row.currency) : `${row.discountPercent}%`;
  const n = row.conditionValue;
  const terms: string[] = [];
  if (n && row.promotionType === 'EARLY_BIRD') terms.push(`booked ${n}+ days ahead`);
  if (n && row.promotionType === 'LAST_MINUTE') terms.push(`within ${n} h`);
  if (n && row.promotionType === 'GROUP_DISCOUNT') terms.push(`${n}+ guests`);
  const days = row.validWeekdays ?? [];
  if (days.length === 5 && ['MON','TUE','WED','THU','FRI'].every(day => days.includes(day))) terms.push('weekdays');
  else if (days.length === 2 && days.includes('SAT') && days.includes('SUN')) terms.push('weekends');
  else if (days.length && days.length < 7) terms.push(days.join(', '));
  return [discount + ' off', ...terms].join(' · ');
}

export function promotionStatus(row: Promotion) {
  if (row.adminPauseReason) return 'Paused by Voya';
  if (row.draft) return 'Draft';
  if (row.endsAt && row.endsAt.slice(0, 10) < new Date().toISOString().slice(0, 10)) return 'Ended';
  return row.active ? 'Live' : 'Paused';
}
