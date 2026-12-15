import type { Prisma } from '@prisma/client';

export const vendorQueues = ['ACTION', 'TODAY', 'UPCOMING', 'PAST', 'CANCELLED', 'ALL'] as const;
export type VendorQueue = typeof vendorQueues[number];

// Service dates are SQL DATE values. Keep the same business day as the operations console.
export function vendorQueueFilters(now = new Date()): Record<VendorQueue, Prisma.BookingWhereInput> {
  const today = new Date(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now) + 'T00:00:00.000Z');
  const cancelled = ['CANCELLED', 'VENDOR_REJECTED', 'MANUAL_REJECTED', 'CONFIRMATION_EXPIRED'] as const;
  const active = { status: { notIn: [...cancelled] } };
  // Unscheduled open tickets have a placeholder serviceDate. Use their validity window instead.
  const scheduled = { OR: [{ openValidFrom: null }, { sessionId: { not: null } }] };
  return {
    ACTION: { status: 'PENDING_VENDOR_CONFIRMATION', recordType: 'CANONICAL' },
    TODAY: { ...scheduled, serviceDate: today },
    UPCOMING: { status: { notIn: [...cancelled, 'COMPLETED'] }, OR: [
      { ...scheduled, serviceDate: { gte: today } },
      { sessionId: null, openValidFrom: { not: null }, openValidTo: { gte: today } },
    ] },
    PAST: { ...active, OR: [
      { ...scheduled, serviceDate: { lt: today } },
      { sessionId: null, openValidFrom: { not: null }, openValidTo: { lt: today } },
      { status: 'COMPLETED' },
    ] },
    CANCELLED: { status: { in: [...cancelled] } },
    ALL: {},
  };
}

export function vendorQueueOrder(queue?: VendorQueue): Prisma.BookingOrderByWithRelationInput[] {
  if (!queue || queue === 'ACTION') return [{ confirmationDueAt: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }];
  return [{ serviceDate: queue === 'PAST' ? 'desc' : 'asc' }, { session: { localStartTime: 'asc' } }, { id: 'asc' }];
}
