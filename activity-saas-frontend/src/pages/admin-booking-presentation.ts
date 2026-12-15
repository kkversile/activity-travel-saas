import type { AdminBooking } from '../api';
import { bookingVisitLabel } from '../components/Ui';

const statuses: Record<string, [label: string, tone: 'attention' | 'confirmed' | 'success' | 'danger' | 'neutral']> = {
  WEATHER_RESCHEDULING: ['Weather reschedule', 'attention'],
  NEW: ['New', 'neutral'],
  PENDING: ['Pending', 'attention'],
  PENDING_VENDOR_CONFIRMATION: ['Vendor not accepted', 'attention'],
  PENDING_MANUAL_REVIEW: ['Awaiting admin review', 'attention'],
  CONFIRMED: ['Confirmed', 'confirmed'],
  VENDOR_REJECTED: ['Vendor declined', 'danger'],
  MANUAL_REJECTED: ['Rejected by admin', 'danger'],
  CONFIRMATION_EXPIRED: ['Confirmation expired', 'danger'],
  FULFILLED: ['Fulfilled', 'success'],
  REDEEMED: ['Redeemed', 'success'],
  CANCELLED: ['Cancelled', 'danger'],
  NO_SHOW: ['No-show', 'danger'],
  CUSTOMER_CHANGE_REQUESTED: ['Change requested', 'attention'],
  COMPLETED: ['Completed', 'neutral'],
};

export function bookingStatus(status: string) {
  const fallback = status.toLowerCase().replaceAll('_', ' ');
  const [label, tone] = statuses[status] ?? [fallback.charAt(0).toUpperCase() + fallback.slice(1), 'neutral'];
  return { label, tone };
}

export function bookingAttentionIsUrgent(reason: string, hasOpenDispute?: boolean) {
  return hasOpenDispute || reason.startsWith('Voucher') || reason.startsWith('Partner voucher') || reason === 'Expiry refund failed';
}

export function bookingDisplayStatus(booking: AdminBooking) {
  return booking.hasOpenDispute ? { label: 'Disputed', tone: 'danger' } : bookingStatus(booking.status);
}

const testPaymentStates: Record<string, string> = {
  CAPTURED: 'Captured',
  REFUNDED: 'Refunded',
  REFUND_FAILED: 'Refund failed',
};
const testPaymentMethods: Record<string, string> = { UPI: 'UPI', CARD: 'Card', NET_BANKING: 'Net banking' };

export function bookingTestPaymentLabel(booking: AdminBooking) {
  if (!booking.mockPayment) return null;
  return ['Test payment', testPaymentMethods[booking.paymentMethod ?? ''], testPaymentStates[booking.paymentStatus ?? '']]
    .filter(Boolean).join(' · ');
}

export function bookingChannelEvidence(booking: Pick<AdminBooking, 'sourceChannel' | 'snapshot'>) {
  const saved = booking.snapshot?.channelSnapshot;
  const linked = booking.sourceChannel;
  if (linked?.id && saved?.id === linked.id && !linked.publicCode && saved.publicCode) {
    return { ...linked, publicCode: saved.publicCode };
  }
  return linked ?? saved;
}

export function bookingDisplayChannel(booking: Pick<AdminBooking, 'channel' | 'sourceChannel' | 'snapshot' | 'agentTenant'>) {
  const channel = bookingChannelEvidence(booking);
  const recorded = booking.channel?.trim();
  const code = (booking.sourceChannel?.code || recorded || channel?.code || '').trim().toUpperCase();
  if (['MMT', 'MAKE_MY_TRIP', 'MAKEMYTRIP'].includes(code)) return 'MMT';
  if (code === 'VENDOR_WEBSITE') return 'Vendor website';
  if (code === 'VOYA_APP') return 'App';
  if (['VOYA_WEB', 'VOYA_WEBSITE', 'DIRECT - VOYA'].includes(code)) return recorded?.toUpperCase() === 'VOYA_APP' ? 'App' : 'Website';
  if (channel?.type === 'INTERNAL_MARKETPLACE' || code === 'VOYA_AGENT') {
    const agency = booking.snapshot?.agentSnapshot?.tenantName || booking.agentTenant?.name;
    return agency ? `Agent · ${agency}` : 'Agent portal';
  }
  return channel?.name || (channel?.type === 'PARTNER_API' ? 'API partner' : recorded || '—');
}

export function bookingRegisterDate(booking: AdminBooking, now = new Date()) {
  if (!booking.serviceDate) return bookingVisitLabel(booking);
  const date = new Date(booking.serviceDate);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit', month: 'short', timeZone: 'UTC',
    ...(date.getUTCFullYear() !== now.getUTCFullYear() && { year: 'numeric' }),
  }).format(date);
}

export function bookingDeadlineLabel(deadline: string | null | undefined, now = Date.now()) {
  if (!deadline) return 'Vendor confirmation due';
  const remaining = Date.parse(deadline) - now;
  if (!Number.isFinite(remaining)) return 'Vendor confirmation due';
  if (remaining <= 0) return 'Confirmation deadline passed';
  if (remaining < 60 * 60_000) return `Expires in ${Math.ceil(remaining / 60_000)} min`;
  return `Expires in ${Math.ceil(remaining / (60 * 60_000))} h`;
}
