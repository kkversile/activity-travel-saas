import { documentVersions, effectiveVersion } from '../vendor/document-health';
import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';
import { OutboxService, OUTBOX_DELIVERY_LEASE_MS } from './outbox.service';
import { hasPermission } from '../common/permissions';
import { createHash } from 'crypto';
import { OutboxEvent, Prisma, ProductRevisionStatus } from '@prisma/client';
import {
  bookingNotificationTypes, documentNotificationTypes, payoutNotificationTypes, leasedNotificationTypes,
  isNotificationEvent, notificationNames, readNotificationTemplates, renderNotification,
  promotionModerationEvent, rescheduleAgentEvent, vendorConfirmationReminder, type MailTemplate, type NotificationEvent,
} from '../common/notification-templates';

import { messagingReady, sendStaffAlert } from './staff-messaging';
import { preference } from '../vendor-tools/team-settings';
import { indiaDay } from '../vendor-tools/report-delivery';

const BOOKING_EVENTS = Object.keys(bookingNotificationTypes);
const PAYOUT_EVENTS = Object.keys(payoutNotificationTypes);
const DOCUMENT_EVENTS = Object.keys(documentNotificationTypes);
// Separate delivery events avoid replaying historical review decisions that the
// old synchronous sender may already have emailed.
const LEASED_EVENTS = Object.keys(leasedNotificationTypes);
const EVENT_TYPES = Object.keys(notificationNames) as NotificationEvent[];

@Injectable()
export class VendorNotificationWorker {
  constructor(private readonly prisma: PrismaService, private readonly outbox: OutboxService) {}

  @Cron('0 0 18 * * *', { timeZone:'Asia/Kolkata' })
  async tomorrow() {
    const day = indiaDay(new Date(Date.now()+86400000));
    const rows = await this.prisma.booking.findMany({where:{serviceDate:new Date(day),status:'CONFIRMED',recordType:'CANONICAL',
      product:{isTestData:false}},select:{vendorTenantId:true,outletId:true},distinct:['vendorTenantId','outletId']});
    if (rows.length) await this.prisma.outboxEvent.createMany({skipDuplicates:true,data:rows.map(b=>({
      id:'checkin-'+day+'-'+b.vendorTenantId+'-'+b.outletId,tenantId:b.vendorTenantId,
      eventType:'VENDOR_CHECKIN_TOMORROW',aggregateType:'VendorOutlet',aggregateId:b.outletId,payload:{day}
    }))});
  }

