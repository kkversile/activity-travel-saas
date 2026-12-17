import { Prisma } from '@prisma/client';
import { productionBookingWhere } from '../common/booking-reporting';
import { reportingChannelSql } from '../distribution/reporting-source';

export const adminBookingViews = ['ATTENTION', 'TODAY', 'UPCOMING', 'PAST', 'ALL'] as const;
export type AdminBookingView = typeof adminBookingViews[number];
export const adminBookingSources = ['VOYA_WEB', 'VOYA_AGENT', 'MMT', 'VENDOR_WEBSITE'] as const;
export type AdminBookingSource = typeof adminBookingSources[number];

export async function adminBookingSourceFilter(db: Pick<Prisma.TransactionClient, '$queryRaw'>, source: AdminBookingSource): Promise<Prisma.BookingWhereInput> {
  // Use the linked channel when present and the recorded booking code for older rows.
  // Read the distinct source values rather than building a list of every matching booking.
  const channels = await db.$queryRaw<{ value: string; legacy: boolean }[]>`
    SELECT id AS value, false AS legacy FROM "DistributionChannel"
    WHERE upper(${reportingChannelSql(Prisma.sql`code`)}) = ${source}
    UNION ALL
    SELECT DISTINCT channel AS value, true AS legacy FROM "Booking"
    WHERE "distributionChannelId" IS NULL AND upper(${reportingChannelSql(Prisma.sql`channel`)}) = ${source}`;
  const linkedIds = channels.filter(row => !row.legacy).map(row => row.value);
  const legacyCodes = channels.filter(row => row.legacy).map(row => row.value);
  return { OR: [
    { distributionChannelId: { in: linkedIds } },
    { distributionChannelId: null, channel: { in: legacyCodes } },
  ] };
}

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
