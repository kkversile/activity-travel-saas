import { Booking, PaymentGatewayConfig, PaymentOrder, Prisma, Refund } from '@prisma/client';
import { gatewayId } from './payment-flow';

type Terminal = Pick<Booking, 'status' | 'bookingMode' | 'mockPayment' | 'recordType' | 'channel' | 'currency'>;

export const automaticRefundAlertWhere = {
  autoReason: { not: null }, autoNotify: true, status: 'FAILED',
} satisfies Prisma.RefundWhereInput;

export function automaticReason(booking: Terminal, config: PaymentGatewayConfig | null) {
  if (!config?.enabled || !booking.mockPayment || booking.recordType !== 'CANONICAL' ||
      booking.bookingMode !== 'VENDOR_CONFIRMATION' || booking.channel !== 'VOYA_AGENT' ||
      booking.currency !== 'INR') return null;
  if (booking.status === 'VENDOR_REJECTED' && config.autoReject) return booking.status;
  if (booking.status === 'CONFIRMATION_EXPIRED' && config.autoExpiry) return booking.status;
  return null;
}

// Retries use the original policy and capture, never a new payment or a client-provided amount.
export const weatherChoice = 'WEATHER_REFUND_CHOSEN';

export function weatherEnabled(booking: Booking, config: PaymentGatewayConfig | null) {
  return !!config?.enabled && config.autoWeather && booking.mockPayment &&
    booking.recordType === 'CANONICAL' && booking.channel === 'VOYA_AGENT' &&
    !!booking.agentTenantId && booking.currency === 'INR' &&
    (booking.bookingMode === 'INSTANT' || booking.bookingMode === 'VENDOR_CONFIRMATION');
}

export function capturedInFull(booking: Booking, order: PaymentOrder | null) {
  return order?.provider === gatewayId && order.bookingId === booking.id && order.state === 'CAPTURED'
    && order.agentTenantId === booking.agentTenantId && !!order.method && booking.amount.gt(0)
    && order.amount.eq(booking.amount);
}

// A cancellation alone is never evidence of a guest election.
export function validAutomaticRefund(refund: Refund, booking: Booking, order: PaymentOrder | null, weatherVerified = false) {
  const eligible = refund.autoReason === weatherChoice
    ? weatherVerified && booking.status === 'CANCELLED' && ['INSTANT','VENDOR_CONFIRMATION'].includes(booking.bookingMode ?? '')
    : booking.bookingMode === 'VENDOR_CONFIRMATION' && booking.status === refund.autoReason
      && ['VENDOR_REJECTED', 'CONFIRMATION_EXPIRED'].includes(booking.status);
  return eligible && booking.mockPayment && booking.recordType === 'CANONICAL' && booking.channel === 'VOYA_AGENT'
    && booking.currency === 'INR' && refund.currency === 'INR' && booking.amount.eq(refund.amount)
    && capturedInFull(booking, order);
}

export function afterFailure(attempts: number, retries: number, now: Date) {
  const count = attempts + 1;
  return {
    autoAttempts: count,
    nextAttemptAt: count <= retries ? new Date(now.getTime() + 15000 * 2 ** attempts) : null,
  };
}
