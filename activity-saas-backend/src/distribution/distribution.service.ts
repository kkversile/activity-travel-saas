import { appendFeedChanges } from './distribution-event.service';
import { PushProductsDto } from './distribution.dto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ChannelApiCredential, ChannelCredentialStatus, DistributionCapability, DistributionChannelType, Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { productionBookingWhere } from '../common/booking-reporting';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { allocatePublicCode, ensurePublicIdentifier, publicIdentifier, publicIdentifierMap, PublicEntity } from '../common/public-identifiers';
import { ChannelContractService } from './channel-contract.service';
import { ChannelEligibilityService } from './channel-eligibility.service';
import { ChannelMappingService } from './channel-mapping.service';
import { CreateChannelDto, CreateCredentialDto, UpdateChannelDto } from './distribution.dto';
import { feedVendorContext, requestFeedVendorFix } from './feed-vendor-follow-up';
import { isMakeMyTripChannel, listMissingMmtMappings, liveFeedProduct } from './mmt-category-mappings';
import { readProductFeedStatuses } from './product-feed-status';

// Older bookings stored the retail source name, and the first agent channel used the
// database default PARTNER_API. Resolve known Voya sources for reporting only.
function reportingSource(code: string) {
  switch (code.trim().toUpperCase()) {
    case 'VOYA_WEB': case 'DIRECT - VOYA': return { key: 'VOYA_WEB', type: 'DIRECT', name: 'Website & app' };
    case 'VOYA_AGENT': return { key: 'VOYA_AGENT', type: 'INTERNAL_MARKETPLACE', name: 'Agent portal' };
    case 'MMT': case 'MAKEMYTRIP': return { key: 'MMT', type: 'OTA', name: 'MakeMyTrip' };
    default: return undefined;
  }
}

