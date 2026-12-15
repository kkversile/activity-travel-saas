import { isEmail } from 'class-validator';
import { contactKey, contactFields } from '../common/supply-contact';
import { activeSupplyManager, supplyManagerChoices } from './vendor-invitation';
import type { SupplyContactDto } from './admin-platform-settings.dto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth.types';
import { vendorConfirmationMinutes } from '../common/vendor-editor-rules';
import { decodePlatformControls, platformControlsId, readPlatformControls, type PlatformCompany, type PlatformSla } from '../common/platform-controls';
import {
  decodeTemplate, isNotificationEvent, notificationFields, notificationNames, notificationTemplateId,
  readNotificationTemplates, renderNotification, templateIssue, type MailTemplate, type NotificationEvent,
} from '../common/notification-templates';
import type { PrismaService } from '../prisma/prisma.service';
import { simulationAvailable } from '../bookings/payment-flow';
import { whatsappReady } from '../vendor-tools/report-delivery';
import { reviewWhatsAppConfig } from '../vendor-reviews/review-whatsapp';

function requireEvent(event: string): NotificationEvent {
  if (!isNotificationEvent(event)) throw new NotFoundException('Notification template not found.');
  return event;
}

function validateTemplate(subject: string, body: string) {
  const issue = templateIssue(subject, body);
  if (issue) throw new BadRequestException(issue);
}

