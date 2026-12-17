import type { Prisma, PrismaClient } from '@prisma/client';

export const bookingNotificationTypes = {
  VENDOR_NEW_GUEST_REVIEW: 'New guest review',
  VENDOR_CHECKIN_TOMORROW: 'Guest check-in reminder',
  VENDOR_ACCEPTANCE_REQUESTED: 'Booking needs acceptance',
  BOOKING_CONFIRMED: 'Booking confirmed',
  BOOKING_CONFIRMED_AFTER_FAILOVER: 'Booking confirmed after reassignment',
  BOOKING_CANCELLED_AGENT: 'Booking cancelled by an agent',
  BOOKING_CANCELLED_ADMIN: 'Booking cancelled by Admin',
  BOOKING_CANCELLED_VENDOR: 'Booking cancelled by the vendor',
  BOOKING_CONFIRMATION_EXPIRED: 'Booking confirmation expired',
  BOOKING_MANUAL_REJECTED: 'Manual booking rejected',
  VENDOR_REJECTED: 'Vendor declined a booking',
  VENDOR_API_FAILURE: 'Vendor API failure',
  BOOKING_FAILOVER_PENDING_VENDOR: 'Booking reassigned to backup vendor',
  BOOKING_RESCHEDULE_APPROVED: 'Rescheduled booking approved',
} as const;
export const payoutNotificationTypes = {
  SETTLEMENT_BATCH_READY_FOR_PAYOUT: 'Settlement batch ready for payout',
  PAYOUT_RELEASE_RECORDED: 'Payout release recorded',
  PAYOUT_RELEASE_FAILED: 'Payout release failed',
  PAYOUT_RECONCILED: 'Payout reconciled',
  PAYOUT_RECONCILIATION_REQUIRED: 'Payout reconciliation required',
} as const;
export const documentNotificationTypes = {
  PRODUCT_AUTO_PAUSED_DOCUMENT_EXPIRY: 'Activity paused due to documents',
  PRODUCT_AUTO_RESUMED_DOCUMENT_RENEWAL: 'Activity resumed after document renewal',
  VENDOR_DOCUMENT_EXPIRY_REMINDER_30: 'Document expires in 30 days',
  VENDOR_DOCUMENT_EXPIRY_REMINDER_15: 'Document expires in 15 days',
  VENDOR_DOCUMENT_EXPIRY_REMINDER_7: 'Document expires in 7 days',
  VENDOR_DOCUMENT_EXPIRY_REMINDER_3: 'Document expires in 3 days',
} as const;
export const rescheduleAgentEvent = 'BOOKING_RESCHEDULE_AGENT_EMAIL_REQUESTED';
export const promotionModerationEvent = 'VENDOR_PROMOTION_MODERATION_EMAIL_REQUESTED';
export const vendorConfirmationReminder = 'BOOKING_VENDOR_CONFIRMATION_REMINDER';
export const leasedNotificationTypes = {
  PRODUCT_REVIEW_EMAIL_REQUESTED: 'Product review decision',
  OPTION_SPECIAL_TERMS_EMAIL_REQUESTED: 'Special terms decision',
  [rescheduleAgentEvent]: 'Booking date change decision for agent',
  [promotionModerationEvent]: 'Vendor promotion pause or resume',
  [vendorConfirmationReminder]: 'Vendor booking confirmation reminder',
} as const;
export const notificationNames = { ...bookingNotificationTypes, ...payoutNotificationTypes, ...documentNotificationTypes, ...leasedNotificationTypes };
export type NotificationEvent = keyof typeof notificationNames;
export type MailTemplate = { subject: string; body: string; version: number };
type MailContext = { label: string; recipient: string; reference: string; detail: string };
type Db = Pick<PrismaClient, 'globalSetting'> | Pick<Prisma.TransactionClient, 'globalSetting'>;

export const notificationFields = ['label', 'recipient', 'reference', 'detail'] as const;
const placeholder = /{{\s*([a-zA-Z]+)\s*}}/g;
export const notificationTemplateId = (event: NotificationEvent) => 'platform.mail-template.' + event;

export function isNotificationEvent(event: string): event is NotificationEvent {
  return Object.prototype.hasOwnProperty.call(notificationNames, event);
}

export function defaultNotificationTemplate(event: NotificationEvent): MailTemplate {
  return { version: 0, subject: '{{label}} · {{reference}}',
    body: event === rescheduleAgentEvent
      ? 'Hello {{recipient}},\n\n{{detail}}\nSign in to My bookings to check the current departure and voucher.'
      : 'Hello {{recipient}},\n\n{{detail}}\n\nReference: {{reference}}\nThis notification was sent from your Voya vendor workspace.',
  };
}

export function templateIssue(subject: string, body: string) {
  if (!subject.trim() || subject.length > 180 || /[\r\n]/.test(subject)) return 'Enter a subject of up to 180 characters on one line.';
  if (!body.trim() || body.length > 4000) return 'Enter a message of up to 4,000 characters.';
  const fields = new Set<string>();
  for (const part of [subject, body]) {
    const unmatched = part.replace(placeholder, (_, key: string) => { fields.add(key); return ''; });
    if (/[{}]/.test(unmatched)) return 'Use double braces around a supported field.';
  }
  if ([...fields].some(field => !notificationFields.some(known => known === field))) return 'Use only the fields listed in the template editor.';
  if (!/{{\s*detail\s*}}/.test(body) || !fields.has('reference')) return 'Include {{detail}} in the message and {{reference}} in the subject or message.';
  return null;
}

export function decodeTemplate(event: NotificationEvent, value: unknown): MailTemplate {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'subject' in value && typeof value.subject === 'string' &&
    'body' in value && typeof value.body === 'string' && 'version' in value && typeof value.version === 'number' &&
    Number.isSafeInteger(value.version) && value.version > 0 && !templateIssue(value.subject, value.body)) {
    return { subject: value.subject, body: value.body, version: value.version };
  }
  return defaultNotificationTemplate(event);
}

export async function readNotificationTemplates(db: Db, events: NotificationEvent[]) {
  const ids = events.map(notificationTemplateId);
  const rows = events.length ? await db.globalSetting.findMany({ where: { id: { in: ids } }, select: { id: true, value: true } }) : [];
  const stored = new Map(rows.map(row => [row.id, row.value]));
  return new Map(events.map(event => [event, decodeTemplate(event, stored.get(notificationTemplateId(event)))]));
}

export function renderNotification(template: MailTemplate, context: MailContext) {
  const render = (value: string) => value.replace(placeholder, (_, field: string) => context[field as keyof MailContext] ?? '');
  return { subject: render(template.subject).replace(/[\r\n]+/g, ' '), text: render(template.body) };
}

