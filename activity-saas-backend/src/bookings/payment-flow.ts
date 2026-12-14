import { ConflictException } from '@nestjs/common';
import { PaymentOrder, Prisma } from '@prisma/client';
import { IsIn, IsInt, Min } from 'class-validator';
import { BookingCreateDto } from './booking.dto';

export const demoHost = 'https://demo.dhisoft.in/voya';
// Match the SQL DATE used for due dates to the gateway's India business calendar.
export function gatewayBusinessDate(instant: Date): Date {
  const day = new Date(instant.getTime() + 330 * 60_000);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}

export const gatewayId = 'BOOKING_MOCK';
export function simulationAvailable(env = process.env) {
  return env.VOYA_NEW_PUBLIC_URL === demoHost && env.VENDOR_PORTAL_URL?.replace(/\/$/, '') === demoHost;
}
export class PaidBookingDto extends BookingCreateDto {
  @IsIn(['UPI', 'CARD', 'NET_BANKING']) method!: string;
  @IsIn(['CAPTURE', 'PEND', 'FAIL']) outcome!: 'CAPTURE' | 'PEND' | 'FAIL';
  @IsInt() @Min(0) paymentVersion!: number;
}

export interface Gateway {
  result(order: PaymentOrder, action: string): { reference: string; state: string };
}

export class MockGateway implements Gateway {
  result(order: PaymentOrder, action: string) {
    const states: Record<string, string> = {
      CAPTURE: 'CAPTURED',
      PEND: 'PENDING',
      FAIL: 'FAILED',
      REFUND: 'REFUNDED',
      FAIL_REFUND: 'REFUND_FAILED',
    };
    if (!simulationAvailable() || order.provider !== gatewayId || !Object.hasOwn(states, action))
      throw new ConflictException('Mock provider unavailable');
    const refund = action === 'REFUND' || action === 'FAIL_REFUND';
    if (
      refund
        ? !order.bookingId || !['CAPTURED', 'REFUND_FAILED'].includes(order.state)
        : order.bookingId || !['OPEN', 'PENDING', 'FAILED'].includes(order.state)
    )
      throw new ConflictException('Payment already processed');
    return { state: states[action], reference: 'MOCK-' + action + '-' + order.id + '-' + (order.version + 1) };
  }
}

// The caller owns the booking/refund transaction. A second response cannot consume the same version.
export async function postGatewayResult(
  tx: Prisma.TransactionClient,
  order: PaymentOrder,
  action: string,
  actor: string,
  method: string,
  bookingId?: string,
  amount: Prisma.Decimal = order.amount,
) {
  const result = new MockGateway().result(order, action);
  const refund = action === 'REFUND' || action === 'FAIL_REFUND';
  if (!amount.gt(0) || amount.gt(order.amount) || (!refund && !amount.eq(order.amount)))
    throw new ConflictException('Invalid transaction amount');
  const state = action==='REFUND' && amount.lt(order.amount) ? 'PARTIALLY_REFUNDED' : result.state;
  const reference = result.reference;
  if ((action === 'CAPTURE') !== Boolean(bookingId)) throw new ConflictException('Missing payment linkage');
  const version = order.version + 1;
  const changed = await tx.paymentOrder.updateMany({
    where: { id: order.id, version: order.version, state: order.state },
    data: { version, state, method, bookingId, booking: bookingId ? 'LINKED' : undefined },
  });
  if (!changed.count) throw new ConflictException('Payment already updated');
  await tx.paymentTransaction.create({
    data: {
      orderId: order.id,
      amount,
      version,
      state,
      reference,
      action,
      actor,
      method,
      receipt: { create: { eventId: reference, outcome: state } },
    },
  });
  return { state, reference, version };
}

export async function captureBooking(
  tx: Prisma.TransactionClient,
  orderId: string,
  userId: string,
  agentTenantId: string,
  dto: PaidBookingDto,
  booking: {
    id: string;
    vendorTenantId: string;
    outletId: string | null;
    amount: Prisma.Decimal;
    currency: string;
  },
) {
  const order = await tx.paymentOrder.findUniqueOrThrow({ where: { id: orderId } });
  if (
    order.agentTenantId !== agentTenantId ||
    order.vendorTenantId !== booking.vendorTenantId ||
    order.outletId !== booking.outletId ||
    order.version !== dto.paymentVersion ||
    order.source !== dto.expectedContextFingerprint ||
    !order.amount.eq(booking.amount) ||
    booking.currency !== 'INR' ||
    dto.outcome !== 'CAPTURE' ||
    (order.state === 'PENDING' && order.method !== dto.method) ||
    !(await tx.paymentGatewayConfig.findUnique({ where: { id: gatewayId } }))?.enabled
  )
    throw new ConflictException('Payment does not match the current booking');
  return postGatewayResult(tx, order, 'CAPTURE', userId, dto.method, booking.id);
}