async function lockSetting(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))::text AS locked`;
  return tx.globalSetting.findUnique({ where: { id }, select: { value: true } });
}

async function saveSetting(tx: Prisma.TransactionClient, id: string, user: AuthUser, value: Prisma.InputJsonValue) {
  return tx.globalSetting.upsert({
    where: { id }, create: { id, key: id, adminId: user.sub, value },
    update: { adminId: user.sub, value }, select: { id: true },
  });
}

export async function platformSettingsSnapshot(db: PrismaService) {
  const [controls, finance, recurring, testProducts] = await Promise.all([
    readPlatformControls(db),
    db.financeConfiguration.findUnique({ where: { id: 'default' }, select: {
      version: true, paymentCollectionMode: true, baseCurrency: true,
      gstOnCommissionPercent: true, tds194OPercent: true, gstTcsPercent: true,
    } }),
    db.vendorSettlementPolicy.groupBy({
      by: ['cycleMode', 'weeklyDay'], where: { active: true }, _count: { _all: true },
      orderBy: [{ cycleMode: 'asc' }, { weeklyDay: 'asc' }],
    }),
    db.product.count({ where: { isTestData: true, deletedAt: null, tenant: { kind: 'VENDOR' } } }),
  ]);
  const reviewTemplates = reviewWhatsAppConfig()?.templates;
  return { ...controls, finance, vendorConfirmationHours: vendorConfirmationMinutes / 60,
    settlementCycles: recurring.map(row => ({ cycleMode: row.cycleMode, weeklyDay: row.weeklyDay, vendors: row._count._all })),
    testProducts, emailConfigured: Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASSWORD),
    whatsApp: {
      reviewInvitations: reviewTemplates?.has('REQUEST') ?? false,
      reviewReminders: reviewTemplates?.has('REMINDER') ?? false,
      reviewReplies: reviewTemplates?.has('REPLY') ?? false,
      guestManifests: whatsappReady(),
      ...(simulationAvailable() ? { manualManifestDemo: true } : {}),
    },
    notificationTemplateCount: Object.keys(notificationNames).length,
  };
}

export async function updatePlatformControls(db: PrismaService, audit: AuditService, actor: AuthUser, version: number,
  change: { sla: PlatformSla } | { company: PlatformCompany },
) {
  if ('company' in change) {
    const legalName = change.company.legalName.trim();
    const gstin = change.company.gstin.trim().toUpperCase();
    if (gstin && (!legalName || !/^[A-Z0-9]{15}$/.test(gstin))) {
      throw new BadRequestException('Enter the legal entity and a 15-character GSTIN.');
    }
    change = { company: { legalName, gstin } };
  }
  return db.$transaction(async tx => {
    const row = await lockSetting(tx, platformControlsId);
    const before = decodePlatformControls(row?.value);
    if (before.version !== version) throw new ConflictException('Settings changed. Reload the current values before saving.');
    const after = { ...before, ...change, version: before.version + 1 };
    const saved = await saveSetting(tx, platformControlsId, actor, after);
    await audit.write(tx, { actor, action: 'sla' in change ? 'PLATFORM_REVIEW_SLA_UPDATED' : 'PLATFORM_COMPANY_DETAILS_UPDATED',
      entityType: 'GlobalSetting', entityId: saved.id, beforeState: before, afterState: after });
    return after;
  });
}

export async function platformTemplates(db: PrismaService) {
  const events = Object.keys(notificationNames) as NotificationEvent[];
  const templates = await readNotificationTemplates(db, events);
  return { fields: notificationFields, templates: events.map(event => ({ event, label: notificationNames[event], ...templates.get(event)! })) };
}

export async function updatePlatformTemplate(db: PrismaService, audit: AuditService, actor: AuthUser, eventName: string, input: MailTemplate) {
  const event = requireEvent(eventName);
  validateTemplate(input.subject, input.body);
  const id = notificationTemplateId(event);
  return db.$transaction(async tx => {
    const row = await lockSetting(tx, id);
    const before = decodeTemplate(event, row?.value);
    if (before.version !== input.version) throw new ConflictException('This template changed. Reload it before saving.');
    const after = { subject: input.subject.trim(), body: input.body.trim(), version: before.version + 1 };
    const saved = await saveSetting(tx, id, actor, after);
    await audit.write(tx, { actor, action: 'PLATFORM_NOTIFICATION_TEMPLATE_UPDATED', entityType: 'GlobalSetting', entityId: saved.id,
      reason: notificationNames[event], beforeState: before, afterState: after });
    return { event, label: notificationNames[event], ...after };
  });
}

export function previewPlatformTemplate(eventName: string, input: Pick<MailTemplate, 'subject' | 'body'>) {
  const event = requireEvent(eventName);
  validateTemplate(input.subject, input.body);
  return renderNotification({ ...input, version: 0 }, {
    label: notificationNames[event], recipient: 'Anaya Rao', reference: 'VOYA-EXAMPLE', detail: 'This is sample content for the selected notification.',
  });
}


export async function supplyContacts(db: PrismaService) {
  const managers = [{ id: '', fullName: 'Voya Supply team (default)' }, ...await supplyManagerChoices(db)];
  const rows = await db.globalSetting.findMany({
    where: { id: { in: managers.map(manager => contactKey(manager.id)) } }, select: { id: true, value: true },
  });
  const values = new Map(rows.map(row => [row.id, row.value]));
  return managers.map(manager => ({ manager, ...contactFields(values.get(contactKey(manager.id))) }));
}

export function updateSupplyContact(db: PrismaService, audit: AuditService, actor: AuthUser, dto: SupplyContactDto) {
  const fields = contactFields(dto);
  if (fields.email && !isEmail(fields.email)) throw new BadRequestException('Enter a valid business email.');
  const id = contactKey(dto.managerId);
  return db.$transaction(async tx => {
    if (dto.managerId && !await tx.user.findFirst({ where: { ...activeSupplyManager, id: dto.managerId }, select: { id: true } }))
      throw new BadRequestException('Select an active supply manager.');
    const before = contactFields((await lockSetting(tx, id))?.value);
    if (before.version !== dto.version) throw new ConflictException('Contact changed. Reload settings before saving.');
    const after = { ...fields, version: before.version + 1 };
    await saveSetting(tx, id, actor, after);
    await audit.write(tx, { actor, action: 'SUPPLY_CONTACT_UPDATED', entityType: 'GlobalSetting',
      entityId: id, beforeState: before, afterState: after });
    return after;
  });
}
