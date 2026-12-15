import { type Booking, Prisma } from '@prisma/client';
import { localPurchaseDate } from './open-dated';

type ServiceWindow = Pick<Booking, 'openValidFrom' | 'openValidTo' | 'sessionId' | 'serviceDate' | 'serviceTimezone'>;

export function serviceWindowPassed(row: ServiceWindow, now: Date) {
  const end = row.openValidFrom && !row.sessionId ? row.openValidTo : row.serviceDate;
  return !!end && end < localPurchaseDate(now, row.serviceTimezone || 'Asia/Kolkata');
}

export const vendorQueues = ['ACTION', 'TODAY', 'UPCOMING', 'PAST', 'CANCELLED', 'ALL'] as const;
export type VendorQueue = typeof vendorQueues[number];

// Service dates are SQL DATE values, not instants. Group only time zones
// which cross midnight on a different day than the default outlet.
export async function scopedVendorQueues(db: Prisma.TransactionClient, scope: Prisma.BookingWhereInput, now: Date) {
  const zones = await db.booking.groupBy({
    by: ['serviceTimezone'], where: { ...scope, serviceTimezone: { not: 'Asia/Kolkata' } },
  });
  return vendorQueueFilters(now, zones.flatMap(row => row.serviceTimezone ? [row.serviceTimezone] : []));
}

export function vendorQueueFilters(now = new Date(), zones: string[] = []): Record<VendorQueue, Prisma.BookingWhereInput> {
  const today = localPurchaseDate(now, 'Asia/Kolkata');
  const otherDays = zones.map(zone => ({ zone, date: localPurchaseDate(now, zone) }))
    .filter(({ date }) => +date !== +today);
  const cancelled = ['CANCELLED', 'VENDOR_REJECTED', 'MANUAL_REJECTED', 'CONFIRMATION_EXPIRED'] as const;
  // A recorded no-show is a cancellation for settlement only.
  // PostgreSQL NOT (policy = 'NO_SHOW') is unknown when the JSON key
  // is missing. Include missing and JSON-null policies explicitly.
  const missingPolicy: Prisma.BookingWhereInput = {
    cancellation: { is: { calculationSnapshot: { path: ['policy'], equals: Prisma.AnyNull } } },
  };
  const recordedNoShow: Prisma.BookingWhereInput = {
    status: 'CANCELLED', cancellation: { is: { calculationSnapshot: { path: ['policy'], equals: 'NO_SHOW' } } },
  };
  const terminal = [...cancelled, 'COMPLETED', 'NO_SHOW'] as const;
  // Unscheduled open tickets have a placeholder serviceDate. Use their validity window instead.
  const scheduled = { OR: [{ openValidFrom: null }, { sessionId: { not: null } }] };
  const window = (comparison: 'gte' | 'lt' | 'equals'): Prisma.BookingWhereInput[] => {
    const onDay = (date: Date) => comparison === 'equals' ? [{ ...scheduled, serviceDate: date }] : [
      { ...scheduled, serviceDate: { [comparison]: date } },
      { sessionId: null, openValidFrom: { not: null }, openValidTo: { [comparison]: date } },
    ];
    if (!otherDays.length) return onDay(today);
    return [
      { AND: [
        { OR: [{ serviceTimezone: null }, { serviceTimezone: { notIn: otherDays.map(d => d.zone) } }] },
        { OR: onDay(today) },
      ] },
      ...otherDays.map(({ zone, date }) => ({ serviceTimezone: zone, OR: onDay(date) })),
    ];
  };
  const current = window('gte');
  const elapsed = window('lt');
  const pending = ['NEW', 'PENDING', 'PENDING_VENDOR_CONFIRMATION', 'PENDING_MANUAL_REVIEW'] as const;
  return {
    ACTION: { status: 'PENDING_VENDOR_CONFIRMATION', recordType: 'CANONICAL', OR: current },
    TODAY: otherDays.length
      ? { OR: window('equals') }
      : { ...scheduled, serviceDate: today },
    UPCOMING: { status: { notIn: [...terminal] }, OR: current },
    PAST: { OR: [
      { status: { in: ['COMPLETED', 'NO_SHOW'] } },
      recordedNoShow,
      { status: { notIn: [...terminal, ...pending] }, OR: elapsed },
    ] },
    CANCELLED: { OR: [
      { status: { in: [...cancelled] }, OR: [{ NOT: recordedNoShow }, missingPolicy] },
      { status: { in: [...pending] }, OR: elapsed },
    ] },
    ALL: {},
  };
}

export function vendorQueueOrder(queue?: VendorQueue): Prisma.BookingOrderByWithRelationInput[] {
  if (!queue || queue === 'ACTION') return [{ confirmationDueAt: 'asc' }, { createdAt: 'desc' }, { id: 'asc' }];
  return [{ serviceDate: queue === 'PAST' ? 'desc' : 'asc' }, { session: { localStartTime: 'asc' } }, { id: 'asc' }];
}
