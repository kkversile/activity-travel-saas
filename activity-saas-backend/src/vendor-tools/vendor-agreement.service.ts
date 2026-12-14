import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { requireTenant } from '../common/tenant';
import { PrismaService } from '../prisma/prisma.service';

const workType = 'VENDOR_CHANNEL_REQUEST';
const requestAction = 'VENDOR_CHANNEL_CHANGE_REQUESTED';

@Injectable()
export class VendorAgreementService {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  private authorize(user: AuthUser, change = false) {
    if (user.organizationRole !== 'OWNER' && (change || user.organizationRole !== 'FINANCE'))
      throw new ForbiddenException('Only the workspace owner or accounts team can view the agreement. The owner sends channel requests.');
    return requireTenant(user);
  }

  async read(user: AuthUser) {
    const tenantId = this.authorize(user);
    const now = new Date();
    const product = { tenantId, status: 'LIVE' as const, deletedAt: null };
    const channel = { active: true };
    const [profile, payout, change, directMappings, planMappings, versions, latest] = await Promise.all([
      this.db.vendorProfile.findUnique({ where: { tenantId }, select: {
        defaultSupplierModel: true, defaultSupplierCommissionPercent: true, termsAcceptedAt: true, accountManagerName: true,
        accountManager: { select: { fullName: true } },
      } }),
      this.db.vendorSettlementPolicy.findUnique({ where: { vendorTenantId: tenantId }, select: { cycleMode: true, weeklyDay: true, active: true, settlementDelayDays: true } }),
      this.db.vendorCommercialChangeRequest.findFirst({
        where: { tenantId, status: 'APPROVED', OR: [{ effectiveAt: null }, { effectiveAt: { lte: now } }] },
        orderBy: { reviewedAt: 'desc' }, select: {
          effectiveAt: true, reviewedAt: true, proposedSupplierModel: true, proposedCommissionPercent: true,
        },
      }),
      this.db.productChannelMapping.findMany({ where: { product, status: 'ACTIVE', channel }, select: { productId: true, channel: { select: { code: true, name: true, type: true } } } }),
      this.db.ratePlanChannelMapping.findMany({ where: { status: 'ACTIVE', enabled: true, channel, ratePlan: { status: 'ACTIVE', variant: { archivedAt: null, product } } }, select: { channel: { select: { code: true, name: true, type: true } }, ratePlan: { select: { variant: { select: { productId: true } } } } } }),
      this.db.ratePlanCommercialVersion.findMany({
        where: { status: 'ACTIVE', supplierModel: 'COMMISSIONABLE', sourcePayload: { path: ['commissionBoost','percent'], gt: 0 },
          ratePlan: { status: 'ACTIVE', variant: { archivedAt: null, product } } },
        select: {
          id: true, effectiveFrom: true, effectiveTo: true, supplierCommissionPercent: true, sourcePayload: true,
          ratePlan: { select: {
            name: true, variant: { select: { name: true, product: { select: {
              productCode: true, currentRevision: { select: { productName: true } },
            } } } },
          } },
        },
        orderBy: [{ effectiveFrom: 'desc' }, { versionNumber: 'desc' }],
      }),
      this.db.auditLog.findFirst({ where: { tenantId, action: requestAction }, orderBy: { createdAt: 'desc' }, select: { id: true, reason: true, createdAt: true } }),
    ]);
    if (!profile) throw new NotFoundException('Vendor agreement not found.');
    const item = latest ? await this.db.adminWorkItem.findUnique({ where: { type_referenceId: { type: workType, referenceId: latest.id } }, select: { decidedAt: true } }) : null;
    const channels = [
      { key: 'WEBSITE', name: 'Voya website & app', products: new Set<string>() },
      { key: 'AGENTS', name: 'Travel agents (Voya agent portal)', products: new Set<string>() },
      { key: 'MMT', name: 'MakeMyTrip', products: new Set<string>() },
      { key: 'PARTNERS', name: 'Partner sites (API)', products: new Set<string>() },
    ];
    for (const mapping of [...directMappings, ...planMappings.map(row => ({ channel: row.channel, productId: row.ratePlan.variant.productId }))]) {
      const { code, type, name } = mapping.channel;
      const group = code === 'VOYA_AGENT' ? 1 : /(?:mmt|makemytrip)/i.test(code.replace(/[^a-z]/gi, '') + name.replace(/[^a-z]/gi, '')) ? 2 : type === 'DIRECT' ? 0 : 3;
      channels[group].products.add(mapping.productId);
    }
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', dateStyle: 'short' }).format(now);
    const model = change?.effectiveAt ? change.proposedSupplierModel : profile.defaultSupplierModel;
    const commissionPercent = change?.effectiveAt ? change.proposedCommissionPercent : profile.defaultSupplierCommissionPercent;
    const boosts = model === 'COMMISSIONABLE' ? versions.flatMap(row => {
      const boost = (row.sourcePayload as { commissionBoost?: { percent: number; from?: string; to?: string; weekdays?: string[] } } | null)?.commissionBoost;
      if (!boost) return [];
      const start = row.effectiveFrom.toISOString().slice(0,10);
      const end = row.effectiveTo?.toISOString().slice(0,10);
      const agreement = Number(row.supplierCommissionPercent);
      const status = (end && end <= today) || (boost.to && boost.to < today) || boost.percent <= agreement ? 'Ended'
        : start > today || (boost.from && boost.from > today) ? 'Scheduled' : 'Active';
      return [{ id: row.id, product: row.ratePlan.variant.product.currentRevision?.productName || row.ratePlan.variant.product.productCode,
        plan: row.ratePlan.variant.name || row.ratePlan.name, agreement, offered: boost.percent, from: boost.from ?? null, to: boost.to ?? null, weekdays: boost.weekdays ?? [], status }];
    }) : [];
    return {
      model, commissionPercent,
      effectiveFrom: change?.effectiveAt && (!change.reviewedAt || change.effectiveAt > change.reviewedAt)
        ? change.effectiveAt : change?.reviewedAt ?? profile.termsAcceptedAt,
      manager: profile.accountManager?.fullName || profile.accountManagerName,
      payout: payout?.active ? payout : null, channels: channels.map(({ key, name, products }) => ({ key, name, active: products.size > 0, products: products.size })),
      boosts, canRequest: user.organizationRole === 'OWNER',
      request: latest && { reason: latest.reason, createdAt: latest.createdAt, reviewedAt: item?.decidedAt ?? null },
    };
  }

