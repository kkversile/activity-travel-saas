import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { reviewUrl } from './review-invite';
import { reviewWhatsAppConfig } from './review-whatsapp';

const bookingSelect = {
  vendorTenantId:true, status: true, customerEmail: true, agentTenantId: true,
  product: { select: { isTestData: true, currentRevision: { select: { productName: true } } } },
  travellers: { where: { isLead: true }, take: 1, select: { email: true, phone: true, reviewWhatsApp: true } },
  guestReview: { select: { status: true, vendorReply: true } },
} satisfies Prisma.BookingSelect;
const include = { invite: { select: { expiresAt: true, booking: { select: bookingSelect } } } } as const;
type Job = Prisma.ReviewDeliveryGetPayload<{ include: typeof include }>;

export function recipient(job: Job) {
  const booking = job.invite.booking;
  const lead = booking.travellers[0];
  if (booking.status !== 'COMPLETED' || booking.product.isTestData) return;
  if (job.kind === 'REPLY') {
    if (booking.guestReview?.status !== 'PUBLISHED' || !booking.guestReview.vendorReply) return;
  } else if (booking.guestReview || job.invite.expiresAt <= new Date()) return;
  if (job.channel === 'WHATSAPP') {
    const phone = lead?.phone?.replace(/[\s()-]/g, '');
    if (!lead?.reviewWhatsApp || !phone) return;
    if (/^[6-9]\d{9}$/.test(phone)) return '91' + phone;
    return /^\+[1-9]\d{7,14}$/.test(phone) ? phone.slice(1) : undefined;
  }
  // The agent's billing address is not a guest contact.
  const email = lead?.email?.trim() || (!booking.agentTenantId && booking.customerEmail?.trim());
  return email && /^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(email) ? email : undefined;
}

@Injectable()
export class ReviewDeliveryWorker {
  private log = new Logger(ReviewDeliveryWorker.name);
  constructor(private db: PrismaService) {}

  @Cron('0 * * * * *', { waitForCompletion: true })
  async deliver() {
    const env = process.env;
    const whatsapp = reviewWhatsAppConfig(env);
    const channels: Prisma.ReviewDeliveryWhereInput[] = [];
    if (env.REVIEW_EMAIL_ENABLED === 'true' && env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD) channels.push({ channel: 'EMAIL' });
    if (whatsapp?.templates.size) channels.push({ channel: 'WHATSAPP', kind: { in: [...whatsapp.templates.keys()] } });
    if (!channels.length) return;
    const jobs = await this.db.reviewDelivery.findMany({ where: { OR: channels, state: 'QUEUED', dueAt: { lte: new Date() } },
      select: { id: true, dueAt: true }, take: 25, orderBy: { dueAt: 'asc' } });
    for (const item of jobs) {
      const dueAt = new Date(Date.now() + 180000);
      const claim = await this.db.reviewDelivery.updateMany({ where: { ...item, state: 'QUEUED' },
        data: { dueAt, attempts: { increment: 1 } } });
      if (!claim.count) continue;
      const job = await this.db.reviewDelivery.findUnique({ where: { id: item.id }, include });
      if (!job || job.state !== 'QUEUED') continue;
      const to = recipient(job);
      const where = { id: item.id, dueAt, state: 'QUEUED' };
      try {
        let eligible = Boolean(to);
        if (eligible && job.kind === 'REMINDER') {
          const initial = await this.db.reviewDelivery.findFirst({ where: { inviteId: job.inviteId, channel: job.channel, kind: 'REQUEST' } });
          const earliestReminder = initial?.sentAt ? +initial.sentAt + 3 * 86400000 : 0;
          if (initial?.state === 'QUEUED' || earliestReminder > Date.now()) {
            const nextCheck = initial?.state === 'QUEUED' ? Math.max(+initial.dueAt, Date.now() + 15 * 60000) : earliestReminder;
            await this.db.reviewDelivery.updateMany({ where, data: { dueAt: new Date(nextCheck), attempts: 0 } });
            continue;
          }
          eligible = initial?.state === 'SENT';
        }
        if (eligible) await this.send(job, to!, whatsapp);
        await this.db.reviewDelivery.updateMany({ where, data: eligible ? { state: 'SENT', sentAt: new Date() } : { state: 'SKIPPED' } });
      } catch {
        this.log.warn('Review delivery failed for job ' + item.id);
        await this.db.reviewDelivery.updateMany({ where, data: { state: job.attempts >= 5 ? 'FAILED' : 'QUEUED',
          dueAt: new Date(Date.now() + 60000 * 2 ** job.attempts) } });
      }
    }
  }

