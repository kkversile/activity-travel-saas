import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { TenantKind, UserRole } from '@prisma/client';
import nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';
import { OnboardingEmailAudience, OnboardingEmailKind, onboardingEmailCopy, renderVoyaOnboardingEmailHtml } from './onboarding-email-template';

@Injectable()
export class OnboardingEmailService {
  constructor(private readonly prisma: PrismaService) {}

  async notifySubmitted(tenantId: string, vendorName?: string | null) {
    const configured = (process.env.ONBOARDING_ADMIN_EMAIL || '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
    const admins = await this.prisma.user.findMany({ where: { role: { in: [UserRole.ADMIN, UserRole.SUPER_ADMIN] }, active: true }, select: { email: true } });
    const recipient = [...new Set(configured.length ? configured : admins.map((admin) => admin.email.toLowerCase()))];
    if (!recipient.length) throw new ServiceUnavailableException('No active administrator or configured onboarding notification recipient is available');
    const name = vendorName?.trim() || await this.vendorName(tenantId);
    await this.send(recipient, name, 'SUBMITTED', 'SUBMITTED', null, 'ADMIN');
  }

  async notifyReview(tenantId: string, kind: OnboardingEmailKind, status: string, reason?: string | null) {
    const vendor = await this.vendorContact(tenantId);
    if (!vendor?.email) throw new ServiceUnavailableException('Vendor email is not available for onboarding notification');
    await this.send(vendor.email, vendor.name, kind, status, reason);
  }

  async notifyInvitation(email: string, vendorName: string, setupUrl: string) {
    await this.deliver({ to: email, subject: 'Set up your Voya vendor account',
      text: `Hello ${vendorName},\n\nYour Voya vendor account is ready for setup. Open ${setupUrl} and request a code using this email address. After setting your password, you can complete vendor onboarding in Partner Hub.` });
  }

  private async vendorContact(tenantId: string) {
    const tenant = await this.prisma.tenant.findFirst({ where: { id: tenantId, kind: TenantKind.VENDOR }, select: { name: true, users: { where: { role: UserRole.VENDOR, organizationRole: 'OWNER', active: true }, orderBy: { createdAt: 'asc' }, take: 1, select: { email: true, fullName: true } } } });
    const user = tenant?.users[0];
    return user ? { email: user.email, name: user.fullName || tenant.name } : null;
  }

  private async vendorName(tenantId: string) {
    const tenant = await this.prisma.tenant.findFirst({ where: { id: tenantId, kind: TenantKind.VENDOR }, select: { name: true } });
    return tenant?.name || 'Voya vendor';
  }

  private async send(to: string | string[], vendorName: string, kind: OnboardingEmailKind, status: string, reason?: string | null, audience: OnboardingEmailAudience = 'VENDOR') {
    const copy = onboardingEmailCopy(kind);
    const greeting = audience === 'ADMIN' ? 'Hello Voya Admin Team,' : `Hello ${vendorName},`;
    const signInMessage = audience === 'ADMIN' ? 'Please sign in to your Voya Admin Console to review the latest vendor onboarding application.' : 'Please sign in to your Voya Vendor Console to view the latest application status and continue the onboarding process.';
    await this.deliver({ to, subject: copy.subject, text: `${copy.heading}\n\n${greeting}\n\n${copy.intro}\n\nApplication status: ${status.replaceAll('_', ' ')}${reason ? `\n\nReviewer note: ${reason}` : ''}\n\n${signInMessage}`, html: renderVoyaOnboardingEmailHtml({ kind, vendorName, status, reason, audience }) });
  }

  private async deliver(mail: { to: string | string[]; subject: string; text: string; html?: string }) {
    const smtpHost = process.env.SMTP_HOST?.trim();
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPassword = process.env.SMTP_PASSWORD;
    if (!smtpHost || !smtpUser || !smtpPassword) throw new ServiceUnavailableException('Email delivery is not configured');
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
    const transporter = nodemailer.createTransport({ host: smtpHost, port, secure, auth: { user: smtpUser, pass: smtpPassword }, connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 30000 });
    try {
      await transporter.sendMail({ from: { name: process.env.SMTP_FROM_NAME?.trim() || 'Voya', address: process.env.SMTP_FROM_EMAIL?.trim() || smtpUser }, ...mail });
    } catch (error) {
      console.error('Onboarding email delivery failed', error instanceof Error ? error.message : error);
      throw new ServiceUnavailableException('Onboarding email delivery failed');
    }
  }
}