  async requestChange(user: AuthUser, input: unknown) {
    const tenantId = this.authorize(user, true);
    const note = typeof input === 'string' ? input.trim() : '';
    if (note.length < 5 || note.length > 500) throw new BadRequestException('Describe the channel change in 5 to 500 characters.');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const existing = await tx.auditLog.findFirst({ where: { tenantId, action: requestAction }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      if (existing) {
        const work = await tx.adminWorkItem.findUnique({ where: { type_referenceId: { type: workType, referenceId: existing.id } } });
        if (work && !work.decidedAt) return { pending: true };
      }
      const profile = await tx.vendorProfile.findUnique({ where: { tenantId }, select: { accountManagerId: true, accountManagerName: true } });
      const managers = profile?.accountManagerId || profile?.accountManagerName ? await tx.user.findMany({
        where: {
          ...(profile.accountManagerId ? { id: profile.accountManagerId } : { fullName: { equals: profile.accountManagerName!, mode: 'insensitive' } }),
          role: 'ADMIN', staffRole: 'SUPPLY', active: true,
        }, take: 2, select: { id: true },
      }) : [];
      const event = await this.audit.write(tx, { tenantId, actor: user, action: requestAction, entityType: 'VendorAgreement', entityId: tenantId, reason: note });
      await tx.adminWorkItem.create({ data: { type: workType, referenceId: event.id, assigneeId: managers.length === 1 ? managers[0].id : null } });
      return { pending: true };
    });
  }
}
