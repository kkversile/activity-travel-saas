import { ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AdminReportSchedule, AdminReportScheduleFormat, UserRole } from '@prisma/client';
import ExcelJS from 'exceljs';
import nodemailer from 'nodemailer';
import { AuthUser } from '../common/auth.types';
import { spreadsheetCsv } from '../common/csv';
import { PrismaService } from '../prisma/prisma.service';
import { AdminReportsService } from './admin-reports.service';

const DAY = 86400000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const rejectedBeforeDelivery = new Set(['EAUTH', 'EENVELOPE', 'EDNS', 'ETLS', 'EREQUIRETLS', 'EMESSAGE']);

function confirmsSmtpFailure(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const { code, responseCode } = error as { code?: string; responseCode?: number };
  return (responseCode != null && responseCode >= 400 && responseCode < 600) ||
    (code != null && rejectedBeforeDelivery.has(code));
}

function nextWeeklyRun(after: Date) {
  const next = new Date(after);
  next.setUTCHours(3, 30, 0, 0);
  next.setUTCDate(next.getUTCDate() + (8 - next.getUTCDay()) % 7);
  if (next <= after) next.setUTCDate(next.getUTCDate() + 7);
  return next;
}

@Injectable()
export class AdminReportSchedulesService {
  private readonly log = new Logger(AdminReportSchedulesService.name);
  constructor(private readonly prisma: PrismaService, private readonly reports: AdminReportsService) {}

  private smtp() {
    const host = process.env.SMTP_HOST?.trim();
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASSWORD;
    if (!host || !user || !pass) return null;
    const port = Number(process.env.SMTP_PORT || 587);
    return { host, port, secure: port === 465 || process.env.SMTP_SECURE?.toLowerCase() === 'true', auth: { user, pass },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 };
  }

  async list(user: AuthUser) {
    const items = await this.prisma.adminReportSchedule.findMany({ where: { userId: user.sub },
      select: { reportId: true, format: true, enabled: true, nextRunAt: true, lastRunAt: true, lastStatus: true,
        lastAttachmentName: true, lastEmailSubject: true, lastRecipientEmail: true, lastSmtpAcceptedAt: true, lastMessageId: true },
    });
    return { deliveryAvailable: Boolean(this.smtp()), recipientEmail: user.email, items };
  }

  async enable(user: AuthUser, reportId: string, format: AdminReportScheduleFormat) {
    if (!this.reports.list(user).some(report => report.id === reportId)) throw new ForbiddenException('Report access is required.');
    if (!this.smtp()) throw new ServiceUnavailableException('Report email delivery is unavailable.');
    const now = new Date();
    const [schedule] = await this.prisma.$queryRaw<AdminReportSchedule[]>`
      INSERT INTO "AdminReportSchedule" AS schedule
        ("userId", "reportId", "format", "nextRunAt", "updatedAt")
      VALUES (${user.sub}, ${reportId}, ${format}::"AdminReportScheduleFormat", ${nextWeeklyRun(now)}, ${now})
      ON CONFLICT ("userId", "reportId") DO UPDATE SET
        "format" = EXCLUDED."format",
        "enabled" = TRUE,
        "nextRunAt" = CASE WHEN schedule."enabled" THEN schedule."nextRunAt" ELSE EXCLUDED."nextRunAt" END,
        "updatedAt" = EXCLUDED."updatedAt"
      RETURNING *
    `;
    return schedule;
  }

  async pause(user: AuthUser, reportId: string) {
    await this.prisma.$executeRaw`
      UPDATE "AdminReportSchedule"
      SET "enabled" = FALSE,
          "lastStatus" = CASE WHEN "lastStatus" = 'PREPARING' THEN 'CANCELLED'::"AdminReportDeliveryStatus" ELSE "lastStatus" END,
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "userId" = ${user.sub} AND "reportId" = ${reportId}
    `;
    return { enabled: false };
  }