  private async send(job: Job, to: string, whatsapp: ReturnType<typeof reviewWhatsAppConfig>) {
    const env = process.env;
    const product = job.invite.booking.product.currentRevision?.productName || 'your activity';
    const url = reviewUrl(job.inviteId);
    const reply = job.kind === 'REPLY';
    const saved = job.invite.booking.vendorTenantId && await this.db.globalSetting.findFirst({
      where:{tenantId:job.invite.booking.vendorTenantId,key:'vendor_booking_defaults'},select:{value:true}
    });
    const language = (saved && (saved.value as {language?:string})?.language) || 'en';
    const copy = language==='hi' ? ['आपके होस्ट ने आपकी समीक्षा का जवाब दिया','आपका अनुभव कैसा रहा?','अपनी समीक्षा लिखना न भूलें','आपके होस्ट का जवाब','अपना अनुभव साझा करें','निजी लिंक या QR कोड का उपयोग करें। लिंक की समाप्ति तिथि'] :
      language==='ml' ? ['നിങ്ങളുടെ അവലോകനത്തിന് മറുപടി ലഭിച്ചു','നിങ്ങളുടെ അനുഭവം എങ്ങനെയായിരുന്നു?','അവലോകനം എഴുതാൻ ഓർമ്മപ്പെടുത്തൽ','നിങ്ങളുടെ ആതിഥേയന്റെ മറുപടി','നിങ്ങളുടെ അനുഭവം പങ്കുവെക്കൂ','സ്വകാര്യ ലിങ്കോ QR കോഡോ ഉപയോഗിക്കുക. ലിങ്കിന്റെ കാലാവധി അവസാനിക്കുന്ന തീയതി'] : null;
    const subject = copy ? copy[reply?0:job.kind==='REQUEST'?1:2] : reply ? 'Your host replied to your review' : job.kind === 'REQUEST' ? 'How was your experience?' : 'A reminder to review your experience';
    if (job.channel === 'WHATSAPP') {
      const name = whatsapp?.templates.get(job.kind);
      if (!whatsapp || !name) throw new Error('Missing review template or endpoint');
      const params = [product, reply ? job.invite.booking.guestReview!.vendorReply! : url];
      const res = await fetch(whatsapp.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Authorization: 'Bearer ' + whatsapp.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: {
          name, language: { code: language === 'en' ? env.REVIEW_WHATSAPP_LANGUAGE || 'en' : language },
          components: [{ type: 'body', parameters: params.map(text => ({ type: 'text', text: text.replace(/\s+/g, ' ').slice(0, 800) })) }],
        } }) });
      if (!res.ok) throw new Error('Provider declined delivery');
      return;
    }
    const port = Number(env.SMTP_PORT || 587);
    const transport = nodemailer.createTransport({ host: env.SMTP_HOST, port, secure: port === 465 || env.SMTP_SECURE === 'true',
      requireTLS: true, auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }, connectionTimeout: 15000, socketTimeout: 30000 });
    const text = copy ? (reply ? copy[3]+' · '+product+'\n\n'+job.invite.booking.guestReview!.vendorReply :
      copy[4]+' · '+product+'\n\n'+url+'\n\n'+copy[5]+' '+job.invite.expiresAt.toISOString().slice(0,10)) : reply ? 'Your host replied about ' + product + '\n\n' + job.invite.booking.guestReview!.vendorReply :
      'Tell us about ' + product + '. Use the private link or scan the attached QR code.\n\n' + url +
      '\n\nThis link expires on ' + job.invite.expiresAt.toISOString().slice(0, 10) + '. Please keep it private.';
    await transport.sendMail({ from: env.SMTP_FROM_EMAIL || env.SMTP_USER, to, subject, text,
      attachments: reply ? [] : [{ filename: 'review.png', content: await QRCode.toBuffer(url, { width: 360 }) }] });
  }
}
