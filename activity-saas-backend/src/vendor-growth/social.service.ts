import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, SocialProvider } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth.types';
import { decryptSecret, encryptSecret } from '../common/secret-crypto';
import { requireTenant } from '../common/tenant';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ProviderFailure, storefrontBase } from './growth-providers';
import { promotableActivity } from './social-catalogue';
import { SocialProviders, type Credentials, type SocialTarget } from './social-providers';
import { websiteOwner } from './website.service';

const stateHash = (state: string) => createHash('sha256').update(state).digest('hex');
const sessionMs = 10 * 60_000;
const providers = Object.values(SocialProvider);
type Draft = { caption: string; mediaAssetId?: string };
const connected = { id: true, name: true, provider: true, active: true, updatedAt: true } as const;
const postInclude = { deliveries: { include: { connection: { select: connected } }, orderBy: { id: 'asc' as const } } } as const;

@Injectable()
export class SocialService {
  private readonly log = new Logger(SocialService.name);
  private running = false;
  constructor(private readonly db: PrismaService, private readonly api: SocialProviders,
    private readonly storage: StorageService, private readonly audit: AuditService) {}

  async overview(actor: AuthUser) {
    const tenantId = requireTenant(actor);
    const [connections, posts, media, results] = await Promise.all([
      this.db.vendorSocialConnection.findMany({ where: { tenantId, active: true }, select: connected, orderBy: { name: 'asc' } }),
      this.db.vendorSocialPost.findMany({ where: { tenantId }, include: postInclude, orderBy: { updatedAt: 'desc' }, take: 150 }),
      this.db.fileAsset.findMany({ where: { tenantId, entityType: 'VendorSocialMedia', archivedAt: null },
        select: { id: true, mimeType: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 60 }),
      this.db.vendorSocialDelivery.groupBy({ by: ['status'], where: { post: { tenantId },
        OR: [{ postedAt: { gte: new Date(Date.now() - 30 * 86400_000) } },
          { postedAt: null, post: { scheduledAt: { gte: new Date(Date.now() - 30 * 86400_000), lte: new Date() } } }] },
        _count: { _all: true } }),
    ]);
    return { connections, posts, media, results: results.map(row => ({ status: row.status, count: row._count._all })),
      providers: providers.map(provider => ({ provider, configured: this.api.configured(provider) })),
      canManage: actor.organizationRole === 'OWNER' && !actor.isImpersonating && !actor.mustChangePassword };
  }

  async start(actor: AuthUser, provider: SocialProvider) {
    const tenantId = websiteOwner(actor);
    const state = randomBytes(32).toString('base64url');
    const { url, verifier } = this.api.authorize(provider, state);
    await this.db.vendorSocialOAuth.create({ data: { stateHash: stateHash(state), tenantId, userId: actor.sub, provider,
      verifier: verifier ? encryptSecret(verifier) : null, expiresAt: new Date(Date.now() + sessionMs) } });
    return { url };
  }

  async callback(provider: SocialProvider, state?: string, code?: string) {
    const base = storefrontBase() + '/vendor/social';
    if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state) || !code || code.length > 2000) return base + '#social-error';
    const hash = stateHash(state);
    const row = await this.db.vendorSocialOAuth.findUnique({ where: { stateHash: hash } });
    if (!row || row.provider !== provider || row.consumedAt || row.expiresAt <= new Date()) return base + '#social-error';
    const claimed = await this.db.vendorSocialOAuth.updateMany({ where: { stateHash: hash, consumedAt: null },
      data: { consumedAt: new Date(), verifier: null } });
    if (!claimed.count) return base + '#social-error';
    const owner = await this.db.user.findFirst({ where: { id: row.userId, tenantId: row.tenantId, active: true,
      role: 'VENDOR', organizationRole: 'OWNER', mustChangePassword: false }, select: { id: true } });
    if (!owner) return base + '#social-error';
    try {
      const targets = (await this.api.targets(provider, code, row.verifier ? decryptSecret(row.verifier) : undefined)).slice(0, 100);
      if (!targets.length) return base + '#social-no-accounts';
      await this.db.vendorSocialOAuth.update({ where: { stateHash: hash }, data: {
        targets: encryptSecret(JSON.stringify(targets)), expiresAt: new Date(Date.now() + sessionMs),
      } });
      return base + '#social-connection=' + state;
    } catch { return base + '#social-error'; }
  }

  private async selection(actor: AuthUser, state: string, client: Prisma.TransactionClient = this.db) {
    const tenantId = websiteOwner(actor);
    const row = await client.vendorSocialOAuth.findFirst({ where: { stateHash: stateHash(state), userId: actor.sub,
      tenantId, consumedAt: { not: null }, expiresAt: { gt: new Date() }, targets: { not: null } } });
    if (!row?.targets) throw new NotFoundException('Connection selection expired. Start again.');
    return { row, candidates: JSON.parse(decryptSecret(row.targets)) as SocialTarget[] };
  }

  async choices(actor: AuthUser, state: string) {
    const { row, candidates } = await this.selection(actor, state);
    return { provider: row.provider, targets: candidates.map(({ id, name }) => ({ id, name })) };
  }

  async finish(actor: AuthUser, state: string, externalId: string) {
    const tenantId = websiteOwner(actor);
    return this.db.$transaction(async tx => {
      const { row, candidates } = await this.selection(actor, state, tx);
      const match = candidates.find(candidate => candidate.id === externalId);
      if (!match) throw new NotFoundException('The provider did not authorize this account.');
      const taken = await tx.vendorSocialOAuth.updateMany({ where: { stateHash: row.stateHash, targets: { not: null } }, data: { targets: null } });
      if (!taken.count) throw new ConflictException('This connection has already been used.');
      const sealed = encryptSecret(JSON.stringify(match.credentials));
      const connection = await tx.vendorSocialConnection.upsert({ where: { tenantId_provider_externalId: {
        tenantId, provider: row.provider, externalId,
      } }, create: { tenantId, provider: row.provider, externalId, name: match.name, credentials: sealed, connectedBy: actor.sub },
      update: { name: match.name, credentials: sealed, active: true, connectedBy: actor.sub }, select: connected });
      await this.audit.write(tx, { actor, tenantId, action: 'SOCIAL_ACCOUNT_CONNECTED', entityType: 'VendorSocialConnection', entityId: connection.id });
      return connection;
    });
  }

  async disconnect(actor: AuthUser, id: string) {
    const tenantId = websiteOwner(actor);
    await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "VendorSocialConnection" WHERE "id" = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const row = await tx.vendorSocialConnection.findFirst({ where: { id, tenantId, active: true }, select: { id: true } });
      if (!row) throw new NotFoundException('Social account not found.');
      if (await tx.vendorSocialDelivery.count({ where: { connectionId: id, status: 'SENDING' } })) throw new ConflictException('Wait for the active delivery before disconnecting.');
      await tx.vendorSocialDelivery.updateMany({ where: { connectionId: id, status: 'SCHEDULED' },
        data: { status: 'CANCELED', lastError: 'Social account disconnected.' } });
      await tx.vendorSocialConnection.update({ where: { id }, data: { active: false, credentials: '' } });
      await this.audit.write(tx, { actor, tenantId, action: 'SOCIAL_ACCOUNT_DISCONNECTED', entityType: 'VendorSocialConnection', entityId: id });
    });
    return { disconnected: true };
  }

  async upload(actor: AuthUser, file?: { buffer: Buffer }) {
    const tenantId = websiteOwner(actor);
    const bytes = file?.buffer;
    const jpeg = bytes && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const mp4 = bytes && bytes.toString('ascii', 4, 8) === 'ftyp';
    if (!bytes?.length || (!jpeg && !mp4) || (jpeg && bytes.length > 8 * 1024 * 1024)) throw new BadRequestException('Choose a JPEG (up to 8 MB) or MP4 (up to 25 MB).');
    const mimeType = jpeg ? 'image/jpeg' : 'video/mp4';
    const extension = jpeg ? 'jpg' : 'mp4';
    const storage = await this.storage.save(bytes, 'PRODUCT_MEDIA', extension);
    try {
      const asset = await this.db.fileAsset.create({ data: { tenantId, createdById: actor.sub, ...storage,
        originalName: 'social-' + storage.storageKey.split('/').pop(), mimeType,
        visibility: 'PRIVATE', purpose: 'PRODUCT_MEDIA', entityType: 'VendorSocialMedia' } });
      return { id: asset.id, mimeType };
    } catch (error) { await this.storage.remove(storage.storageKey); throw error; }
  }

  private media(client: Prisma.TransactionClient, tenantId: string, id?: string | null, productId?: string | null) {
    return id ? client.fileAsset.findFirst({ where: { id, tenantId, archivedAt: null,
      OR: [{ entityType: 'VendorSocialMedia' }, ...(productId ? [{ visibility: 'PUBLIC' as const,
        productMedia: { some: { archivedAt: null, revision: { productId, status: 'PUBLISHED' as const } } } }] : [])] } }) : null;
  }

  async attachment(actor: AuthUser, id: string, postId?: string) {
    const tenantId = requireTenant(actor);
    const post = postId ? await this.db.vendorSocialPost.findFirst({ where: { id: postId, tenantId, mediaUrl: id },
      select: { autopilotProductId: true } }) : null;
    const asset = await this.media(this.db, tenantId, id, post?.autopilotProductId);
    if (!asset) throw new NotFoundException('Social media attachment not found.');
    return { data: await this.storage.read(asset.storageKey), mimeType: asset.mimeType };
  }

  async save(actor: AuthUser, draft: Draft, id?: string) {
    const tenantId = websiteOwner(actor);
    const caption = draft.caption.trim();
    if (!caption) throw new BadRequestException('Enter a caption.');
    const existing = id ? await this.db.vendorSocialPost.findFirst({ where: { id, tenantId }, select: { autopilotProductId: true } }) : null;
    if (draft.mediaAssetId && !await this.media(this.db, tenantId, draft.mediaAssetId, existing?.autopilotProductId)) throw new NotFoundException('Social media attachment not found.');
    const data = { caption, mediaUrl: draft.mediaAssetId || null };
    if (!id) return this.db.vendorSocialPost.create({ data: { tenantId, ...data, createdBy: actor.sub }, include: postInclude });
    const updated = await this.db.vendorSocialPost.updateMany({ where: { id, tenantId, scheduledAt: null, canceledAt: null }, data });
    if (!updated.count) throw new ConflictException('Only an unscheduled draft can be edited.');
    return this.db.vendorSocialPost.findUniqueOrThrow({ where: { id }, include: postInclude });
  }

  async schedule(actor: AuthUser, id: string, input: { scheduledAt: string; connectionIds: string[] }, autopilotVersion?: Date) {
    const tenantId = websiteOwner(actor);
    const date = new Date(input.scheduledAt);
    const delay = date.getTime() - Date.now();
    const targets = [...new Set(input.connectionIds)].sort();
    if (!Number.isFinite(delay) || delay < 30_000 || delay > 180 * 86400_000 || !targets.length) {
      throw new BadRequestException('Choose accounts and a time from 30 seconds to 180 days in the future.');
    }
    return this.db.$transaction(async tx => {
      if (autopilotVersion) await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      for (const target of targets) await tx.$queryRaw`SELECT "id" FROM "VendorSocialConnection" WHERE "id" = ${target} AND "tenantId" = ${tenantId} FOR UPDATE`;
      const row = await tx.vendorSocialPost.findFirst({ where: { id, tenantId, scheduledAt: null, canceledAt: null } });
      if (!row) throw new ConflictException('An unscheduled draft is required.');
      if (row.autopilotKey) {
        const setting = await tx.vendorSocialAutopilot.findUnique({ where: { tenantId } });
        if (!setting?.enabled || (autopilotVersion && setting.updatedAt.getTime() !== autopilotVersion.getTime()))
          throw new ConflictException('Autopilot settings changed. Refresh the calendar.');
        if (row.plannedAt && row.plannedAt.getTime() <= Date.now() + 2 * 3600_000)
          throw new ConflictException('Approval closed two hours before the planned post.');
      }
      const connections = await tx.vendorSocialConnection.findMany({ where: { id: { in: targets }, tenantId, active: true } });
      if (connections.length !== targets.length) throw new ConflictException('A selected social account is disconnected.');
      const asset = await this.media(tx, tenantId, row.mediaUrl, row.autopilotProductId);
      for (const connection of connections) {
        if (!this.api.configured(connection.provider)) throw new ConflictException('A selected provider is unavailable.');
        if (connection.provider === 'INSTAGRAM' && asset?.mimeType !== 'image/jpeg') throw new BadRequestException('Instagram requires a JPEG image.');
        if (connection.provider === 'YOUTUBE' && asset?.mimeType !== 'video/mp4') throw new BadRequestException('YouTube requires an MP4 video.');
        if (connection.provider === 'GOOGLE_BUSINESS' && row.caption.length > 1500) throw new BadRequestException('Google Business Profile captions support up to 1,500 characters.');
        if (asset?.mimeType === 'video/mp4' && connection.provider !== 'YOUTUBE') throw new BadRequestException('Choose an image for Facebook, Instagram or Google Business Profile.');
      }
      const update = await tx.vendorSocialPost.updateMany({ where: { id, tenantId, scheduledAt: null, canceledAt: null,
        updatedAt: row.updatedAt }, data: { scheduledAt: date } });
      if (!update.count) throw new ConflictException('The draft changed. Reload it before scheduling.');
      await tx.vendorSocialDelivery.createMany({ data: targets.map(connectionId => ({ postId: id, connectionId, nextAttempt: date })) });
      await this.audit.write(tx, { actor, tenantId, action: 'SOCIAL_POST_SCHEDULED', entityType: 'VendorSocialPost', entityId: id, metadata: { scheduledAt: date } });
      return tx.vendorSocialPost.findUniqueOrThrow({ where: { id }, include: postInclude });
    });
  }

  async cancel(actor: AuthUser, id: string) {
    const tenantId = websiteOwner(actor);
    await this.db.$transaction(async tx => {
      const row = await tx.vendorSocialPost.findFirst({ where: { id, tenantId }, select: { id: true } });
      if (!row) throw new NotFoundException('Post not found.');
      const canceled = await tx.vendorSocialDelivery.updateMany({ where: { postId: id, status: 'SCHEDULED' },
        data: { status: 'CANCELED', lastError: 'Canceled by vendor.' } });
      if (!canceled.count) {
        const draft = await tx.vendorSocialPost.updateMany({ where: { id, tenantId, scheduledAt: null, canceledAt: null }, data: { canceledAt: new Date() } });
        if (!draft.count) throw new ConflictException('There are no pending deliveries to cancel.');
      }
      await tx.vendorSocialPost.update({ where: { id }, data: { canceledAt: new Date() } });
      await this.audit.write(tx, { actor, tenantId, action: 'SOCIAL_POST_CANCELED', entityType: 'VendorSocialPost', entityId: id });
    });
    return { canceled: true };
  }

  @Cron('*/15 * * * * *')
  async deliver() {
    if (this.running) return;
    this.running = true;
    try {
      await this.db.vendorSocialDelivery.updateMany({ where: { status: 'SENDING', claimedAt: { lt: new Date(Date.now() - 300_000) } },
        data: { status: 'NEEDS_REVIEW', lastError: 'Delivery was interrupted. Check the provider before scheduling again.' } });
      const due = await this.db.vendorSocialDelivery.findMany({ where: { status: 'SCHEDULED', nextAttempt: { lte: new Date() } },
        orderBy: { nextAttempt: 'asc' }, take: 8, select: { id: true, connectionId: true } });
      for (const item of due) {
        const claim = await this.db.$transaction(async tx => {
          await tx.$queryRaw`SELECT "id" FROM "VendorSocialConnection" WHERE "id" = ${item.connectionId} FOR UPDATE`;
          const row = await tx.vendorSocialDelivery.findUnique({ where: { id: item.id }, include: { connection: true, post: true } });
          if (!row?.connection.active || row.status !== 'SCHEDULED' || row.nextAttempt > new Date()) return null;
          const won = await tx.vendorSocialDelivery.updateMany({ where: { id: row.id, status: 'SCHEDULED' },
            data: { status: 'SENDING', attempts: { increment: 1 }, claimedAt: new Date() } });
          return won.count ? row : null;
        });
        if (claim) await this.publish(claim);
      }
      await this.db.vendorSocialOAuth.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 86400_000) } } });
    } catch { this.log.warn('Social queue processing will retry on the next run.'); }
    finally { this.running = false; }
  }

  private async publish(row: Prisma.VendorSocialDeliveryGetPayload<{ include: { connection: true; post: true } }>) {
    const { connection, post } = row;
    try {
      if (post.autopilotProductId) {
        const enabled = await this.db.vendorSocialAutopilot.findUnique({ where: { tenantId: post.tenantId } });
        const activity = enabled?.enabled && await promotableActivity(this.db, post.tenantId, post.autopilotProductId, new Date());
        const warning = await this.db.vendorSocialDelivery.findFirst({ where: { connectionId: connection.id,
          status: { in: ['NEEDS_REVIEW', 'FAILED'] }, claimedAt: { gte: new Date(Date.now() - 86400_000) } }, select: { id: true } });
        if (!activity || warning) {
          await this.db.vendorSocialDelivery.updateMany({ where: { id: row.id, status: 'SENDING' },
            data: { status: 'CANCELED', lastError: warning ? 'A recent delivery error paused this account.' :
              'Autopilot is paused or the activity has no upcoming availability.' } });
          return;
        }
      }
      const asset = await this.media(this.db, post.tenantId, post.mediaUrl, post.autopilotProductId);
      if (post.mediaUrl && !asset) throw new ProviderFailure(400, 'The attached media is unavailable.');
      const credentials = JSON.parse(decryptSecret(connection.credentials)) as Credentials;
      const media = asset ? { mime: asset.mimeType,
        ...(asset.mimeType === 'video/mp4' ? { buffer: await this.storage.read(asset.storageKey) } : {
          url: storefrontBase() + '/api/vendor/social/media/' + row.id + '/' + asset.id,
        }) } : undefined;
      const result = await this.api.publish(connection.provider, connection.externalId, credentials, post.caption, media);
      if (!result.id) throw new ProviderFailure(0, 'The provider returned an incomplete result.', true);
      await this.db.$transaction(async tx => {
        const applied = await tx.vendorSocialDelivery.updateMany({ where: { id: row.id, status: 'SENDING' }, data: {
          status: result.review ? 'NEEDS_REVIEW' : 'POSTED', externalId: result.id, postedAt: result.review ? null : new Date(),
          lastError: result.review ?? null,
        } });
        if (applied.count && result.credentials !== credentials) await tx.vendorSocialConnection.updateMany({
          where: { id: connection.id, credentials: connection.credentials, active: true },
          data: { credentials: encryptSecret(JSON.stringify(result.credentials)) },
        });
      });
    } catch (error) {
      const failure = error instanceof ProviderFailure ? error : new ProviderFailure(0, 'Check the provider before scheduling again.', true);
      const retry = failure.status === 429 && row.attempts < 2;
      await this.db.vendorSocialDelivery.updateMany({ where: { id: row.id, status: 'SENDING' }, data: {
        status: retry ? 'SCHEDULED' : failure.uncertain ? 'NEEDS_REVIEW' : 'FAILED', lastError: failure.message,
        ...(retry && { nextAttempt: new Date(Date.now() + (row.attempts + 1) * 5 * 60_000) }),
      } });
    }
  }

  async publishedMedia(deliveryId: string, assetId: string) {
    const delivery = await this.db.vendorSocialDelivery.findFirst({ where: { id: deliveryId, status: { in: ['SENDING', 'POSTED'] },
      claimedAt: { gte: new Date(Date.now() - 2 * 86400_000) }, post: { mediaUrl: assetId } }, include: { post: true } });
    const asset = delivery && await this.media(this.db, delivery.post.tenantId, assetId, delivery.post.autopilotProductId);
    if (!asset || asset.mimeType !== 'image/jpeg') throw new NotFoundException('Media not found.');
    return this.storage.read(asset.storageKey);
  }
}