  @Cron(CronExpression.EVERY_MINUTE, { name: 'admin-weekly-reports', waitForCompletion: true })
  async dispatch(now = new Date()) {
    const options = this.smtp();
    if (!options) return;
    const stale = { lastRunAt: { lt: new Date(now.getTime() - 15 * 60000) } };
    await Promise.all([
      this.prisma.adminReportSchedule.updateMany({
        where: { ...stale, lastStatus: 'PREPARING' }, data: { lastStatus: 'FAILED' },
      }),
      this.prisma.adminReportSchedule.updateMany({
        where: { ...stale, lastStatus: 'SENDING' }, data: { lastStatus: 'UNCONFIRMED' },
      }),
    ]);
    const due = await this.prisma.adminReportSchedule.findMany({
      where: { enabled: true, nextRunAt: { lte: now } }, orderBy: { nextRunAt: 'asc' }, take: 20,
    });
    if (!due.length) return;
    const transporter = nodemailer.createTransport(options);
    try {
      for (const schedule of due) {
        const key = { userId: schedule.userId, reportId: schedule.reportId };
        const startedAt = new Date();
        const claimed = await this.prisma.adminReportSchedule.updateMany({
          where: { ...key, enabled: true, nextRunAt: schedule.nextRunAt, format: schedule.format },
          data: { nextRunAt: nextWeeklyRun(now), lastRunAt: startedAt, lastStatus: 'PREPARING',
            lastAttachmentName: null, lastEmailSubject: null, lastRecipientEmail: null, lastSmtpAcceptedAt: null, lastMessageId: null },
        });
        if (!claimed.count) continue;
        const attempt = { ...key, lastRunAt: startedAt };
        const preparation = { ...attempt, lastStatus: 'PREPARING' as const };
        let sending = false;
        let smtpAccepted = false;
        try {
          const account = await this.prisma.user.findUnique({ where: { id: schedule.userId },
            select: { id: true, email: true, role: true, staffRole: true, tenantId: true, active: true, mustChangePassword: true } });
          const actor: AuthUser | null = account?.active && !account.mustChangePassword && [UserRole.ADMIN, UserRole.SUPER_ADMIN].some(role => role === account.role)
            ? { sub: account.id, email: account.email, role: account.role, staffRole: account.staffRole, tenantId: account.tenantId } : null;
          const report = actor && this.reports.list(actor).find(item => item.id === schedule.reportId);
          if (!actor || !report) {
            await this.prisma.adminReportSchedule.updateMany({ where: preparation, data: { enabled: false, lastStatus: 'ACCESS_REVOKED' } });
            continue;
          }
          // Export the last complete reporting week to avoid unbounded catch-up after an outage.
          const monday = nextWeeklyRun(now);
          const lastSlot = monday.getTime() - 7 * DAY;
          const from = isoDay(new Date(lastSlot - 7 * DAY));
          const to = isoDay(new Date(lastSlot - DAY));
          const data = await this.reports.download(actor, schedule.reportId, from, to);
          const rows = [data.columns, ...data.rows];
          let attachment: Buffer;
          if (schedule.format === 'CSV') {
            attachment = Buffer.from(spreadsheetCsv(rows), 'utf8');
          } else {
            const workbook = new ExcelJS.Workbook();
            workbook.addWorksheet('Report').addRows(rows);
            attachment = Buffer.from(await workbook.xlsx.writeBuffer());
          }
          const ext = schedule.format.toLowerCase();
          const snapshot = 'asOf' in data ? data.asOf : null;
          const suffix = snapshot ? snapshot.slice(0, 10) : `${from}_${to}`;
          const periodLabel = snapshot ? 'Current as of ' + suffix : from + ' to ' + to;
          const subject = `Voya ${report.name} · ${periodLabel}`;
          const filename = `voya-${report.id}-${suffix}.${ext}`;
          const readyToSend = await this.prisma.adminReportSchedule.updateMany({
            where: { ...preparation, enabled: true,
              user: { active: true, mustChangePassword: false, email: actor.email, role: actor.role, staffRole: actor.staffRole } },
            data: { lastStatus: 'SENDING', lastAttachmentName: filename, lastEmailSubject: subject, lastRecipientEmail: actor.email },
          });
          if (!readyToSend.count) {
            await this.prisma.adminReportSchedule.updateMany({ where: preparation, data: { lastStatus: 'CANCELLED' } });
            continue;
          }
          sending = true;
          const info = await transporter.sendMail({
            from: { name: process.env.SMTP_FROM_NAME || 'Voya', address: process.env.SMTP_FROM_EMAIL || options.auth.user },
            to: actor.email,
            subject,
            text: `Your weekly Voya report is attached. ${periodLabel} (UTC). Manage delivery in Admin Reports.`,
            attachments: [{ filename, content: attachment }],
          });
          smtpAccepted = info.accepted.length > 0;
          await this.prisma.adminReportSchedule.updateMany({
            where: { ...attempt, lastStatus: { in: ['SENDING', 'UNCONFIRMED'] } },
            data: smtpAccepted
              ? { lastStatus: 'SENT', lastSmtpAcceptedAt: new Date(), lastMessageId: info.messageId || null }
              : { lastStatus: 'UNCONFIRMED' },
          });
        } catch (cause) {
          this.log.warn(`Could not complete weekly report delivery for ${schedule.reportId}`);
          // A disconnected sender can miss the server's reply even after the message is accepted.
          const unconfirmed = smtpAccepted || (sending && !confirmsSmtpFailure(cause));
          await this.prisma.adminReportSchedule.updateMany({
            where: { ...attempt, lastStatus: { in: ['PREPARING', 'SENDING'] } },
            data: { lastStatus: unconfirmed ? 'UNCONFIRMED' : 'FAILED' },
          });
        }
      }
    } finally { transporter.close(); }
  }
}
