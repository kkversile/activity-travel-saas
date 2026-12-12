import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { GroqProvider } from '../activity-ai/providers/groq.provider';
import { growthTestOrigin, providerJson } from './growth-providers';
import type { AuthUser } from '../common/auth.types';
import { requireTenant } from '../common/tenant';
import { fingerprint } from '../bookings/booking-fingerprint';
import { PrismaService } from '../prisma/prisma.service';
import { localDay, promotableActivity } from './social-catalogue';
import { SocialProviders } from './social-providers';
import { SocialService } from './social.service';
import { websiteOwner } from './website.service';

export type AutopilotSettings = {
  enabled: boolean;
  automatic: boolean;
  aiCaptions?: boolean;
  frequency: 3 | 5 | 7;
  time: string;
  tone: 'FRIENDLY' | 'ADVENTUROUS' | 'PREMIUM' | 'SIMPLE';
  productIds: string[];
  connectionIds: string[];
};

const defaults: AutopilotSettings = { enabled: false, automatic: false, frequency: 3, time: '19:30',
  tone: 'FRIENDLY', productIds: [], connectionIds: [] };
const days = { 3: [1, 3, 5], 5: [1, 2, 3, 4, 5], 7: [0, 1, 2, 3, 4, 5, 6] };
const openings = {
  FRIENDLY: ['Come explore', 'Plan a day out with', 'Make time for'],
  ADVENTUROUS: ['Explore something new with', 'Make your next adventure', 'Head out for'],
  PREMIUM: ['Discover', 'Make your next outing', 'Experience'],
  SIMPLE: ['Explore', 'Discover', 'Plan a visit with'],
};

@Injectable()
export class SocialAutopilotService {
  private readonly logger = new Logger(SocialAutopilotService.name);
  private running = false;

  constructor(private readonly db: PrismaService, private readonly social: SocialService, private readonly providers: SocialProviders,
    private readonly ai: GroqProvider) {}

  async settings(actor: AuthUser) {
    const tenantId = requireTenant(actor);
    const [row, products] = await Promise.all([
      this.db.vendorSocialAutopilot.findUnique({ where: { tenantId } }),
      this.db.product.findMany({ where: { tenantId, status: 'LIVE', currentRevision: { status: 'PUBLISHED' } },
        select: { id: true, currentRevision: { select: { productName: true } } }, take: 100, orderBy: { createdAt: 'desc' } }),
    ]);
    return { aiAvailable: this.aiAvailable(), settings: row ? { ...(row.settings as AutopilotSettings), enabled: row.enabled } : defaults,
      products: products.map(row => ({ id: row.id, name: row.currentRevision!.productName })) };
  }

