import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import nodemailer from 'nodemailer';
import { decryptSecret, encryptSecret } from '../common/secret-crypto';
import { PrismaService } from '../prisma/prisma.service';
import { growthTestOrigin, providerJson, storefrontBase } from './growth-providers';

const linkLifetime = 90 * 24 * 60 * 60 * 1000;
const deliveryLease = 120_000;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class WebsiteManageLinksService {
  private readonly log = new Logger(WebsiteManageLinksService.name);

  constructor(private readonly db: PrismaService) {}

  async issue(tx: Prisma.TransactionClient, orderId: string, serviceDate: Date) {
    const token = randomBytes(32).toString('base64url');
    await tx.vendorWebsiteManageLink.create({ data: {
      orderId, tokenHash: hash(token), pendingToken: encryptSecret(token),
      expiresAt: new Date(Math.max(Date.now(), serviceDate.getTime()) + linkLifetime),
    } });
  }

  async bookingId(token?: string) {
    const invalid = () => new NotFoundException('This booking link is invalid or has expired.');
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalid();
    const grant = await this.db.vendorWebsiteManageLink.findUnique({ where: { tokenHash: hash(token) },
      select: { expiresAt: true, order: { select: { bookingId: true, status: true } } } });
    if (!grant?.order.bookingId || grant.expiresAt <= new Date() || grant.order.status !== 'CONFIRMED') throw invalid();
    return grant.order.bookingId;
  }

  @Cron('*/15 * * * * *', { waitForCompletion: true })
  async deliver() {
    const now = new Date();
    await this.db.vendorWebsiteManageLink.updateMany({
      where: { expiresAt: { lte: now }, pendingToken: { not: null } }, data: { pendingToken: null },
    });
    const fixture = growthTestOrigin();
    const host = process.env.SMTP_HOST?.trim();
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASSWORD;
    if (!fixture && (!host || !user || !pass)) return;
    const port = Number(process.env.SMTP_PORT || 587);
    const mailer = !fixture && nodemailer.createTransport({ host, port,
      secure: process.env.SMTP_SECURE?.toLowerCase() === 'true' || port === 465, requireTLS: true,
      auth: { user, pass }, connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 30000 });
    const rows = await this.db.vendorWebsiteManageLink.findMany({
      where: { pendingToken: { not: null }, expiresAt: { gt: now }, nextAttempt: { lte: now } },
      orderBy: { nextAttempt: 'asc' }, take: 10,
      include: { order: { select: { booking: { select: { customerEmail: true, bookingCode: true } } } } },
    });
    for (const row of rows) {
      const booking = row.order.booking;
      if (!booking?.customerEmail || !row.pendingToken) continue;
      const lease = new Date(Date.now() + deliveryLease);
      const claimed = await this.db.vendorWebsiteManageLink.updateMany({
        where: { orderId: row.orderId, nextAttempt: row.nextAttempt, pendingToken: { not: null }, expiresAt: { gt: new Date() } },
        data: { nextAttempt: lease, attempts: { increment: 1 } },
      });
      if (!claimed.count) continue;
      try {
        const subject = 'Your Voya booking ' + booking.bookingCode;
        const url = storefrontBase() + '/manage-booking#' + decryptSecret(row.pendingToken);
        const text = [
          'Your booking ' + booking.bookingCode + ' is confirmed.', '',
          'Open this private link to view your booking, download your voucher or manage changes:', url, '',
          'Keep this email. Anyone with the link can manage this booking.',
        ].join('\n');
        const message = { to: booking.customerEmail, subject, text };
        if (fixture) await providerJson(fixture + '/test/mail', { method: 'POST',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...message, orderId: row.orderId }) }, 'Email fixture');
        else if (mailer) {
          await mailer.sendMail({ ...message, from: { name: process.env.SMTP_FROM_NAME?.trim() || 'Voya',
            address: process.env.SMTP_FROM_EMAIL?.trim() || user! } });
        }
        await this.db.vendorWebsiteManageLink.updateMany({ where: { orderId: row.orderId, nextAttempt: lease },
          data: { deliveredAt: new Date(), pendingToken: null } });
      } catch {
        this.log.warn('Manage-booking email will retry for website order ' + row.orderId);
        await this.db.vendorWebsiteManageLink.updateMany({ where: { orderId: row.orderId, nextAttempt: lease },
          data: { nextAttempt: new Date(Date.now() + Math.min(60, 2 ** Math.min(row.attempts, 6)) * 60_000) } });
      }
    }
  }
}
