import { BadRequestException } from '@nestjs/common';
import type { ReportSchedule } from '@prisma/client';

export const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const day = 86400000;
export const indiaDay = (date: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(date);
export const dayString = (date: Date) => date.toISOString().slice(0, 10);

export function nextRun(schedule: Pick<ReportSchedule, 'frequency'|'weekday'|'runTime'|'lastRunAt'>, now = new Date()) {
  const today = indiaDay(now);
  for (let i = 0; i <= 32; i++) {
    const date = new Date(Date.parse(today) + i * day);
    if (schedule.frequency === 'WEEKLY' && weekdays[date.getUTCDay()] !== schedule.weekday) continue;
    if (schedule.frequency === 'MONTHLY' && date.getUTCDate() !== 1) continue;
    const when = new Date(dayString(date) + 'T' + schedule.runTime + ':00+05:30');
    if (+when + 60000 > +now && (!schedule.lastRunAt || indiaDay(schedule.lastRunAt) !== dayString(date))) return when;
  }
  throw new BadRequestException('Invalid report schedule.');
}

// Date-only service days in Postgres are independent of the scheduler process timezone.
export function coverageDates(schedule: Pick<ReportSchedule,'frequency'|'coverage'>, run: Date) {
  const date = Date.parse(indiaDay(run));
  if (schedule.coverage === 'TODAY') return {from:indiaDay(run),to:indiaDay(run)};
  if (schedule.coverage === 'NEXT_DAY') {
    const tomorrow = dayString(new Date(date + day));
    return { from: tomorrow, to: tomorrow };
  }
  const from = new Date(date);
  if (schedule.frequency === 'MONTHLY') from.setUTCMonth(from.getUTCMonth() - 1, 1);
  else from.setUTCDate(from.getUTCDate() - (schedule.frequency === 'WEEKLY' ? 7 : 1));
  return { from: dayString(from), to: dayString(new Date(date - day)) };
}

export function manifestOptions(input: { slot?: unknown; includeCancelled?: unknown }, type: string) {
  const slot = String(input.slot ?? '').trim();
  if (slot && (type !== 'GUEST_MANIFEST' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot))) {
    throw new BadRequestException('Choose a valid manifest departure time.');
  }
  return { slot: slot || null, includeCancelled: type === 'GUEST_MANIFEST' && input.includeCancelled === true };
}

export function staffPhone(id: string) {
  try {
    const phone = JSON.parse(process.env.VENDOR_REPORT_WHATSAPP_STAFF || '{}')[id];
    if (typeof phone === 'string' && /^\+[1-9]\d{7,14}$/.test(phone)) return phone;
  } catch { /* An invalid mapping disables delivery. */ }
}

export function whatsappReady() {
  const env = process.env;
  return env.VENDOR_REPORT_SCHEDULER_ENABLED === 'true' &&
    /^https:\/\/graph\.facebook\.com\/v\d+\.\d+\/\d+\/messages$/.test(env.VENDOR_REPORT_WHATSAPP_MESSAGES_URL || '') &&
    !!env.VENDOR_REPORT_WHATSAPP_TOKEN?.trim() && !!env.VENDOR_REPORT_WHATSAPP_TEMPLATE?.trim();
}

export async function sendManifest(staffId: string, file: Buffer, date: string) {
  const phone = staffPhone(staffId);
  if (!phone || !whatsappReady()) throw new Error('Manifest delivery is not configured');
  const env = process.env;
  const endpoint = env.VENDOR_REPORT_WHATSAPP_MESSAGES_URL!;
  const headers = { Authorization: 'Bearer ' + env.VENDOR_REPORT_WHATSAPP_TOKEN };
  const filename = 'guest-list-' + date + '.pdf';
  const body = new FormData();
  body.append('messaging_product', 'whatsapp');
  body.append('file', new Blob([new Uint8Array(file)], { type: 'application/pdf' }), filename);
  const media = await fetch(endpoint.replace(/messages$/, 'media'), { body, method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!media.ok) throw new Error('WhatsApp document upload failed');
  const { id } = await media.json() as { id?: string };
  if (!id) throw new Error('Missing WhatsApp document ID');
  const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { ...headers, 'Content-Type':'application/json' },
    body: JSON.stringify({ messaging_product:'whatsapp', to:phone.slice(1), type:'template', template: {
      name:env.VENDOR_REPORT_WHATSAPP_TEMPLATE, language:{ code:env.VENDOR_REPORT_WHATSAPP_LANGUAGE || 'en' },
      components:[{ type:'header', parameters:[{ type:'document', document:{ id, filename } }] }]
    } }) });
  if (!response.ok) throw new Error('WhatsApp delivery failed');
}
