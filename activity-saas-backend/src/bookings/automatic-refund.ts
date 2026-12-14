import { Booking, PaymentGatewayConfig, PaymentOrder, Refund } from '@prisma/client';
import { gatewayId } from './payment-flow';

type Terminal = Pick<Booking, 'status' | 'bookingMode' | 'mockPayment' | 'recordType' | 'channel' | 'currency'>;

export function automaticReason(booking: Terminal, config: PaymentGatewayConfig | null) {
  if (!config?.enabled || !booking.mockPayment || booking.recordType !== 'CANONICAL' ||
      booking.bookingMode !== 'VENDOR_CONFIRMATION' || booking.channel !== 'VOYA_AGENT' ||
      booking.currency !== 'INR') return null;
  if (booking.status === 'VENDOR_REJECTED' && config.autoReject) return booking.status;
  if (booking.status === 'CONFIRMATION_EXPIRED' && config.autoExpiry) return booking.status;
  return null;
}

// Retries use the original policy and capture, never a new payment or a client-provided amount.
export function validAutomaticRefund(refund: Refund, booking: Booking, order: PaymentOrder | null) {
  return booking.mockPayment && booking.recordType === 'CANONICAL' && booking.bookingMode === 'VENDOR_CONFIRMATION'
    && booking.channel === 'VOYA_AGENT' && booking.status === refund.autoReason
    && ['VENDOR_REJECTED', 'CONFIRMATION_EXPIRED'].includes(booking.status)
    && order?.provider === gatewayId && order.bookingId === booking.id && order.state === 'CAPTURED'
    && order.agentTenantId === booking.agentTenantId && !!order.method
    && booking.currency === 'INR' && refund.currency === 'INR' && refund.amount.gt(0)
    && booking.amount.eq(refund.amount) && order.amount.eq(refund.amount);
}

export function afterFailure(attempts: number, retries: number, now: Date) {
  const count = attempts + 1;
  return {
    autoAttempts: count,
    nextAttemptAt: count <= retries ? new Date(now.getTime() + 15000 * 2 ** attempts) : null,
  };
}