@Injectable()
export class DistributionService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly contracts: ChannelContractService, private readonly mappings: ChannelMappingService, private readonly eligibility: ChannelEligibilityService) {}
  askVendorAboutFeed(actor: AuthUser, sourceEventId: string, message: string) {
    return requestFeedVendorFix(this.prisma, this.audit, actor, sourceEventId, message);
  }

  async productFeed(productId: string, channelId: string) {
    const [product, channel] = await Promise.all([
      this.prisma.product.findFirst({
        where: { id: productId, deletedAt: null, tenant: { kind: 'VENDOR' } },
        select: { id: true, status: true, isTestData: true, productCode: true,
          currentRevision: { select: { id: true, status: true, productName: true } },
          revisions: { select: { productName: true }, orderBy: { versionNumber: 'desc' }, take: 1 },
          outlet: { select: { status: true } }, tenant: { select: { vendorProfile: { select: { verificationStatus: true } } } },
        },
      }),
      this.prisma.distributionChannel.findUnique({ where: { id: channelId }, select: { id: true, code: true, name: true } }),
    ]);
    if (!product) throw new NotFoundException('Product not found.');
    if (!channel) throw new NotFoundException('Distribution channel not found.');
    const [feed] = await readProductFeedStatuses(this.prisma, [product], channelId);
    return {
      product: { id: product.id, name: product.currentRevision?.productName || product.revisions[0]?.productName || product.productCode,
        code: product.productCode, isTestData: product.isTestData },
      channel,
      mapping: feed ? { externalCode: feed.externalProductCode, state: feed.state, error: feed.error } : null,
    };
  }
  async pushProducts(actor: AuthUser, input: PushProductsDto) {
    const ids = [...input.productIds].sort();
    const selection = JSON.stringify(ids);
    type Result = { productId: string; channels: string[]; reason: string | null };
    return this.prisma.$transaction(async tx => {
      const receiptKey = actor.sub + ':' + input.requestId;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${receiptKey}, 0))::text`;
      const prior = await tx.auditLog.findFirst({
        where: { actorId: actor.sub, action: 'PRODUCT_FEEDS_PUSHED', entityId: input.requestId }, select: { afterState: true },
      });
      if (prior) {
        const saved = prior.afterState as { selection: string; items: Result[] };
        if (saved.selection !== selection) throw new ConflictException('This submission was already used for a different product selection.');
        return { items: saved.items };
      }

      const now = new Date();
      const eligible = await tx.product.findMany({
        where: { id: { in: ids }, status: 'LIVE', isTestData: false, deletedAt: null, outlet: { status: 'ACTIVE' },
          currentRevision: { status: 'PUBLISHED' }, tenant: { kind: 'VENDOR', vendorProfile: { verificationStatus: 'VERIFIED' } } },
        select: { id: true, tenantId: true, channelMappings: {
          where: { status: 'ACTIVE', channel: { active: true, contracts: { some: {
            status: 'ACTIVE', effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
            capabilities: { hasEvery: ['CATALOG_READ', 'EVENT_READ'] },
          } } } },
          select: { channelId: true, externalProductCode: true, channel: { select: { name: true } } }, orderBy: { channelId: 'asc' },
        } },
      });
      const products = new Map(eligible.map(row => [row.id, row]));
      const items: Result[] = [];
      for (const productId of ids) {
        const product = products.get(productId);
        const mappings = product?.channelMappings ?? [];
        if (!product || !mappings.length) {
          items.push({ productId, channels: [], reason: product ? 'No active channel mapping with catalogue and event access.' : 'Requires a published live product, active outlet and verified vendor.' });
          continue;
        }
        const targets = mappings.map(row => ({ channelId: row.channelId, externalResourceCode: row.externalProductCode }));
        const source = await this.outbox.enqueue(tx, { tenantId: product.tenantId, eventType: 'PRODUCT_FEED_REFRESH', aggregateType: 'Product', aggregateId: productId, payload: { targets } });
        await appendFeedChanges(tx, source, 'PRODUCT_CHANGED', targets);
        items.push({ productId, channels: mappings.map(row => row.channel.name), reason: null });
      }
      await this.audit.write(tx, { actor, action: 'PRODUCT_FEEDS_PUSHED', entityType: 'ProductFeedSubmission', entityId: input.requestId, afterState: { selection, items } });
      return { items };
    }, { timeout: 30000 });
  }

  async channels() {
    const rows = await this.prisma.distributionChannel.findMany({ include: { contracts: { where: { status: 'ACTIVE' }, orderBy: { versionNumber: 'desc' }, take: 1 }, _count: { select: { mappings: true, productMappings: true, variantMappings: true, credentials: true } } }, orderBy: { code: 'asc' } });
    const partnerIds = rows.filter((row) => row.type === DistributionChannelType.PARTNER_API).map((row) => row.id);
    const publicCodes = await publicIdentifierMap(this.prisma, PublicEntity.DISTRIBUTION_CHANNEL, partnerIds);
    return rows.map((row) => ({ ...row, publicCode: publicCodes.get(row.id) || null }));
  }
  async createChannel(user: AuthUser, dto: CreateChannelDto) {
    const code = dto.code.trim(); const name = dto.name.trim(); if (!name) throw new ConflictException('Channel name must be non-empty');
    try { return await this.prisma.$transaction(async (tx) => { const channel = await tx.distributionChannel.create({ data: { code, name, type: dto.type, description: dto.description?.trim() || null, active: dto.active ?? true } }); const publicCode = channel.type === DistributionChannelType.PARTNER_API ? await allocatePublicCode(tx, PublicEntity.DISTRIBUTION_CHANNEL, 'APP-', 4) : null; if (publicCode) await ensurePublicIdentifier(tx, PublicEntity.DISTRIBUTION_CHANNEL, channel.id, publicCode); await this.audit.write(tx, { actor: user, action: 'DISTRIBUTION_CHANNEL_CREATED', entityType: 'DistributionChannel', entityId: channel.id, afterState: { code: channel.code, publicCode, type: channel.type, active: channel.active } }); await this.outbox.enqueue(tx, { eventType: 'DISTRIBUTION_CHANNEL_CREATED', aggregateType: 'DistributionChannel', aggregateId: channel.id, payload: { channelId: channel.id, code: channel.code, publicCode } }); return { ...channel, publicCode }; }); } catch (error: any) { if (error?.code === 'P2002') throw new ConflictException('Distribution channel code already exists'); throw error; }
  }
  async updateChannel(user: AuthUser, id: string, dto: UpdateChannelDto) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.distributionChannel.findUnique({ where: { id } }); if (!current) throw new NotFoundException('Distribution channel not found'); if (dto.expectedVersion == null) throw new ConflictException({ code: 'CHANNEL_VERSION_REQUIRED', message: 'expectedVersion is required for channel updates' });
      if (current.code === 'VOYA_AGENT' && dto.type && dto.type !== DistributionChannelType.INTERNAL_MARKETPLACE) throw new ConflictException('VOYA_AGENT channel type is protected'); if (current.active && dto.active === false && !dto.confirmDisable) throw new ConflictException({ code: 'CHANNEL_DISABLE_CONFIRMATION_REQUIRED', message: 'Disabling a live channel requires confirmation' });
      const changed = await tx.distributionChannel.updateMany({ where: { id, version: dto.expectedVersion }, data: { name: dto.name == null ? undefined : dto.name.trim(), type: dto.type, description: dto.description == null ? undefined : dto.description.trim(), active: dto.active, version: { increment: 1 } } }); if (changed.count !== 1) throw new ConflictException({ code: 'CHANNEL_VERSION_MISMATCH', message: 'Distribution channel changed; reload and retry' });
      const channel = await tx.distributionChannel.findUniqueOrThrow({ where: { id } });
      let publicCode = channel.type === DistributionChannelType.PARTNER_API ? await publicIdentifier(tx, PublicEntity.DISTRIBUTION_CHANNEL, id) : null;
      if (channel.type === DistributionChannelType.PARTNER_API && !publicCode) {
        publicCode = await allocatePublicCode(tx, PublicEntity.DISTRIBUTION_CHANNEL, 'APP-', 4);
        await ensurePublicIdentifier(tx, PublicEntity.DISTRIBUTION_CHANNEL, id, publicCode);
      }
      await this.audit.write(tx, { actor: user, action: 'DISTRIBUTION_CHANNEL_UPDATED', entityType: 'DistributionChannel', entityId: id, afterState: { active: channel.active, type: channel.type, version: channel.version, publicCode } });
      await this.outbox.enqueue(tx, { eventType: 'DISTRIBUTION_CHANNEL_CHANGED', aggregateType: 'DistributionChannel', aggregateId: id, payload: { channelId: id, active: channel.active, version: channel.version, publicCode } });
      return { ...channel, publicCode };
    });
  }
  contractsList(channelId?: string) { return this.contracts.list(channelId); }
  createContract(user: AuthUser, channelId: string, dto: any) { return this.contracts.create(user, channelId, dto); }
  updateContract(user: AuthUser, id: string, dto: any) { return this.contracts.update(user, id, dto); }
  activateContract(user: AuthUser, id: string) { return this.contracts.activate(user, id); }
  retireContract(user: AuthUser, id: string) { return this.contracts.retire(user, id); }
  productMapping(user: AuthUser, dto: any) { return this.mappings.product(user, dto); }
  activateAgentHierarchy(user: AuthUser, productId: string) { return this.mappings.activateAgentHierarchy(user, productId); }
  variantMapping(user: AuthUser, dto: any) { return this.mappings.variant(user, dto); }
  rateMapping(user: AuthUser, dto: any) { return this.mappings.rate(user, dto); }
  inventoryRule(user: AuthUser, dto: any) { return this.mappings.inventory(user, dto); }
  mappingList(channelId?: string) { return this.mappings.list(channelId); }
  async mappingWorkspace(channelId?: string) { const where = channelId ? { channelId } : {}; return Promise.all([this.prisma.productChannelMapping.findMany({ where, include: { channel: true, product: { select: { id: true, productCode: true, status: true } } }, orderBy: { updatedAt: 'desc' } }), this.prisma.variantChannelMapping.findMany({ where, include: { channel: true, variant: { select: { id: true, variantCode: true, name: true, productId: true } } }, orderBy: { updatedAt: 'desc' } }), this.prisma.ratePlanChannelMapping.findMany({ where, include: { channel: true, ratePlan: { select: { id: true, ratePlanCode: true, name: true, status: true, variantId: true, variant: { select: { productId: true } } } }, inventoryRule: true }, orderBy: { updatedAt: 'desc' } })]).then(([products, variants, rates]) => ({ products, variants, rates })); }
  inventoryList(channelId?: string) { return this.mappings.inventoryList(channelId); }
  async createCredential(user: AuthUser, dto: CreateCredentialDto) {
    const name = dto.name.trim(); if (!name) throw new ConflictException({ code: 'CHANNEL_CREDENTIAL_NAME_REQUIRED', message: 'Credential name must be non-empty' }); const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null; if (expiresAt && expiresAt <= new Date()) throw new ConflictException({ code: 'CHANNEL_CREDENTIAL_EXPIRY_INVALID', message: 'Credential expiry must be in the future' });
    const secret = randomBytes(32).toString('base64url'); const keyPrefix = `voya_${randomBytes(8).toString('hex')}`; const apiKey = `${keyPrefix}.${secret}`; const keyHash = createHash('sha256').update(apiKey).digest('hex');
    const credential = await this.prisma.$transaction(async (tx) => { const channel = await tx.distributionChannel.findUnique({ where: { id: dto.channelId }, include: { contracts: { where: { status: 'ACTIVE' }, orderBy: { versionNumber: 'desc' }, take: 1 } } }); if (!channel) throw new NotFoundException('Distribution channel not found'); const contract = channel.contracts[0]; if (!channel.active || !contract) throw new ConflictException({ code: 'CHANNEL_CONTRACT_NOT_ACTIVE', message: 'An active channel contract is required for credentials' }); const unsupported = dto.scopes.filter((scope) => !contract.capabilities.includes(scope)); if (unsupported.length) throw new ConflictException({ code: 'CHANNEL_CREDENTIAL_SCOPE_NOT_ALLOWED', message: 'Requested credential scope is not allowed by the active contract', unsupported }); const created = await tx.channelApiCredential.create({ data: { channelId: dto.channelId, name, keyPrefix, keyHash, scopes: [...new Set(dto.scopes)], expiresAt, createdById: user.sub } }); await this.audit.write(tx, { actor: user, action: 'CHANNEL_CREDENTIAL_CREATED', entityType: 'ChannelApiCredential', entityId: created.id, afterState: { channelId: dto.channelId, keyPrefix, scopes: created.scopes } }); await this.outbox.enqueue(tx, { eventType: 'CHANNEL_CREDENTIAL_CREATED', aggregateType: 'ChannelApiCredential', aggregateId: created.id, payload: { channelId: dto.channelId, keyPrefix, scopes: created.scopes } }); return created; });
    return { id: credential.id, channelId: credential.channelId, name: credential.name, keyPrefix: credential.keyPrefix, scopes: credential.scopes, status: credential.status, expiresAt: credential.expiresAt, createdAt: credential.createdAt, apiKey, secretShownOnce: true };
  }
  credentials(channelId?: string) { return this.prisma.channelApiCredential.findMany({ where: channelId ? { channelId } : undefined, select: { id: true, channelId: true, name: true, keyPrefix: true, scopes: true, status: true, expiresAt: true, lastUsedAt: true, version: true, createdAt: true, revokedAt: true }, orderBy: { createdAt: 'desc' } }); }
  async revokeCredential(user: AuthUser, id: string) {
    return this.prisma.$transaction(async (tx) => { const current = await tx.channelApiCredential.findUnique({ where: { id } }); if (!current) throw new NotFoundException('Channel credential not found'); if (current.status !== ChannelCredentialStatus.ACTIVE) return { id: current.id, status: current.status, revokedAt: current.revokedAt, idempotent: true }; const changed = await tx.channelApiCredential.updateMany({ where: { id, status: ChannelCredentialStatus.ACTIVE }, data: { status: ChannelCredentialStatus.REVOKED, revokedById: user.sub, revokedAt: new Date(), version: { increment: 1 } } }); if (changed.count !== 1) return { id: current.id, status: ChannelCredentialStatus.REVOKED, idempotent: true }; const credential = await tx.channelApiCredential.findUniqueOrThrow({ where: { id } }); await this.audit.write(tx, { actor: user, action: 'CHANNEL_CREDENTIAL_REVOKED', entityType: 'ChannelApiCredential', entityId: id, afterState: { status: credential.status, keyPrefix: credential.keyPrefix } }); await this.outbox.enqueue(tx, { eventType: 'CHANNEL_CREDENTIAL_REVOKED', aggregateType: 'ChannelApiCredential', aggregateId: id, payload: { channelId: credential.channelId, keyPrefix: credential.keyPrefix } }); return { id: credential.id, status: credential.status, revokedAt: credential.revokedAt, idempotent: false }; });
  }
  async channelHealth(canSeeSales: boolean, canSeeEvents: boolean) {
    const now = new Date();
    const minute = new Date(now);
    minute.setUTCSeconds(0, 0);
    const trafficStart = new Date(minute.getTime() - (24 * 60 - 1) * 60000);
    const [channels, mapped, feed, traffic, failures, sales] = await Promise.all([
      this.prisma.distributionChannel.findMany({
        select: { id: true, code: true, name: true, type: true, active: true,
          contracts: { where: { status: 'ACTIVE', effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] },
            orderBy: { versionNumber: 'desc' }, select: { capabilities: true }, take: 1 } },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.productChannelMapping.groupBy({ by: ['channelId'], where: { status: 'ACTIVE', product: liveFeedProduct }, _count: true }),
      this.prisma.distributionEvent.groupBy({ by: ['channelId'], _max: { createdAt: true } }),
      this.prisma.distributionTrafficMinute.groupBy({ by: ['channelId'], where: { minute: { gte: trafficStart, lte: minute } }, _sum: { calls: true, errors: true } }),
      this.prisma.distributionProjectionFailure.findMany({ orderBy: { firstFailedAt: 'asc' } }),
      canSeeSales ? this.prisma.booking.groupBy({ by: ['distributionChannelId', 'channel', 'currency'],
        where: { ...productionBookingWhere, createdAt: { gte: new Date(+now - 30 * 86400000), lte: now } }, _sum: { amount: true } }) : Promise.resolve([]),
    ]);
    const mmtCategoryIssues = canSeeEvents && channels.some(channel => channel.active && isMakeMyTripChannel(channel.code))
      ? await listMissingMmtMappings(this.prisma, now) : [];
    const mmtIssuesByChannel = new Map<string, number>();
    for (const issue of mmtCategoryIssues) mmtIssuesByChannel.set(issue.channelId, (mmtIssuesByChannel.get(issue.channelId) ?? 0) + 1);
    const mappedById = new Map(mapped.map(row => [row.channelId, row._count]));
    const feedById = new Map(feed.map(row => [row.channelId, row._max.createdAt]));
    const trafficById = new Map(traffic.map(row => [row.channelId, row._sum]));
    const idByCode = new Map(channels.map(row => [row.code, row.id]));
    const idsBySource = new Map<string, string[]>();
    for (const channel of channels) {
      const source = reportingSource(channel.code);
      if (source) idsBySource.set(source.key, [...(idsBySource.get(source.key) ?? []), channel.id]);
    }
    const recorded = new Map<string, { code: string; name: string; type: string | null }>();
    const errorCounts = new Map<string, number>();
    for (const failure of failures) {
      if (failure.channelId) errorCounts.set(failure.channelId, (errorCounts.get(failure.channelId) ?? 0) + 1);
    }
    const totals = new Map<string, Map<string, Prisma.Decimal>>();
    for (const row of sales) {
      const source = reportingSource(row.channel);
      const candidates = source ? idsBySource.get(source.key) : undefined;
      const channelId = row.distributionChannelId ?? idByCode.get(row.channel) ?? (candidates?.length === 1 ? candidates[0] : undefined);
      const key = channelId ?? 'booking:' + (source?.key ?? row.channel);
      if (!channelId) recorded.set(key, { code: source?.key ?? row.channel, name: source?.name ?? row.channel, type: source?.type ?? null });
      const sums = totals.get(key) ?? new Map<string, Prisma.Decimal>();
      sums.set(row.currency, (sums.get(row.currency) ?? new Prisma.Decimal(0)).plus(row._sum.amount ?? 0));
      totals.set(key, sums);
    }
    const gmv = (key: string) => canSeeSales ? Array.from(totals.get(key) ?? [], ([currency, amount]) => ({ currency, amount: amount.toString() })) : null;
    return {
      channels: channels.map(channel => ({
        id: channel.id, code: channel.code, name: reportingSource(channel.code)?.name ?? channel.name, type: reportingSource(channel.code)?.type ?? channel.type, active: channel.active,
        contracted: channel.contracts.length > 0, capabilities: channel.contracts[0]?.capabilities ?? [], products: mappedById.get(channel.id) ?? 0,
        lastFeedAt: feedById.get(channel.id) ?? null, calls: trafficById.get(channel.id)?.calls ?? 0,
        requestErrors: trafficById.get(channel.id)?.errors ?? 0,
        syncErrors: errorCounts.get(channel.id) ?? 0, categoryIssues: mmtIssuesByChannel.get(channel.id) ?? 0, gmv: gmv(channel.id),
      })),
      legacySales: Array.from(recorded, ([key, source]) => ({ ...source, gmv: gmv(key) })),
      mmtCategoryIssues: canSeeEvents ? mmtCategoryIssues : null,
      failures: canSeeEvents ? await Promise.all(failures.map(async failure => ({
        ...failure, ...await feedVendorContext(this.prisma, failure),
      }))) : null,
    };
  }
  overview() { return Promise.all([this.prisma.distributionChannel.count({ where: { active: true } }), this.prisma.channelContract.count({ where: { status: 'ACTIVE' } }), this.prisma.productChannelMapping.count({ where: { status: 'ACTIVE' } }), this.prisma.variantChannelMapping.count({ where: { status: 'ACTIVE' } }), this.prisma.ratePlanChannelMapping.count({ where: { status: 'ACTIVE' } })]).then(([activeChannels, activeContracts, mappedProducts, mappedVariants, mappedRatePlans]) => ({ activeChannels, activeContracts, mappedProducts, mappedVariants, mappedRatePlans })); }
  readiness(input: { channelId: string; productId: string; variantId: string; ratePlanId: string; currency?: string; units?: number }) { return this.eligibility.evaluate(input); }
}
