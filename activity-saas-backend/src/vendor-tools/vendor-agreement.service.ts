import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { requireTenant } from '../common/tenant';
import { ChannelEligibilityService } from '../distribution/channel-eligibility.service';
import { OnboardingService } from '../onboarding/onboarding.service';
import { PrismaService } from '../prisma/prisma.service';
import { agreementRecordSelect, VendorAgreementRecordService } from './vendor-agreement-record.service';

const workType = 'VENDOR_CHANNEL_REQUEST';
const requestAction = 'VENDOR_CHANNEL_CHANGE_REQUESTED';
const channelSelect = { id: true, code: true, name: true, type: true, active: true } satisfies Prisma.DistributionChannelSelect;
const channelGroups = [
  { key: 'WEBSITE', name: 'Voya website & app' },
  { key: 'AGENTS', name: 'Travel agents (Voya agent portal)' },
  { key: 'MMT', name: 'MakeMyTrip' },
  { key: 'PARTNERS', name: 'Partner sites (API)' },
] as const;

function channelGroup(channel: { code: string; name: string; type: string }) {
  if (channel.code === 'VOYA_AGENT') return 'AGENTS';
  if (/(?:mmt|makemytrip)/i.test((channel.code + ' ' + channel.name).replace(/[^a-z]/gi, ''))) return 'MMT';
  return channel.type === 'DIRECT' ? 'WEBSITE' : 'PARTNERS';
}

