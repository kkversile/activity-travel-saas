import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export function staffEmailReady() {
  return (
    process.env.VENDOR_REPORT_SCHEDULER_ENABLED?.toLowerCase() === 'true' &&
    Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASSWORD)
  );
}

export const settingsKey = 'vendor_booking_defaults';
export const bookingDefaults = { guestList: 'OFF', cutoff: 12, language: 'en' };
export function validateDefaults(input: Record<string, unknown>) {
  const { guestList, cutoff, language } = input;
  if (
    !['OFF', 'EVENING', 'MORNING'].includes(String(guestList)) ||
    typeof guestList !== 'string' ||
    typeof cutoff !== 'number' ||
    ![2, 12, 24].includes(cutoff) ||
    typeof language !== 'string' ||
    !['en', 'hi', 'ml'].includes(language)
  )
    throw new BadRequestException('Choose a listed guest list time, cutoff and language.');
  return { guestList, cutoff, language };
}

// Each recipient gets a separate file for each active assignment. Never touch manually created reports.
export async function syncGuestLists(
  tx: Prisma.TransactionClient,
  tenantId: string,
  enabled: boolean,
  input?: typeof bookingDefaults,
) {
  const saved =
    input ??
    ((await tx.globalSetting.findFirst({ where: { tenantId, key: settingsKey } }))?.value as
      typeof bookingDefaults | undefined);
  if (!saved) return 0;
  const assignments =
    saved.guestList === 'OFF'
      ? []
      : await tx.userOutletAccess.findMany({
          where: {
            tenantId,
            active: true,
            outlet: { status: 'ACTIVE' },
            user: { tenantId, role: 'VENDOR', organizationRole: 'CHECK_IN', active: true },
          },
          select: { outletId: true, userId: true, user: { select: { email: true } }, outlet: { select: { name: true } } },
        });
  const keys: string[] = [];
  for (const row of assignments) {
    const teamKey = [tenantId, row.userId, row.outletId].join('/');
    keys.push(teamKey);
    const data = {
      tenantId,
      outletId: row.outletId,
      staffId: row.userId,
      teamKey,
      recipient: row.user.email,
      reportName: 'Check-in staff · ' + row.outlet.name,
      reportType: 'GUEST_MANIFEST',
      frequency: 'DAILY',
      format: 'PDF',
      channel: 'EMAIL',
      runTime: saved.guestList === 'EVENING' ? '20:00' : '06:00',
      coverage: saved.guestList === 'EVENING' ? 'NEXT_DAY' : 'TODAY',
      status: enabled ? 'ACTIVE' : 'PAUSED',
    };
    await tx.reportSchedule.upsert({ where: { teamKey }, create: data, update: data });
  }
  await tx.reportSchedule.deleteMany({ where: { tenantId, teamKey: { not: null, notIn: keys } } });
  return keys.length;
}

export const events = [
  'booking',
  'acceptance',
  'cancellation',
  'checkin',
  'payout',
  'review',
  'guestReview',
  'documentExpiry',
];
export const channels = ['Whatsapp', 'Sms', 'Email'];
export const preferenceKeys = events.flatMap((event) => channels.map((channel) => event + channel));
export function preference(prefs: Record<string, unknown>, key: string) {
  if (typeof prefs[key] === 'boolean') return prefs[key];
  if (key.startsWith('acceptance')) return prefs[key.replace('acceptance', 'booking')] !== false;
  if (key.startsWith('checkin')) return key === 'checkinWhatsapp';
  if (key.startsWith('guestReview')) return key === 'guestReviewEmail' && prefs.reviewEmail !== false;
  return true;
}
