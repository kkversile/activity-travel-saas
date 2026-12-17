import { BookingRecordType, BookingStatus, Prisma } from '@prisma/client';
import { isoDate } from '../schedules/schedule-utils';

export function localPurchaseDate(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const value = (key: string) => parts.find(part => part.type === key)?.value;
  return isoDate(value('year') + '-' + value('month') + '-' + value('day'));
}

export function openDatedValidity(payload: unknown) {
  const terms = payload as { availabilityBookingType?: string; openDatedValidityDays?: number } | null;
  if (terms?.availabilityBookingType !== 'OPEN') return null;
  const days = terms.openDatedValidityDays ?? 90;
  return Number.isInteger(days) && days >= 1 && days <= 365 ? days : null;
}

export const openDatedSalesLimitError = {
  code: 'OPEN_DATED_DAILY_TICKET_SALES_LIMIT_REACHED',
  message: 'There are too few open-dated tickets left to buy today for this party.',
};

export const openDatedVisitorLimitError = {
  code: 'OPEN_DATED_DAILY_VISITOR_LIMIT_REACHED',
  message: 'Today’s visitor limit leaves too few places for this party.',
};

export function openDatedLimit(payload: unknown, field: 'dailyTicketSalesLimit' | 'dailyVisitorLimit') {
  const value = (payload as { openDatedLimits?: Record<string, unknown> } | null)?.openDatedLimits?.[field];
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647 ? value : null;
}

// Different options share a cap. Sales and admission use separate locks since they spend different allowances.
export async function lockOpenDatedUsage(tx: Prisma.TransactionClient, productId: string, operation: 'sales' | 'admission') {
  const key = `open-dated:${operation}:${productId}`;
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export async function openDatedTicketsRemaining(
  client: Prisma.TransactionClient, productId: string, payload: unknown, purchaseDay: Date, now: Date,
) {
  const limit = openDatedLimit(payload, 'dailyTicketSalesLimit');
  if (limit === null) return null;
  const used = await client.booking.aggregate({
    where: {
      productId,
      recordType: BookingRecordType.CANONICAL,
      openValidFrom: purchaseDay,
      OR: [
        // A completed sale counts on its original purchase date, even after cancellation or redemption.
        { confirmedAt: { not: null } },
        {
          status: { in: [BookingStatus.PENDING_VENDOR_CONFIRMATION, BookingStatus.PENDING_MANUAL_REVIEW] },
          confirmationDueAt: { gt: now },
        },
      ],
    },
    _sum: { pax: true },
  });
  return Math.max(0, limit - (used._sum.pax ?? 0));
}

export async function openDatedVisitorsRemaining(
  client: Prisma.TransactionClient, productId: string, vendorTenantId: string, payload: unknown, visitDay: Date,
) {
  const limit = openDatedLimit(payload, 'dailyVisitorLimit');
  if (limit === null) return null;
  const used = await client.booking.aggregate({
    where: {
      productId, vendorTenantId, recordType: BookingRecordType.CANONICAL,
      openValidFrom: { not: null }, serviceDate: visitDay, redemption: { isNot: null },
    },
    _sum: { pax: true },
  });
  return Math.max(0, limit - (used._sum.pax ?? 0));
}

export async function findOpenAdmission(client: Prisma.TransactionClient, ratePlanId: string, now: Date) {
  const mappings = await client.ratePlanSchedule.findMany({
    where: { ratePlanId, active: true, scheduleTemplate: { status: 'ACTIVE', archivedAt: null, operatingModel: 'ALL_DAY' } },
    include: { scheduleTemplate: true },
    orderBy: { id: 'asc' },
  });
  for (const { scheduleTemplate } of mappings) {
    const serviceDate = localPurchaseDate(now, scheduleTemplate.timezone);
    if (serviceDate < scheduleTemplate.effectiveFrom || (scheduleTemplate.effectiveTo && serviceDate > scheduleTemplate.effectiveTo)) continue;
    return { id: null, openDated: true, serviceDate, scheduleTemplateId: scheduleTemplate.id, scheduleTemplate,
      startsAt: null, endsAt: null, localStartTime: null, localEndTime: null, slotTemplate: null, sessionKey: null };
  }
  return null;
}