  async save(actor: AuthUser, settings: AutopilotSettings) {
    const tenantId = websiteOwner(actor);
    if (settings.aiCaptions && (!this.aiAvailable() || settings.automatic))
      throw new BadRequestException('AI captions require an enabled provider and individual post approval.');
    const productIds = [...new Set(settings.productIds)];
    const connectionIds = [...new Set(settings.connectionIds)].sort();
    if (settings.enabled && (!productIds.length || !connectionIds.length)) throw new BadRequestException('Select live products and connected accounts.');
    await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const accounts = await tx.vendorSocialConnection.findMany({ where: { id: { in: connectionIds }, tenantId, active: true } });
      if (settings.enabled && (accounts.length !== connectionIds.length || accounts.some(row => !this.providers.configured(row.provider))))
        throw new BadRequestException('Select available social accounts.');
      if (settings.enabled && settings.automatic && accounts.some(row => ['GOOGLE_BUSINESS', 'YOUTUBE'].includes(row.provider)))
        throw new BadRequestException('Use individual approval for Google Business Profile and YouTube.');
      if (settings.enabled && accounts.some(row => row.provider === 'YOUTUBE') && accounts.some(row => row.provider !== 'YOUTUBE'))
        throw new BadRequestException('Schedule YouTube separately so all destinations can use the same media.');
      const products = await tx.product.count({ where: { id: { in: productIds }, tenantId, status: 'LIVE' } });
      if (settings.enabled && products !== productIds.length) throw new BadRequestException('Select your own live products.');
      const existing = await tx.vendorSocialAutopilot.findUnique({ where: { tenantId } });
      const config = { ...settings, productIds, connectionIds };
      if (existing && fingerprint(existing.settings) !== fingerprint(config)) {
        const replaceable = await tx.vendorSocialPost.findMany({ where: { tenantId, autopilotKey: { not: null },
          canceledAt: null, deliveries: { none: { attempts: { gt: 0 } } } }, select: { id: true } });
        await tx.vendorSocialDelivery.updateMany({ where: { status: 'SCHEDULED', post: { tenantId, autopilotKey: { not: null } } },
          data: { status: 'CANCELED', lastError: 'Autopilot settings changed.' } });
        await tx.vendorSocialPost.updateMany({ where: { id: { in: replaceable.map(post => post.id) },
          deliveries: { none: { attempts: { gt: 0 } } } },
          data: { canceledAt: new Date(), autopilotKey: null } });
      }
      await tx.vendorSocialAutopilot.upsert({ where: { tenantId }, create: { tenantId, enabled: settings.enabled, settings: config, configuredBy: actor.sub },
        update: { enabled: settings.enabled, settings: config, configuredBy: actor.sub } });
    });
    return this.settings(actor);
  }

  async generate(actor: AuthUser) {
    const tenant = websiteOwner(actor);
    const row = await this.db.vendorSocialAutopilot.findUnique({ where: { tenantId: tenant } });
    if (!row?.enabled) throw new ConflictException('Enable autopilot first.');
    return this.plan(actor, row.settings as AutopilotSettings, row.updatedAt);
  }

  async approve(actor: AuthUser, ids?: string[]) {
    const tenantId = websiteOwner(actor);
    const row = await this.db.vendorSocialAutopilot.findUnique({ where: { tenantId } });
    if (!row?.enabled) throw new ConflictException('Enable autopilot first.');
    const settings = row.settings as AutopilotSettings;
    const posts = await this.db.vendorSocialPost.findMany({ where: { tenantId, ...(ids && { id: { in: ids } }),
      autopilotKey: { not: null }, scheduledAt: null, canceledAt: null, plannedAt: { gt: new Date(Date.now() + 2 * 3600_000) } },
      orderBy: { plannedAt: 'asc' }, take: 14 });
    if (ids && ids.length !== posts.length) throw new NotFoundException('The post is no longer eligible for approval.');
    const failed: string[] = [];
    let scheduled = 0;
    for (const post of posts) {
      try {
        await this.social.schedule(actor, post.id, { scheduledAt: post.plannedAt!.toISOString(), connectionIds: settings.connectionIds }, row.updatedAt);
        scheduled += 1;
      } catch (error) { failed.push((error as Error).message); }
    }
    return { scheduled, failed };
  }

  async regenerate(actor: AuthUser, id: string) {
    const tenantId = websiteOwner(actor);
    const [row, post] = await Promise.all([
      this.db.vendorSocialAutopilot.findUnique({ where: { tenantId } }),
      this.db.vendorSocialPost.findFirst({ where: { id, tenantId, autopilotProductId: { not: null },
        plannedAt: { gt: new Date(Date.now() + 2 * 3600_000) }, scheduledAt: null, canceledAt: null } }),
    ]);
    if (!row?.enabled || !post?.autopilotProductId) throw new NotFoundException('The planned draft is unavailable.');
    const product = await promotableActivity(this.db, tenantId, post.autopilotProductId, post.plannedAt!);
    if (!product) throw new ConflictException('This activity no longer has availability.');
    const settings = row.settings as AutopilotSettings;
    const choices = openings[settings.tone];
    const different = choices.find(line => !post.caption.startsWith(line)) ?? choices[0];
    const next = await this.caption(settings, product, different);
    const caption = next === post.caption ? await this.caption({ ...settings, aiCaptions: false }, product, different) : next;
    const changed = await this.db.vendorSocialPost.updateMany({ where: { id, tenantId, updatedAt: post.updatedAt,
      scheduledAt: null, canceledAt: null }, data: { caption } });
    if (!changed.count) throw new ConflictException('The draft changed. Refresh the calendar.');
    return { caption };
  }

  @Cron('20 */10 * * * *')
  async run() {
    if (this.running || process.env.DISABLE_SCHEDULED_WORKERS === 'true') return;
    this.running = true;
    try {
      await this.db.vendorSocialPost.updateMany({ where: { scheduledAt: null, canceledAt: null,
        plannedAt: { lte: new Date(Date.now() + 2 * 3600_000) } }, data: { canceledAt: new Date() } });
      const rows = await this.db.vendorSocialAutopilot.findMany({ where: { enabled: true }, orderBy: { tenantId: 'asc' } });
      for (const row of rows) {
        const owner = await this.db.user.findFirst({ where: { id: row.configuredBy, tenantId: row.tenantId, active: true,
          organizationRole: 'OWNER', role: 'VENDOR' }, select: { id: true, email: true, role: true, organizationRole: true, tenantId: true, mustChangePassword: true } });
        if (!owner || owner.mustChangePassword) continue;
        try { await this.plan({ ...owner, sub: owner.id }, row.settings as AutopilotSettings, row.updatedAt); }
        catch { this.logger.warn('Could not generate social plan for ' + row.tenantId); }
      }
    } finally { this.running = false; }
  }

  private aiAvailable() {
    return Boolean(growthTestOrigin() || (process.env.VENDOR_SOCIAL_AI_ENABLED === 'true' && process.env.GROQ_API_KEY));
  }

  private async caption(settings: AutopilotSettings, product: { productName: string; cityName: string | null }, line: string) {
    const activity = product.productName + (product.cityName ? ' in ' + product.cityName : '');
    if (settings.aiCaptions && this.aiAvailable()) {
      try {
        const input = { activity, tone: settings.tone };
        const system = 'Write one English social caption based only on the supplied activity name and location. Return JSON with a caption string. Do not make claims about prices, availability, discounts, weather, safety or refunds, and do not include URLs.';
        const fixture = growthTestOrigin();
        const output = fixture ? await providerJson<{ caption?: unknown }>(fixture + '/social/caption', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
        }, 'Caption fixture') : (await this.ai.generate({ system, user: JSON.stringify(input) })).content as { caption?: unknown };
        if (typeof output?.caption === 'string' && output.caption.trim() && output.caption.length <= 1000 &&
            !/(?:https?:|www\\.|₹|\\b(?:refund|safe|guaranteed|discount|weather|sold out|spots left)\\b)/i.test(output.caption)) {
          return output.caption.trim();
        }
      } catch { this.logger.warn('Caption generation fell back to catalogue copy.'); }
    }
    return line + ' ' + activity + '. Check current availability before you plan your visit.';
  }

  private async plan(actor: AuthUser, settings: AutopilotSettings, version: Date) {
    const tenantId = websiteOwner(actor);
    const now = new Date();
    const today = new Date(localDay(now) + 'T00:00:00Z');
    const slots = Array.from({ length: 7 }, (_, index) => new Date(today.getTime() + index * 86400_000))
      .filter(day => days[settings.frequency].includes(day.getUTCDay()))
      .map(day => new Date(day.toISOString().slice(0, 10) + 'T' + settings.time + ':00+05:30'))
      .filter(day => day.getTime() > now.getTime() + 2 * 3600_000);
    const accounts = await this.db.vendorSocialConnection.findMany({ where: { id: { in: settings.connectionIds }, tenantId, active: true } });
    if (accounts.length !== settings.connectionIds.length || !accounts.length || accounts.some(account => !this.providers.configured(account.provider))) {
      return { generated: 0, scheduled: 0, reason: 'A selected account needs attention.' };
    }
    const warning = await this.db.vendorSocialDelivery.findFirst({ where: { connectionId: { in: settings.connectionIds },
      status: { in: ['FAILED', 'NEEDS_REVIEW'] }, claimedAt: { gte: new Date(now.getTime() - 86400_000) } }, select: { id: true } });
    if (warning) return { generated: 0, scheduled: 0, reason: 'A selected account has a recent delivery error.' };
    const mime = accounts[0].provider === 'YOUTUBE' ? 'video/mp4' : 'image/jpeg';
    const needsMedia = accounts.some(row => ['YOUTUBE', 'INSTAGRAM'].includes(row.provider));
    let generated = 0;
    for (const plannedAt of slots) {
      const day = localDay(plannedAt);
      const start = Number(day.replaceAll('-', '')) % settings.productIds.length;
      for (let index = 0; index < settings.productIds.length; index += 1) {
        if (await this.db.vendorSocialPost.findUnique({ where: { tenantId_autopilotKey: { tenantId, autopilotKey: day } }, select: { id: true } })) break;
        const productId = settings.productIds[(start + index) % settings.productIds.length];
        const product = await promotableActivity(this.db, tenantId, productId, plannedAt);
        const media = product?.media.find(row => row.fileAsset?.mimeType === mime)?.fileAsset;
        if (!product || (needsMedia && !media)) continue;
        const line = openings[settings.tone][plannedAt.getUTCDate() % 3];
        const caption = await this.caption(settings, product, line);
        const inserted = await this.db.$transaction(async tx => {
          await tx.$queryRaw`SELECT "tenantId" FROM "VendorSocialAutopilot" WHERE "tenantId" = ${tenantId} AND "enabled" AND "updatedAt" = ${version} FOR UPDATE`;
          const current = await tx.vendorSocialAutopilot.findUnique({ where: { tenantId } });
          if (!current?.enabled || current.updatedAt.getTime() !== version.getTime()) return false;
          const result = await tx.vendorSocialPost.createMany({ skipDuplicates: true, data: { tenantId, caption,
            createdBy: actor.sub, plannedAt, autopilotKey: day, autopilotProductId: productId, mediaUrl: media?.id } });
          return result.count > 0;
        });
        if (inserted) generated += 1;
        break;
      }
    }
    const approval = settings.automatic && !settings.aiCaptions ? await this.approve(actor) : undefined;
    return { generated, scheduled: approval?.scheduled ?? 0, reason: approval?.failed[0] };
  }
}