@Injectable()
export class VendorAgreementService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService,
    private readonly channelEligibility: ChannelEligibilityService, private readonly records: VendorAgreementRecordService,
    private readonly onboarding: OnboardingService) {}

  private authorize(user: AuthUser, change = false) {
    if (user.organizationRole !== 'OWNER' && (change || user.organizationRole !== 'FINANCE'))
      throw new ForbiddenException('Only the workspace owner or accounts team can view the agreement. The owner sends channel requests.');
    return requireTenant(user);
  }

  async read(user: AuthUser) {
    const tenantId = this.authorize(user);
    const profile = await this.db.vendorProfile.findUnique({ where: { tenantId }, select: {
      defaultSupplierModel: true, defaultSupplierCommissionPercent: true, accountManagerName: true, agreement: { select: agreementRecordSelect },
      accountManager: { select: { fullName: true } }, tenant: { select: { vendorOnboarding: { select: { id: true } } } },
    } });
    if (!profile) throw new NotFoundException('Vendor agreement not found.');
    const now = new Date();
    const ratePlan = { status: 'ACTIVE', variant: { status: 'ACTIVE', archivedAt: null,
      product: { tenantId, status: 'LIVE', deletedAt: null, currentRevision: { status: 'PUBLISHED' } } } } satisfies Prisma.RatePlanWhereInput;
    const [payout, channels, versions, latest, change] = await Promise.all([
      this.db.vendorSettlementPolicy.findUnique({ where: { vendorTenantId: tenantId }, select: {
        cycleMode: true, weeklyDay: true, active: true, reviewRequired: true, settlementDelayDays: true, eligibilityTrigger: true,
      } }),
      this.readChannels(tenantId),
      this.db.ratePlanCommercialVersion.findMany({
        where: { status: 'ACTIVE', supplierModel: 'COMMISSIONABLE', sourcePayload: { path: ['commissionBoost','percent'], gt: 0 },
          ratePlan },
        select: {
          id: true, effectiveFrom: true, effectiveTo: true, supplierCommissionPercent: true, sourcePayload: true,
          ratePlan: { select: {
            name: true, variant: { select: { revisionId: true, product: { select: {
              productCode: true, currentRevisionId: true, currentRevision: { select: { productName: true } },
            } } } },
          } },
        },
        orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
      }),
      this.db.auditLog.findFirst({ where: { tenantId, action: requestAction }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, reason: true, createdAt: true } }),
      this.currentChange(tenantId, now),
    ]);
    const item = latest ? await this.db.adminWorkItem.findUnique({ where: { type_referenceId: { type: workType, referenceId: latest.id } },
      select: { decidedAt: true, decision: true, checklist: true } }) : null;
    const review = item?.checklist as { reply?: string } | null | undefined;
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(now);
    const boosts = versions.flatMap(row => {
      const { variant, name } = row.ratePlan;
      if (variant.revisionId && variant.revisionId !== variant.product.currentRevisionId) return [];
      const boost = (row.sourcePayload as { commissionBoost?: { percent: number; from?: string; to?: string; weekdays?: string[] } } | null)?.commissionBoost;
      const agreement = Number(row.supplierCommissionPercent);
      if (!boost || row.supplierCommissionPercent == null || !(boost.percent > agreement && boost.percent <= 40)) return [];
      const versionStart = row.effectiveFrom.toISOString().slice(0, 10);
      const versionEnd = row.effectiveTo && new Date(row.effectiveTo.getTime() - 1).toISOString().slice(0, 10);
      const from = boost.from && boost.from > versionStart ? boost.from : versionStart;
      const to = boost.to && (!versionEnd || boost.to < versionEnd) ? boost.to : versionEnd;
      if (to && from > to) return [];
      const status = to && to < today ? 'Ended' : from > today ? 'Scheduled' : 'Active';
      return [{ id: row.id, product: variant.product.currentRevision?.productName || variant.product.productCode, plan: name,
        agreement, offered: boost.percent, from: boost.from || from > today || to ? from : null,
        to, weekdays: boost.weekdays ?? [], status }];
    });
    const record = profile.agreement;
    const documentKind = record?.fileAsset && !record.fileAsset.archivedAt ? 'signed'
      : profile.tenant.vendorOnboarding ? 'draft' : null;
    return {
      model: change?.effectiveAt ? change.proposedSupplierModel : profile.defaultSupplierModel,
      commissionPercent: change?.effectiveAt ? change.proposedCommissionPercent : profile.defaultSupplierCommissionPercent,
      effectiveFrom: record?.effectiveFrom ?? change?.effectiveAt ?? null, renewalDate: record?.renewalDate ?? null, autoRenews: record?.autoRenews ?? null,
      rateParity: record?.rateParity ?? null, vendorCancellation: record?.vendorCancellation ?? null,
      documentAvailable: documentKind !== null, documentKind, manager: profile.accountManager?.fullName || profile.accountManagerName,
      payout: payout?.active && !payout.reviewRequired ? payout : null, channels,
      boosts, canRequest: user.organizationRole === 'OWNER',
      request: latest && item ? { reason: latest.reason, createdAt: latest.createdAt, reviewedAt: item.decidedAt,
        outcome: item.decision, reply: review?.reply ?? null } : null,
    };
  }

  async download(user: AuthUser) {
    const tenantId = this.authorize(user);
    try {
      const body = await this.records.download(tenantId);
      return { body, filename: 'voya-vendor-agreement.pdf' };
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
    }
    const [profile, change] = await Promise.all([
      this.db.vendorProfile.findUnique({ where: { tenantId }, select: { defaultSupplierModel: true,
        defaultSupplierCommissionPercent: true, agreement: { select: { effectiveFrom: true } } } }),
      this.currentChange(tenantId, new Date()),
    ]);
    if (!profile) throw new NotFoundException('Vendor agreement not found.');
    const model = change?.effectiveAt ? change.proposedSupplierModel : profile.defaultSupplierModel;
    const percent = change?.effectiveAt ? change.proposedCommissionPercent : profile.defaultSupplierCommissionPercent;
    const commercialTerms = model === 'NET_RATE' ? 'Net rate'
      : model === 'COMMISSIONABLE' && percent != null ? `Commission: ${percent}%` : 'Not recorded';
    const effectiveDate = profile.agreement?.effectiveFrom ?? change?.effectiveAt;
    const { body } = await this.onboarding.agreementPdf(user, {
      commercialTerms, effectiveDate: effectiveDate?.toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }),
    });
    return { body, filename: 'voya-vendor-agreement-draft.pdf' };
  }

  private currentChange(tenantId: string, now: Date) {
    return this.db.vendorCommercialChangeRequest.findFirst({
      where: { tenantId, status: 'APPROVED', OR: [{ effectiveAt: null }, { effectiveAt: { lte: now } }] },
      orderBy: { reviewedAt: 'desc' }, select: { effectiveAt: true, proposedSupplierModel: true, proposedCommissionPercent: true },
    });
  }

  private async readChannels(tenantId: string) {
    const product = { tenantId, deletedAt: null };
    const status = { in: ['ACTIVE', 'DRAFT'] } satisfies Prisma.EnumChannelMappingStatusFilter;
    const [productMappings, planMappings] = await Promise.all([
      this.db.productChannelMapping.findMany({ where: { product, status }, select: { channel: { select: channelSelect } } }),
      this.db.ratePlanChannelMapping.findMany({
        where: { status, ratePlan: { variant: { archivedAt: null, product } } },
        select: { status: true, enabled: true, channel: { select: channelSelect }, ratePlan: { select: {
          id: true, status: true, variant: { select: { id: true, productId: true, revisionId: true, product: { select: { currentRevisionId: true } } } },
        } } },
      }),
    ]);
    const configured = new Set([...productMappings, ...planMappings].map(mapping => channelGroup(mapping.channel)));
    const eligibleProducts = new Map(channelGroups.map(({ key }) => [key, new Set<string>()]));
    const candidates = planMappings.filter(({ channel, enabled, status, ratePlan: plan }) =>
      channel.active && enabled && status === 'ACTIVE' && plan.status === 'ACTIVE' &&
      (!plan.variant.revisionId || plan.variant.revisionId === plan.variant.product.currentRevisionId));
    // Bound concurrency because eligibility checks load several distribution records per plan.
    for (let index = 0; index < candidates.length; index += 8) {
      await Promise.all(candidates.slice(index, index + 8).map(async ({ channel, ratePlan: plan }) => {
        const { id: variantId, productId } = plan.variant;
        const products = eligibleProducts.get(channelGroup(channel))!;
        if (products.has(productId)) return;
        const result = await this.channelEligibility.evaluate({ channelId: channel.id, productId, variantId, ratePlanId: plan.id });
        if (result.eligible) products.add(productId);
      }));
    }
    return channelGroups.map(channel => {
      const products = eligibleProducts.get(channel.key)!.size;
      return { ...channel, products, active: products > 0, status: products > 0 ? 'On' : configured.has(channel.key) ? 'Blocked' : 'Off' };
    });
  }

  async requestChange(user: AuthUser, input: unknown) {
    const tenantId = this.authorize(user, true);
    const note = typeof input === 'string' ? input.trim() : '';
    if (note.length < 5 || note.length > 500) throw new BadRequestException('Describe the channel change in 5 to 500 characters.');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const existing = await tx.auditLog.findFirst({ where: { tenantId, action: requestAction }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, reason: true, createdAt: true } });
      if (existing) {
        const work = await tx.adminWorkItem.findUnique({ where: { type_referenceId: { type: workType, referenceId: existing.id } } });
        if (work && !work.decidedAt) return { pending: true, submitted: false, request: { reason: existing.reason, createdAt: existing.createdAt } };
      }
      const profile = await tx.vendorProfile.findUnique({ where: { tenantId }, select: { accountManagerId: true, accountManagerName: true } });
      if (!profile) throw new NotFoundException('Vendor agreement not found.');
      const managers = profile.accountManagerId || profile.accountManagerName ? await tx.user.findMany({ where: {
        ...(profile.accountManagerId ? { id: profile.accountManagerId } : { fullName: { equals: profile.accountManagerName!, mode: 'insensitive' } }),
        role: 'ADMIN', staffRole: 'SUPPLY', active: true,
      }, take: 2, select: { id: true } }) : [];
      const event = await this.audit.write(tx, { tenantId, actor: user, action: requestAction, entityType: 'VendorAgreement', entityId: tenantId, reason: note });
      await tx.adminWorkItem.create({ data: { type: workType, referenceId: event.id, assigneeId: managers.length === 1 ? managers[0].id : null } });
      return { pending: true, submitted: true, request: { reason: event.reason, createdAt: event.createdAt } };
    });
  }
}
