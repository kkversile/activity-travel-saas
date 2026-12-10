import { Prisma } from '@prisma/client';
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
