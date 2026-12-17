import type { VendorBooking } from '../api';
import { money } from '../components/Ui';

export const queues = [
  ['ACTION', 'Needs action'],
  ['TODAY', 'Today'],
  ['UPCOMING', 'Upcoming'],
  ['PAST', 'Past'],
  ['CANCELLED', 'Cancelled'],
  ['ALL', 'All'],
] as const;
export type Queue = (typeof queues)[number][0];
export const statuses = {
  PENDING_VENDOR_CONFIRMATION: 'Needs acceptance',
  CONFIRMED: 'Confirmed',
  WEATHER_RESCHEDULING: 'Weather rescheduling',
  REDEEMED: 'Checked in',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  PENDING_MANUAL_REVIEW: 'Pending review',
  VENDOR_REJECTED: 'Declined',
  MANUAL_REJECTED: 'Declined',
  CONFIRMATION_EXPIRED: 'Expired',
  NO_SHOW: 'No-show',
};
export const initialFilters = { search: '', from: '', to: '', productId: '' };
export type Filters = typeof initialFilters;
export function bookingParams(query: Filters, queue: Queue, page?: number) {
  const params = new URLSearchParams();
  if (page) {
    params.set('page', String(page));
    params.set('limit', '25');
    params.set('counts', '1');
    params.set('filterOptions', '1');
  }
  params.set('queue', queue);
  if (query.search.trim()) params.set('q', query.search.trim());
  if (query.productId) params.set('productId', query.productId);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  return params;
}
export function readable(value: string) {
  return value
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
}
export function remaining(row: VendorBooking, now: number) {
  if (row.status !== 'PENDING_VENDOR_CONFIRMATION' || !row.confirmationDueAt) return null;
  const seconds = Math.ceil((Date.parse(row.confirmationDueAt) - now) / 1000);
  if (seconds <= 0) return 'Deadline passed';
  if (seconds < 60) return 'expires in ' + seconds + 's';
  return 'expires in ' + (seconds >= 3600 ? Math.floor(seconds / 3600) + 'h ' : '') + (Math.floor(seconds / 60) % 60) + 'm';
}
export const leadName = (row: VendorBooking) => row.travellers?.find((t) => t.isLead)?.fullName?.trim() || row.customerName || '—';
export function guestCount(row: VendorBooking) {
  return (
    row.travellers.reduce((n, t) => n + Number(t.quantity || 1), 0) ||
    Number(row.snapshot?.travellerSummary?.totalPax || row.snapshot?.travellerSummary?.guestCount || row.pax || 0)
  );
}
export function bookingSource(row: VendorBooking) {
  const channel = row.channel?.trim();
  if (row.agent?.name) return row.agent.name;
  if (channel === 'VENDOR_WEBSITE') return 'Vendor website';
  if (channel === 'QA_ONLY') return 'Test booking';
  if (channel === 'VOYA_AGENT') return 'Voya agent';
  return channel || (row.recordType === 'LEGACY' ? 'Source unavailable' : 'Direct booking');
}

export function payout(row: VendorBooking) {
  const amount = row.economics?.netVendorPayable ?? row.economics?.vendorPayable ?? row.archiveSettlement?.amount;
  const currency = row.economics?.currency || row.currency;
  if (amount == null) return '—';
  const formatted = money(amount, currency);
  return currency === 'INR' ? formatted.replace(/\.00$/, '') : formatted;
}
