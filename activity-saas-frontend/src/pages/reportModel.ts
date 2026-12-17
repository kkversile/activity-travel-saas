export const reports = [
  ['BOOKINGS', 'Bookings', 'Activity dates, products, guest counts, status and amounts.'],
  ['GUEST_MANIFEST', 'Guest list (manifest)', 'Names, phone numbers and pickups for a day or slot.'],
  ['PAYOUTS', 'Payouts', 'Booking-level payouts and status by batch creation date.'],
  ['COMMISSION_INVOICES', 'Commission invoices', 'Monthly invoices with GST by invoice creation date.'],
  ['TDS_TCS_CERTIFICATES', 'TDS & TCS', 'Tax deductions by settlement batch creation date.'],
  ['CANCELLATIONS', 'Cancellations & refunds', 'Who cancelled, why and refund details by activity date.'],
  ['PRODUCT_PERFORMANCE', 'Product performance', 'Views, bookings, conversion and sales by view and activity dates.'],
  ['PROMOTIONS', 'Promotions', 'Bookings and vendor-funded discounts by booking date.'],
  ['PRODUCTS', 'Product report', 'All products, destinations and statuses. Date filters do not apply.'],
  ['REVIEWS', 'Reviews', 'Ratings, comments and your replies by review date.']
];
export const reportTitle = (type: string) => reports.find(r => r[0] === type)?.[1] ?? type.replaceAll('_',' ');
export const formatLabel = (format: string) => format === 'XLSX' ? 'Excel' : format;
export const weekdays = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
export const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
export const prettyRun = (value: string) => new Date(value).toLocaleDateString('en-IN', { day:'numeric', month:'short', timeZone:'Asia/Kolkata' });
const iso = (date: Date) => date.toISOString().slice(0,10);
export function period(name: string, now = new Date()) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Kolkata', dateStyle:'short' }).format(now);
  const start = new Date(today), end = new Date(today);
  const month = start.getUTCMonth();
  if (name === 'LAST_7_DAYS') start.setUTCDate(start.getUTCDate() - 6);
  if (name === 'THIS_MONTH') start.setUTCDate(1);
  if (name === 'LAST_MONTH') { start.setUTCMonth(month - 1, 1); end.setUTCDate(0); }
  if (name === 'LAST_3_MONTHS') {
    start.setUTCMonth(month - 2, 0);
    start.setUTCDate(Math.min(start.getUTCDate(), end.getUTCDate()));
  }
  if (name === 'FY_TO_DATE') start.setUTCFullYear(start.getUTCFullYear() - (month < 3 ? 1 : 0), 3, 1);
  return { from:iso(start), to:iso(end) };
}

export type Export = { id: string; name: string; type: string; format: string; createdAt: string; status: string; downloadUrl: string;
  fromDate?: string; toDate?: string; slot?: string; rowCount?: number; error?: string | null };
export type Schedule = { teamKey?:string|null; id: string; reportName: string; reportType: string; frequency: string; weekday: string; coverage: string;
  channel: string; recipient: string; runTime: string; format: string; slot?: string; status: string; nextRun: string; available: boolean };
export type Delivery = { items: Schedule[]; deliveryAvailable: boolean; whatsappAvailable: boolean;
  staff: { id:string; fullName:string; connected:boolean }[] };
export type Access = { allowedTypes: string[]; canSchedule: boolean };
export type Manifest = { slot: string; includeCancelled: boolean };
export const initialManifest = { slot:'', includeCancelled:false };