  @Cron(CronExpression.EVERY_30_SECONDS)
  async dispatch() {
    const host = process.env.SMTP_HOST?.trim();
    const user = process.env.SMTP_USER?.trim();
    const password = process.env.SMTP_PASSWORD;
    const emailReady = !!(host && user && password);
    const mobile = (['Whatsapp','Sms'] as const).filter(messagingReady);
    if (!emailReady && !mobile.length) return;

    const port = Number(process.env.SMTP_PORT || 587);
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465,
      auth: { user, pass: password },
      connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 30000,
    });
    const from = { name: process.env.SMTP_FROM_NAME?.trim() || 'Voya', address: process.env.SMTP_FROM_EMAIL?.trim() || user || '' };
    const templates = await readNotificationTemplates(this.prisma, EVENT_TYPES);
    await this.outbox.requeueExpiredProcessing(LEASED_EVENTS);
    const events = await this.outbox.claimPending(25, emailReady ? EVENT_TYPES : EVENT_TYPES.filter(e=>e!==rescheduleAgentEvent), LEASED_EVENTS);
    for (const event of events) {
      try {
        const payload = event.payload && typeof event.payload === 'object' ? event.payload as Record<string, unknown> : {};
        if (payload.qaOnlyTestFixture === true) {
          await this.outbox.markProcessed(event.id);
          continue;
        }
        if (!isNotificationEvent(event.eventType)) {
          await this.outbox.markProcessed(event.id);
          continue;
        }
        const template = templates.get(event.eventType)!;
        if (event.eventType === rescheduleAgentEvent) {
          await this.notifyRescheduleAgent(event, transporter, from, template);
          await this.outbox.markProcessed(event.id);
          continue;
        }
        const result = await this.resolveVendor(event);
        if (!result) {
          await this.outbox.markProcessed(event.id);
          continue;
        }
        const { tenantId, outletId, preferenceKey, label, reference, detail } = result;
        const setting = await this.prisma.globalSetting.findFirst({
          where: { tenantId, key: 'vendor_notification_preferences' },
          select: { value: true },
        });
        const preferences = setting?.value && typeof setting.value === 'object'
          ? setting.value as Record<string, unknown>
          : {};
        const email = emailReady && preference(preferences, preferenceKey);
        const other = mobile.filter(c=>preference(preferences, preferenceKey.replace(/Email$/,c)));
        if (!email && !other.length) {
          await this.outbox.markProcessed(event.id);
          continue;
        }

        const recipients = await this.prisma.user.findMany({
          where: { tenantId, role: 'VENDOR', active: true, OR: [
            { organizationRole: 'OWNER' },
            ...(outletId ? [{ outletAccess: { some: { tenantId, outletId, active: true, ...(preferenceKey === 'reviewEmail' ? { outlet: { status: 'ACTIVE' as const } } : {}) } } }] : []),
          ] },
          orderBy: [{ organizationRole: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, email: true, fullName: true, organizationRole: true },
        });
        if (recipients.length) {
          const permission = preferenceKey === 'payoutEmail' ? 'payout.view' : preferenceKey === 'documentExpiryEmail' ? 'document.view' : preferenceKey === 'reviewEmail' ? 'product.edit' : 'booking.view.vendor';
          const isReminder = event.eventType === vendorConfirmationReminder;
          const receiptField = isReminder ? 'reminderEmailReceipts' : 'reviewEmailReceipts';
          const saved = payload[receiptField];
          const delivered = new Set(Array.isArray(saved) ? saved.filter((key): key is string => typeof key === 'string') : []);
          for (const recipient of recipients.filter((recipient) => hasPermission({ role: 'VENDOR', organizationRole: recipient.organizationRole }, permission))) {
            for (const channel of other) {
              await sendStaffAlert(channel,{id:event.id,tenantId,staffId:recipient.id,event:event.eventType,label,reference});
            }
            if (!email) continue;
            const receipt = createHash('sha256').update(`${recipient.id}:${recipient.email.trim().toLowerCase()}`).digest('hex');
            if ((preferenceKey === 'reviewEmail' || isReminder) && delivered.has(receipt)) continue;
            await transporter.sendMail({ from, to: recipient.email,
              ...renderNotification(template, { label, reference, detail, recipient: recipient.fullName }),
            });
            if (preferenceKey === 'reviewEmail' || isReminder) {
              const firstDelivery = delivered.size === 0;
              delivered.add(receipt);
              const data = { payload: { ...payload, [receiptField]: [...delivered] } as Prisma.InputJsonValue,
                availableAt: new Date(Date.now() + OUTBOX_DELIVERY_LEASE_MS) };
              if (isReminder && firstDelivery && event.aggregateId) {
                await this.prisma.$transaction([
                  this.prisma.outboxEvent.update({ where: { id: event.id }, data }),
                  this.prisma.bookingEvent.create({ data: { bookingId: event.aggregateId, eventType: 'VENDOR_CONFIRMATION_REMINDER_SENT',
                    metadata: { vendorTenantId: tenantId, deadline: String(payload.deadline) } } }),
                ]);
              } else {
                await this.prisma.outboxEvent.update({ where: { id: event.id }, data });
              }
            }
          }
        }
        await this.outbox.markProcessed(event.id);
      } catch (error) {
        await this.outbox.retryOrFail(event, error instanceof Error ? error.message : String(error));
      }
    }
  }

  private async notifyRescheduleAgent(event: OutboxEvent, transporter: ReturnType<typeof nodemailer.createTransport>,
    from: { name: string; address: string }, template: MailTemplate) {
    if (!event.tenantId || !event.aggregateId || event.aggregateType !== 'BookingRescheduleRequest') return;
    const staffAmendment = event.payload != null && typeof event.payload === 'object'
      && 'notifyBookingAgent' in event.payload && event.payload.notifyBookingAgent === true;
    const request = await this.prisma.bookingRescheduleRequest.findFirst({
      where: { id: event.aggregateId, booking: { agentTenantId: event.tenantId }, status: { in: ['APPROVED', 'REJECTED'] } },
      select: { requestedById: true, status: true, requestedSession: true, booking: { select: { bookingCode: true, agentUserId: true } } },
    });
    if (!request) return;
    const recipientId = staffAmendment ? request.booking.agentUserId : request.requestedById;
    if (!recipientId || (staffAmendment && request.status !== 'APPROVED')) return;
    const recipient = await this.prisma.user.findFirst({
      where: { id: recipientId, tenantId: event.tenantId, active: true, role: 'TRAVEL_AGENT' },
      select: { email: true, fullName: true, organizationRole: true },
    });
    if (!recipient || !hasPermission({ role: 'TRAVEL_AGENT', organizationRole: recipient.organizationRole }, 'booking.view.own')) return;
    const approved = request.status === 'APPROVED';
    const date = (request.requestedSession as { serviceDate: string }).serviceDate.slice(0, 10);
    const reference = request.booking.bookingCode;
    const detail = staffAmendment ? `Voya moved booking ${reference} to the departure on ${date}.`
      : approved ? `Your requested departure on ${date} was approved for booking ${reference}.`
      : `The requested departure on ${date} was declined for booking ${reference}.`;
    const label = staffAmendment ? 'Booking date changed' : `Booking date change ${approved ? 'approved' : 'declined'}`;
    await transporter.sendMail({ from, to: recipient.email,
      ...renderNotification(template, { label, reference, detail, recipient: recipient.fullName }),
    });
  }

  private async resolveVendor(event: { tenantId: string | null; eventType: string; aggregateType: string; aggregateId: string | null; payload: unknown }) {
    if (event.eventType === 'VENDOR_NEW_GUEST_REVIEW' && event.tenantId && event.aggregateId) {
      const review = await this.prisma.vendorReview.findFirst({where:{id:event.aggregateId,tenantId:event.tenantId,status:'PUBLISHED',product:{isTestData:false}},
        select:{product:{select:{outletId:true,productCode:true}}}});
      if (!review) return null;
      return {tenantId:event.tenantId,outletId:review.product.outletId,preferenceKey:'guestReviewEmail',label:'New guest review',
        reference:review.product.productCode,detail:'A guest review is now visible. Open Reviews to read it and reply.'};
    }
    if (event.eventType === 'VENDOR_CHECKIN_TOMORROW' && event.tenantId) {
      const day = (event.payload as {day:string}).day;
      if (day!==indiaDay(new Date(Date.now()+86400000))) return null;
      return {tenantId:event.tenantId,outletId:event.aggregateId,preferenceKey:'checkinEmail',label:'Guest check-in reminder',
        reference:day,detail:'Check tomorrow’s guest list and departure times in Bookings.'};
    }
    if (event.eventType === vendorConfirmationReminder) {
      if (!event.tenantId || !event.aggregateId || event.aggregateType !== 'Booking') return null;
      const deadlineText = (event.payload as { deadline?: unknown } | null)?.deadline;
      const now = new Date();
      if (typeof deadlineText !== 'string' || !(Date.parse(deadlineText) > now.getTime())) return null;
      const deadline = new Date(deadlineText);
      const booking = await this.prisma.booking.findFirst({
        where: { id: event.aggregateId, vendorTenantId: event.tenantId, status: 'PENDING_VENDOR_CONFIRMATION',
          confirmationDueAt: deadline, product: { isTestData: false } },
        select: { bookingCode: true, outletId: true },
      });
      if (!booking) return null;
      const due = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short',
        hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(deadline);
      return { tenantId: event.tenantId, outletId: booking.outletId, preferenceKey: 'acceptanceEmail',
        label: 'Booking confirmation reminder', reference: booking.bookingCode,
        detail: `Accept or decline booking ${booking.bookingCode} in the vendor portal by ${due}.` };
    }
    if (event.eventType === promotionModerationEvent) {
      if (!event.tenantId || !event.aggregateId || event.aggregateType !== 'Promotion') return null;
      const payload = event.payload as { active?: unknown; reason?: unknown; publicCode?: unknown } | null;
      if (typeof payload?.active !== 'boolean' || (payload.active ? payload.reason !== null : typeof payload.reason !== 'string' || !payload.reason)) return null;
      const promotion = await this.prisma.promotion.findFirst({
        where: {
          id: event.aggregateId, active: payload.active, adminPauseReason: payload.active ? null : String(payload.reason),
          product: { tenantId: event.tenantId, deletedAt: null, isTestData: false },
        },
        select: { name: true, product: { select: { productCode: true, outletId: true } } },
      });
      if (!promotion) return null;
      const action = payload.active ? 'resumed' : 'paused';
      return {
        tenantId: event.tenantId, outletId: promotion.product.outletId, preferenceKey: 'reviewEmail',
        label: `Promotion ${action}`, reference: typeof payload.publicCode === 'string' ? payload.publicCode : promotion.product.productCode,
        detail: `Voya Admin ${action} your promotion “${promotion.name}”.${payload.active ? '' : `\nReason: ${payload.reason}`}\nSign in to Promotions to see the current status.`,
      };
    }
    if (event.eventType === 'OPTION_SPECIAL_TERMS_EMAIL_REQUESTED') {
      if (!event.tenantId || !event.aggregateId || event.aggregateType !== 'OptionSpecialTerms') return null;
      const request = await this.prisma.optionSpecialTerms.findFirst({
        where: { id: event.aggregateId, product: { tenantId: event.tenantId, deletedAt: null } },
        include: { product: { select: { productCode: true, outletId: true } } },
      });
      const decision = (event.payload as { decision?: string } | null)?.decision;
      if (!request || (decision !== 'APPROVED' && decision !== 'REJECTED')) return null;
      return { tenantId: event.tenantId, outletId: request.product.outletId, preferenceKey: 'reviewEmail',
        label: decision === 'APPROVED' ? 'Special terms approved' : 'Special terms rejected', reference: request.product.productCode,
        detail: `${request.optionName} · ${request.activityFrom.toISOString().slice(0, 10)} to ${request.activityTo.toISOString().slice(0, 10)}\nSupply manager comment: ${request.decisionComment}\nSign in to view the request and current pricing terms.` };
    }
    if (event.eventType === 'PRODUCT_REVIEW_EMAIL_REQUESTED') {
      const payload = event.payload && typeof event.payload === 'object' ? event.payload as Record<string, unknown> : {};
      if (!event.tenantId || event.aggregateType !== 'ProductRevision' || !event.aggregateId || payload.revisionId !== event.aggregateId
        || typeof payload.productId !== 'string' || !['APPROVED', 'REJECTED'].includes(String(payload.decision))) return null;
      const approved = payload.decision === 'APPROVED';
      const revision = await this.prisma.productRevision.findFirst({
        where: { id: event.aggregateId, productId: payload.productId, product: { tenantId: event.tenantId, deletedAt: null }, status: { in: approved ? [ProductRevisionStatus.PUBLISHED, ProductRevisionStatus.SUPERSEDED] : [ProductRevisionStatus.REJECTED] } },
        select: { versionNumber: true, productName: true, rejectionReason: true, product: { select: { productCode: true, outletId: true } } },
      });
      if (!revision) return null;
      return {
        tenantId: event.tenantId, outletId: revision.product.outletId, preferenceKey: 'reviewEmail',
        label: approved ? 'Product approved' : 'Product changes requested',
        reference: `${revision.product.productCode} · v${revision.versionNumber}`,
        detail: `${revision.productName}: revision v${revision.versionNumber} was ${approved ? 'approved' : 'rejected'}.${!approved && revision.rejectionReason ? ` Reviewer note: ${revision.rejectionReason}` : ''}\n${approved ? 'Sign in to Products to view the reviewed revision and current product status.' : 'Sign in to Products, address the reviewer note, and resubmit your revision.'}`,
      };
    }
    if (event.eventType.startsWith('VENDOR_DOCUMENT_EXPIRY_REMINDER_') && event.aggregateType === 'VendorDocumentVersion' && event.aggregateId && event.tenantId) {
      const version = await this.prisma.vendorDocumentVersion.findFirst({
        where: { id: event.aggregateId, vendorDocument: { tenantId: event.tenantId } },
        select: { expiresAt: true, vendorDocument: { select: { type: true, versions: documentVersions } } },
      });
      if (!version || effectiveVersion(version.vendorDocument)?.id !== event.aggregateId) return null;
      const days = Number(event.eventType.split('_').at(-1));
      return {
        tenantId: event.tenantId,
        outletId: null,
        preferenceKey: 'documentExpiryEmail',
        label: `Document expires in ${days} days`,
        reference: version.vendorDocument.type.replaceAll('_', ' '),
        detail: `Your verified ${version.vendorDocument.type.replaceAll('_', ' ').toLowerCase()} expires on ${version.expiresAt?.toISOString().slice(0, 10) || 'the recorded expiry date'}. Upload a renewed document in Business profile & KYC.`,
      };
    }
    if (DOCUMENT_EVENTS.includes(event.eventType) && event.aggregateType === 'Product' && event.aggregateId && event.tenantId) {
      const product = await this.prisma.product.findFirst({
        where: { id: event.aggregateId, tenantId: event.tenantId },
        select: { outletId: true, productCode: true, currentRevision: { select: { productName: true } } },
      });
      if (!product) return null;
      const paused = event.eventType === 'PRODUCT_AUTO_PAUSED_DOCUMENT_EXPIRY';
      const payload = event.payload && typeof event.payload === 'object' ? event.payload as Record<string, unknown> : {};
      const documentTypes = Array.isArray(payload.documentTypes) ? payload.documentTypes.map((type) => String(type).replaceAll('_', ' ').toLowerCase()).join(', ') : 'required vendor documents';
      return {
        tenantId: event.tenantId,
        outletId: product.outletId,
        preferenceKey: 'documentExpiryEmail',
        label: paused ? 'Product sales paused · documents need attention' : 'Product sales resumed · documents verified',
        reference: product.productCode,
        detail: `${product.currentRevision?.productName || product.productCode}: ${paused ? `sales were paused because these required documents need renewal or verification: ${documentTypes}` : `sales resumed after required documents were verified and found valid: ${documentTypes}`}${payload.reason ? `. ${String(payload.reason)}` : ''}`,
      };
    }
    if (BOOKING_EVENTS.includes(event.eventType) && event.aggregateType === 'Booking' && event.aggregateId) {
      const booking = await this.prisma.booking.findUnique({
        where: { id: event.aggregateId },
        select: { vendorTenantId: true, outletId: true, bookingCode: true, status: true, serviceDate: true },
      });
      if (!booking) return null;
      const acceptance = ['VENDOR_ACCEPTANCE_REQUESTED','BOOKING_FAILOVER_PENDING_VENDOR'].includes(event.eventType);
      if (acceptance && (booking.status!=='PENDING_VENDOR_CONFIRMATION' || (event.eventType==='VENDOR_ACCEPTANCE_REQUESTED' && event.tenantId!==booking.vendorTenantId))) return null;
      const isCancellation = event.eventType.includes('CANCEL');
      const isReschedule = event.eventType === 'BOOKING_RESCHEDULE_APPROVED';
      const payload = event.payload && typeof event.payload === 'object' ? event.payload as Record<string, unknown> : {};
      const serviceDate = isReschedule && typeof payload.serviceDate === 'string'
        ? payload.serviceDate.slice(0, 10) : booking.serviceDate.toISOString().slice(0, 10);
      return {
        tenantId: booking.vendorTenantId,
        outletId: booking.outletId,
        preferenceKey: acceptance ? 'acceptanceEmail' : isCancellation ? 'cancellationEmail' : 'bookingEmail',
        label: acceptance ? 'Booking needs your acceptance' : isCancellation ? 'Booking cancelled' : isReschedule ? 'Booking date changed' : 'Booking update',
        reference: booking.bookingCode,
        detail: isReschedule ? `Booking ${booking.bookingCode} moved to ${serviceDate}. Sign in to view the current departure.`
          : `Booking ${booking.bookingCode} is now ${booking.status.replaceAll('_', ' ').toLowerCase()}. Service date: ${serviceDate}.${payload.reason ? ` Reason: ${String(payload.reason)}` : ''}`,
      };
    }
    if (PAYOUT_EVENTS.includes(event.eventType) && event.tenantId) {
      const record = event.aggregateId && event.aggregateType === 'Payout'
        ? await this.prisma.payout.findFirst({ where: { id: event.aggregateId, tenantId: event.tenantId }, select: { outletId: true } })
        : event.aggregateId && event.aggregateType === 'SettlementBatch'
          ? await this.prisma.settlementBatch.findFirst({ where: { id: event.aggregateId, vendorTenantId: event.tenantId }, select: { outletId: true } })
          : null;
      const payload = event.payload && typeof event.payload === 'object' ? event.payload as Record<string, unknown> : {};
      const reference = event.aggregateId || String(payload.batchCode || payload.payoutId || 'payout');
      const label = event.eventType === 'PAYOUT_RELEASE_FAILED' || event.eventType === 'PAYOUT_RECONCILIATION_REQUIRED'
        ? 'Payout needs attention'
        : 'Payout update';
      const amount = payload.amount ?? payload.netPayable ?? payload.expectedAmount;
      return {
        tenantId: event.tenantId,
        outletId: record?.outletId ?? null,
        preferenceKey: 'payoutEmail',
        label,
        reference,
        detail: `${event.eventType.replaceAll('_', ' ').toLowerCase()}${amount === undefined ? '' : ` · ${String(amount)} ${String(payload.currency || 'INR')}`}${payload.reason ? `. ${String(payload.reason)}` : ''}`,
      };
    }
    return null;
  }
}
