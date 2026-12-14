import type { Prisma } from '@prisma/client';
import { productionBookingWhere } from '../common/booking-reporting';

export const adminBookingViews = ['ATTENTION', 'TODAY', 'UPCOMING', 'PAST', 'ALL'] as const;
export type AdminBookingView = typeof adminBookingViews[number];

export function pendingConfirmationDueSoon(now = new Date()): Prisma.BookingWhereInput {
  return {
    ...productionBookingWhere,
    status: 'PENDING_VENDOR_CONFIRMATION',
    confirmationDueAt: { gte: now, lte: new Date(now.getTime() + 2 * 60 * 60 * 1000) },
  };
}

export function adminBookingViewFilters(now = new Date()): Record<AdminBookingView, Prisma.BookingWhereInput> {
  const today = new Date(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now) + 'T00:00:00.000Z');
  return {
    ATTENTION: { adminAttention: { isNot: null } },
    TODAY: { serviceDate: today }, UPCOMING: { serviceDate: { gt: today } },
    PAST: { serviceDate: { lt: today } }, ALL: {},
  };
}
