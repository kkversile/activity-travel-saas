import { assertCloneSetupIdle } from '../catalogue/product-clone-availability';
import { eligibleTicket, previewBasket, type PreviewLimits } from '../catalogue/preview-basket';
import type { ProductAddOn } from '../common/product-add-ons';
import { agentPromotion } from './agent-promotion';
import { pickupOffer, type PickupOption } from '../common/pickup-options';
import { vendorConfirmationMinutes } from '../common/vendor-editor-rules';
import { requireApprovalReviewer } from '../common/work-queue-approval-roles';
import { availableProductAddOns, resolveProductAddOns } from '../common/product-add-ons';
import type { BookingAddOn } from '../common/add-on-selections.dto';
import { selectedBands, type VisitorRow } from '../common/visitor-rates';
import { refundPolicySummary, validateRefundPolicy } from '../common/activity-refund-policy';
import { amendmentIssue, amendmentSummary } from '../common/amendment-terms';
import { applyDateRateTerms } from './rate-plan-calendar-pricing';
import type { AgentTierDefault } from '../common/agent-tier-defaults';
import { commissionBoostVersionWhere, currentCommissionBoost } from './current-commission-boost';
import { openDatedValidity } from "../bookings/open-dated";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CommercialRuleKind, CommercialRuleVersionStatus, CommercialScopeType, CommercialStackingMode, CommercialVersionStatus, DistributionChannelType, Prisma, SupplierCommercialModel, TenantKind } from '@prisma/client';
import type { VendorRatePricePreviewDto } from '../catalogue/catalogue.dto';
import { AuthUser } from '../common/auth.types';
import { requireTenant } from '../common/tenant';
import { PublicEntity, allocatePublicCode, ensurePublicIdentifier, publicIdentifierMap } from '../common/public-identifiers';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../outbox/outbox.service';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminPricePreviewDto, AgentGroupMemberDto, CreateAgentGroupDto, CreateCommercialRuleDto, CreateCommercialRuleVersionDto, CreateCommercialRuleWithVersionDto, CreateCommercialVersionDto, QuoteDto, UpdateCommercialVersionDto, VendorPromotionPreviewDto } from './commercial.dto';
import { checkPlatformMargin, readPlatformMarginPolicy } from './commercial-margin';
import { getQaOnlyEligibilityOverride } from '../qa/qa-only-eligibility';
import { CommercialCalculatorService } from './commercial-calculator.service';
import { validateRuleConfig } from './commercial-validation';
import { rateActivationAudit, rateAuditValues } from './rate-change-audit';
import { selectEffectiveVersion } from './commercial-resolution';
import { fingerprint } from '../bookings/booking-fingerprint';
import { OptionSpecialTermsService } from './option-special-terms.service';
import { categoryCityKey, categoryCitySelect, categoryCityTarget, commercialAgentTierDefaults, commercialAgentTiers, commercialRuleScopeOptions,
  pricingScopeLabel, publishedCategoryCity, scopeRelations, scopeTargetFields } from './commercial-rule-targets';

// `include` automatically returns scalar columns such as sourcePayload. Only
// relation fields belong in the include object; listing sourcePayload there
// makes Prisma reject every readiness/listing query at runtime.
const markupChannelTypes: ReadonlySet<DistributionChannelType> = new Set(['OTA', 'PARTNER_API']);
const firstPartyChannelCodes = new Set(['VOYA_WEB', 'VOYA_AGENT', 'VENDOR_WEBSITE']);

function supportsChannelMarkup(channel: { code: string; type: DistributionChannelType; active: boolean }) {
  return channel.active && markupChannelTypes.has(channel.type) && !firstPartyChannelCodes.has(channel.code.toUpperCase());
}
const versionSelect = { travellerPrices: true } as const;
export type QuoteRead = <T>(key: string, lookup: () => Promise<T>) => Promise<T>;
export function cacheQuoteReads(): QuoteRead {
  const reads = new Map<string, Promise<unknown>>();
  return <T>(key: string, lookup: () => Promise<T>) => {
    const prior = reads.get(key);
    if (prior) return prior as Promise<T>;
    const result = lookup();
    reads.set(key, result);
    return result;
  };
}
const loadQuoteData: QuoteRead = (_key, lookup) => lookup();
type CommissionBoostPreview = { versionId: string; expectedBookings?: number };
type CommercialPreview = { vendorPromotion?: VendorPromotionPreviewDto | null; commissionBoost?: CommissionBoostPreview;
  agentTier?: Pick<AgentTierDefault, 'name' | 'commissionPercent'> };
type PricingScope = {
  productId: string; tenantId: string; revisionId: string | null; variantId?: string; ratePlanId?: string;
};
type CalculatedQuote = ReturnType<CommercialCalculatorService['calculate']>;
type CommissionBoostEstimate =
  | { status: 'OUTSIDE_BOOST' | 'QUOTE_UNAVAILABLE' }
  | { status: 'READY'; currency: string; perBooking: string; expectedBookings?: number; total?: string };

function estimateCommissionBoost(boost: CommissionBoostPreview, result: CalculatedQuote, qaOnly: boolean, calculateAgreement: () => CalculatedQuote): CommissionBoostEstimate {
  if (result.ratePlanCommercialVersionId !== boost.versionId || (result.commissionBoostPoints ?? 0) <= 0) return { status: 'OUTSIDE_BOOST' };
  if (!result.ready || qaOnly) return { status: 'QUOTE_UNAVAILABLE' };
  const agreement = calculateAgreement();
  if (!agreement.ready || !result.voya || !result.agent || !agreement.voya || !agreement.agent) return { status: 'QUOTE_UNAVAILABLE' };
  const increase = new Prisma.Decimal(result.voya.revenue).minus(agreement.voya.revenue)
    .minus(result.agent.commission).plus(agreement.agent.commission)
    .minus(result.promotionFundingBreakdown.VOYA ?? 0).plus(agreement.promotionFundingBreakdown.VOYA ?? 0);
  return {
    status: 'READY', currency: result.currency, perBooking: increase.toFixed(2),
    ...(boost.expectedBookings && {
      expectedBookings: boost.expectedBookings, total: increase.times(boost.expectedBookings).toFixed(2),
    }),
  };
}
const dateWindow = (date: Date) => ({ effectiveFrom: { lte: date }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: date } }] });
const indiaServiceDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata', dateStyle: 'short' });
const localDayCode = (date: Date, timezone?: string) => {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: timezone || 'UTC', weekday: 'short' }).format(date).toUpperCase().slice(0, 3); }
  catch { return ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][date.getUTCDay()]; }
};

@Injectable()
export class CommercialService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly calculator: CommercialCalculatorService, private readonly outletAccess?: VendorOutletAccessService, private readonly specialTerms?: OptionSpecialTermsService) {}

  private tenantId(user: AuthUser) { return requireTenant(user); }
  private async ownedRatePlan(user: AuthUser, id: string, client: any = this.prisma) {
    const tenantId = this.tenantId(user);
    const plan = await client.ratePlan.findFirst({ where: { id, variant: { product: { tenantId } } }, include: { variant: { include: { product: true } }, travellerRules: true } });
    if (!plan) throw new NotFoundException('Rate plan not found');
    if (user.role === 'VENDOR' && this.outletAccess) await this.outletAccess.resolve(user, plan.variant.product.outletId);
    return plan;
  }

  private structuralReadinessReasons(plan: any, version: any, rules: Array<{ rule: any; config: any }>) {
    const reasons: string[] = [];
    const add = (code: string) => { if (!reasons.includes(code)) reasons.push(code); };
    if (!version) return ['NO_ACTIVE_COMMERCIAL_VERSION', 'LEGACY_COMMERCIAL_REVIEW_REQUIRED'];
    if (!version.supplierModel) add('SUPPLIER_MODEL_MISSING');
    if (version.supplierModel && !['NET_RATE', 'COMMISSIONABLE'].includes(version.supplierModel)) add('SUPPLIER_MODEL_UNSUPPORTED');
    if (!version.pricingUnit) add('PRICING_UNIT_MISSING');
    if (!version.bookingMode) add('BOOKING_MODE_MISSING');
    if (version.bookingMode !== 'INSTANT' && (!Number.isInteger(version.confirmationSlaMinutes) || version.confirmationSlaMinutes <= 0)) add('CONFIRMATION_SLA_MISSING');
    if (version.supplierBaseAmount === null || version.supplierBaseAmount === undefined) add('SUPPLIER_BASE_AMOUNT_MISSING');
    if (version.supplierModel === 'COMMISSIONABLE' && (version.supplierCommissionPercent === null || version.supplierCommissionPercent === undefined)) add('INVALID_COMMERCIAL_VERSION');
    if (version.pricingUnit === 'PER_PERSON') {
      const configuredTypes = (plan.travellerRules || []).filter((rule: any) => rule.maxCount > 0).map((rule: any) => rule.type);
      const requiredTypes = configuredTypes.length ? configuredTypes : (version.travellerPrices || []).map((price: any) => price.travellerType);
      if (!requiredTypes.length) add('TRAVELLER_PRICE_MISSING');
      for (const type of requiredTypes) if (!(version.travellerPrices || []).some((price: any) => price.travellerType === type)) add('TRAVELLER_PRICE_MISSING');
    }
    if (!rules.some((item) => item.rule.kind === 'VOYA_REVENUE')) add('VOYA_REVENUE_RULE_MISSING');
    if (!rules.some((item) => item.rule.kind === 'TAX')) add('TAX_CONFIGURATION_MISSING');
    const source = plan.sourcePayload as Record<string, unknown> | null;
    if (source?.createdFromLegacyShell || source?.migrationReviewRequired) add('LEGACY_COMMERCIAL_REVIEW_REQUIRED');
    return reasons;
  }

  async readiness(user: AuthUser, id: string, serviceDate = new Date(), agentTenantId?: string, client: any = this.prisma) {
    const plan = await this.ownedRatePlan(user, id, client);
    const [activeVersions, draft] = await Promise.all([
      client.ratePlanCommercialVersion.findMany({ where: { ratePlanId: id, status: CommercialVersionStatus.ACTIVE, ...dateWindow(serviceDate) }, include: versionSelect, orderBy: { versionNumber: 'desc' } }),
      client.ratePlanCommercialVersion.findFirst({ where: { ratePlanId: id, status: CommercialVersionStatus.DRAFT }, include: versionSelect, orderBy: { versionNumber: 'desc' } }),
    ]);
    const reasonCodes: string[] = [];
    let active: any = null;
    try { active = selectEffectiveVersion(activeVersions as any, serviceDate); } catch { reasonCodes.push('AMBIGUOUS_RULE'); }
    // The unified activity editor intentionally saves the first commercial
    // version as DRAFT while the product is still awaiting review. Treat that
    // editor-owned draft as the submission candidate for vendor readiness;
    // it is still not marketplace-bookable until Admin publishes the product.
    if (!active && !reasonCodes.includes('AMBIGUOUS_RULE') && draft && (draft.sourcePayload as any)?.createdFromActivityEditor === true) {
      try { active = selectEffectiveVersion([draft] as any, serviceDate); } catch { /* The latest draft does not cover this service date. */ }
      if (!active) {
        active = await client.ratePlanCommercialVersion.findFirst({
          where: { ratePlanId: id, status: CommercialVersionStatus.DRAFT, ...dateWindow(serviceDate),
            sourcePayload: { path: ['createdFromActivityEditor'], equals: true } },
          include: versionSelect, orderBy: { versionNumber: 'desc' },
        });
      }
    }
    let resolvedRules: Array<{ rule: any; config: any }> = [];
    if (active || !reasonCodes.includes('AMBIGUOUS_RULE')) {
        try { resolvedRules = await this.resolveRules({ ratePlanId: id, serviceDate: serviceDate.toISOString(), units: 1, travellers: [], agentTenantId } as any, client); }
      catch (error: any) { if (error?.response?.code === 'AMBIGUOUS_RULE' || error?.message?.includes('exclusive')) reasonCodes.push('AMBIGUOUS_RULE'); else throw error; }
    }
    for (const code of this.structuralReadinessReasons(plan, active, resolvedRules)) if (!reasonCodes.includes(code)) reasonCodes.push(code);
    if (active && agentTenantId && !reasonCodes.includes('AMBIGUOUS_RULE')) {
      const travellers = (plan.travellerRules || []).filter((rule: any) => rule.maxCount > 0).map((rule: any) => ({ travellerType: rule.type, quantity: 1 }));
      const result = this.calculator.calculate({ ratePlanId: id, serviceDate, units: 1, travellers, agentTenantId }, active, resolvedRules);
      for (const code of result.reasonCodes) if (!reasonCodes.includes(code)) reasonCodes.push(code);
    }
    return { ratePlanId: plan.id, ready: reasonCodes.length === 0, reasonCodes, activeVersion: active, draftVersion: draft, evaluatedAt: serviceDate, legacySource: { basePrice: plan.basePrice.toString(), unitType: plan.unitType, instantConfirmation: plan.instantConfirmation, freehold: plan.freehold, affiliates: plan.affiliates } };
  }

  async getRatePlanCommercial(user: AuthUser, id: string) {
    await this.ownedRatePlan(user, id);
    const [versions, readiness] = await Promise.all([this.prisma.ratePlanCommercialVersion.findMany({ where: { ratePlanId: id }, include: versionSelect, orderBy: { versionNumber: 'desc' } }), this.readiness(user, id)]);
    return { readiness, versions };
  }

  async createVersion(user: AuthUser, id: string, dto: CreateCommercialVersionDto) {
    const plan = await this.ownedRatePlan(user, id);
    const from = new Date(dto.effectiveFrom); const to = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (to && to <= from) throw new ConflictException('effectiveTo must be after effectiveFrom');
    return this.prisma.$transaction(async (tx) => {
      if (plan.variant?.productId) await assertCloneSetupIdle(tx, plan.variant.productId);
      await tx.$queryRaw`SELECT "id" FROM "RatePlan" WHERE "id" = ${id} FOR UPDATE`;
      const latest = await tx.ratePlanCommercialVersion.findFirst({ where: { ratePlanId: id }, orderBy: { versionNumber: 'desc' }, select: { versionNumber: true } });
      const version = await tx.ratePlanCommercialVersion.create({ data: { ratePlanId: id, versionNumber: (latest?.versionNumber || 0) + 1, effectiveFrom: from, effectiveTo: to, supplierModel: dto.supplierModel, currency: dto.currency || plan.currency, pricingUnit: dto.pricingUnit, supplierBaseAmount: dto.supplierBaseAmount, supplierCommissionPercent: dto.supplierCommissionPercent, bookingMode: dto.bookingMode, confirmationSlaMinutes: dto.confirmationSlaMinutes, sourcePayload: dto.sourcePayload as Prisma.InputJsonValue | undefined, createdById: user.sub, travellerPrices: dto.travellerPrices?.length ? { create: dto.travellerPrices.map((p) => ({ travellerType: p.travellerType, amount: p.amount })) } : undefined }, include: versionSelect });
      await this.audit.write(tx, { actor: user, tenantId: this.tenantId(user), action: 'COMMERCIAL_VERSION_CREATED', entityType: 'RatePlanCommercialVersion',
        entityId: version.id, afterState: rateAuditValues(version), metadata: { ratePlanId: id, versionNumber: version.versionNumber, status: version.status } });
      await this.outbox.enqueue(tx, { tenantId: this.tenantId(user), eventType: 'COMMERCIAL_VERSION_CREATED', aggregateType: 'RatePlanCommercialVersion', aggregateId: version.id, payload: { ratePlanId: id, versionNumber: version.versionNumber } });
      return version;
    }).catch((error) => { if (error?.code === 'P2002') throw new ConflictException('Commercial version number was allocated concurrently; retry'); throw error; });
  }

  async updateVersion(user: AuthUser, id: string, dto: UpdateCommercialVersionDto) {
    const version = await this.prisma.ratePlanCommercialVersion.findFirst({ where: { id, ratePlan: { variant: { product: { tenantId: this.tenantId(user) } } } }, include: { ratePlan: { include: { variant: { select: { productId: true } } } } } });
    if (!version) throw new NotFoundException('Commercial version not found');
    if (this.outletAccess) await this.ownedRatePlan(user, version.ratePlanId);
    return this.prisma.$transaction(async (tx) => {
      const productId = version.ratePlan?.variant?.productId;
      if (productId) await assertCloneSetupIdle(tx, productId);
      const locked = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS status FROM "RatePlanCommercialVersion" WHERE "id" = ${id} FOR UPDATE`;
      if (locked[0]?.status !== CommercialVersionStatus.DRAFT) throw new ConflictException('Only draft commercial versions are editable');
      const before = await tx.ratePlanCommercialVersion.findUniqueOrThrow({ where: { id }, include: versionSelect });
      const beforeState = rateAuditValues(before);
      const from = dto.effectiveFrom ? new Date(dto.effectiveFrom) : before.effectiveFrom;
      const to = dto.effectiveTo ? new Date(dto.effectiveTo) : before.effectiveTo;
      if (to && to <= from) throw new ConflictException('effectiveTo must be after effectiveFrom');
      if (dto.travellerPrices) await tx.ratePlanTravellerPrice.deleteMany({ where: { commercialVersionId: id } });
      const updatedCount = await tx.ratePlanCommercialVersion.updateMany({ where: { id, status: CommercialVersionStatus.DRAFT }, data: { effectiveFrom: from, effectiveTo: to, supplierModel: dto.supplierModel, currency: dto.currency, pricingUnit: dto.pricingUnit, supplierBaseAmount: dto.supplierBaseAmount, supplierCommissionPercent: dto.supplierCommissionPercent, bookingMode: dto.bookingMode, confirmationSlaMinutes: dto.confirmationSlaMinutes } });
      if (updatedCount.count !== 1) throw new ConflictException('Commercial version was activated concurrently; reload and retry');
      if (dto.travellerPrices) await tx.ratePlanTravellerPrice.createMany({ data: dto.travellerPrices.map((p) => ({ commercialVersionId: id, travellerType: p.travellerType, amount: p.amount })) });
      const updated = await tx.ratePlanCommercialVersion.findUniqueOrThrow({ where: { id }, include: versionSelect });
      await this.audit.write(tx, { actor: user, tenantId: this.tenantId(user), action: 'COMMERCIAL_VERSION_UPDATED', entityType: 'RatePlanCommercialVersion',
        entityId: id, beforeState, afterState: rateAuditValues(updated) });
      return updated;
    });
  }

  private validateActivation(version: any) {
    const reasons: string[] = [];
    if (!version.supplierModel) reasons.push('supplierModel');
    if (!version.pricingUnit) reasons.push('pricingUnit');
    if (!version.bookingMode) reasons.push('bookingMode');
    if (version.bookingMode !== 'INSTANT' && (!Number.isInteger(version.confirmationSlaMinutes) || version.confirmationSlaMinutes <= 0)) reasons.push('CONFIRMATION_SLA_MISSING');
    if (version.supplierBaseAmount === null || version.supplierBaseAmount === undefined) reasons.push('supplierBaseAmount');
    if (version.supplierModel && !['NET_RATE', 'COMMISSIONABLE'].includes(version.supplierModel)) reasons.push('SUPPLIER_MODEL_UNSUPPORTED');
    if (version.supplierModel === 'COMMISSIONABLE' && (version.supplierCommissionPercent === null || version.supplierCommissionPercent === undefined)) reasons.push('supplierCommissionPercent');
    if (version.pricingUnit === 'PER_PERSON' && !version.travellerPrices?.length) reasons.push('travellerPrices');
    if (reasons.length) throw new ConflictException({ code: reasons.includes('SUPPLIER_MODEL_UNSUPPORTED') ? 'SUPPLIER_MODEL_UNSUPPORTED' : 'INVALID_COMMERCIAL_VERSION', message: `Commercial version is incomplete: ${reasons.join(', ')}` });
  }

  async activateVersion(user: AuthUser, id: string) {
    const version = await this.prisma.ratePlanCommercialVersion.findFirst({ where: { id, ratePlan: { variant: { product: { tenantId: this.tenantId(user) } } } }, include: { travellerPrices: true, ratePlan: { include: { variant: { select: { productId: true } } } } } });
    if (!version) throw new NotFoundException('Commercial version not found');
    if (this.outletAccess) await this.ownedRatePlan(user, version.ratePlanId);
    if (version.status !== CommercialVersionStatus.DRAFT) throw new ConflictException('Only draft commercial versions can be activated');
    this.validateActivation(version);
    return this.prisma.$transaction(async (tx) => {
      const productId = version.ratePlan?.variant?.productId;
      if (productId) await assertCloneSetupIdle(tx, productId, 'activate-rate');
      await tx.$queryRaw`SELECT "id" FROM "RatePlan" WHERE "id" = ${version.ratePlanId} FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "RatePlanCommercialVersion" WHERE "id" = ${id} FOR UPDATE`;
      const candidate = await tx.ratePlanCommercialVersion.findUniqueOrThrow({ where: { id }, include: { travellerPrices: true } });
      if (candidate.status !== CommercialVersionStatus.DRAFT) throw new ConflictException('Only draft commercial versions can be activated');
      this.validateActivation(candidate);
      const overlapping = await tx.ratePlanCommercialVersion.findMany({ where: { ratePlanId: candidate.ratePlanId, status: CommercialVersionStatus.ACTIVE,
        effectiveFrom: { lt: candidate.effectiveTo || new Date('9999-12-31') }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: candidate.effectiveFrom } }] },
        include: versionSelect });
      if (overlapping.length > 1 || overlapping.some((old) => old.effectiveFrom >= candidate.effectiveFrom || old.effectiveTo !== null)) throw new ConflictException({ code: 'COMMERCIAL_VERSION_OVERLAP_REQUIRES_SPLIT', message: 'The candidate overlaps an existing bounded or same-start commercial version; split the effective history explicitly' });
      const rateChanges = rateActivationAudit(candidate, overlapping);
      const previousEffectiveTo = overlapping[0]?.effectiveTo;
      for (const old of overlapping) await tx.ratePlanCommercialVersion.update({ where: { id: old.id }, data: { effectiveTo: candidate.effectiveFrom } });
      const activatedCount = await tx.ratePlanCommercialVersion.updateMany({ where: { id, status: CommercialVersionStatus.DRAFT }, data: { status: CommercialVersionStatus.ACTIVE, activatedById: user.sub } });
      if (activatedCount.count !== 1) throw new ConflictException('Commercial version was activated concurrently; reload and retry');
      const active = await tx.ratePlanCommercialVersion.findUniqueOrThrow({ where: { id }, include: versionSelect });
      await this.audit.write(tx, { actor: user, tenantId: this.tenantId(user), action: 'COMMERCIAL_VERSION_ACTIVATED', entityType: 'RatePlanCommercialVersion', entityId: id,
        ...rateChanges, metadata: { status: active.status, cutoverAt: new Date().toISOString(),
          previousVersionId: overlapping[0]?.id, previousEffectiveTo, newVersionId: id } });
      await this.outbox.enqueue(tx, { tenantId: this.tenantId(user), eventType: 'COMMERCIAL_VERSION_ACTIVATED', aggregateType: 'RatePlanCommercialVersion', aggregateId: id, payload: { ratePlanId: candidate.ratePlanId, versionNumber: candidate.versionNumber } });
      return active;
    });
  }

  private async resolveRules(input: QuoteDto, client: PrismaService | Prisma.TransactionClient = this.prisma,
    read: QuoteRead = loadQuoteData, previewAgentTier?: string, scope?: PricingScope) {
    const date = new Date(input.serviceDate);
    const channel = input.channel ? await read('channel:' + input.channel, () =>
      client.distributionChannel.findUnique({ where: { code: input.channel }, select: { id: true, code: true, type: true, active: true } })) : null;
    const channelId = channel?.id;
    const markupChannelId = channel && supportsChannelMarkup(channel) ? channel.id : undefined;
    const active = { status: CommercialRuleVersionStatus.ACTIVE, ...dateWindow(date) };
    const candidates: any[] = await read('rules:' + date.toISOString(), () => client.commercialRule.findMany({
      where: { archivedAt: null, versions: { some: active } },
      include: { versions: { where: active, orderBy: { versionNumber: 'desc' } }, agentGroup: { include: { members: true } } },
    }));
    if (!scope) {
      const plan = await read('plan:' + input.ratePlanId, () => client.ratePlan.findUnique({
        where: { id: input.ratePlanId }, include: { variant: { include: { product: true } } },
      }));
      if (!plan) throw new NotFoundException('Rate plan not found');
      scope = {
        productId: plan.variant.productId, tenantId: plan.variant.product.tenantId,
        revisionId: plan.variant.product.currentRevisionId, variantId: plan.variantId, ratePlanId: plan.id,
      };
    }
    const groupIds = input.agentTenantId ? (await client.agentGroupMember.findMany({ where: { agentTenantId: input.agentTenantId, agentGroup: { active: true } }, select: { agentGroupId: true } })).map((g) => g.agentGroupId) : [];
    const revisionId = scope.revisionId;
    const categoryCity = revisionId && candidates.some(rule => rule.scopeType === 'CATEGORY_CITY')
      ? await read('commercial-scope-listing:' + revisionId, () => client.productRevision.findFirst({
          where: { id: revisionId, status: 'PUBLISHED' }, select: categoryCitySelect,
        })) : null;
    const locationKey = categoryCityKey(categoryCity);
    const agentTenantId = input.agentTenantId;
    const agent = agentTenantId && candidates.some(rule => rule.scopeType === 'AGENT_TIER')
      ? await read('commercial-scope-tier:' + agentTenantId, () => client.agentCommercialProfile.findUnique({
          where: { tenantId: agentTenantId }, select: { tier: true },
        })) : null;
    const tier = (previewAgentTier ?? agent?.tier)?.trim().toLowerCase();
    const ids: Record<string, string | undefined> = { VENDOR: scope.tenantId, PRODUCT: scope.productId,
      VARIANT: scope.variantId, RATE_PLAN: scope.ratePlanId, AGENT: agentTenantId };
    const specificity: Record<CommercialScopeType, number> = {
      GLOBAL: 0, VENDOR: 1, CATEGORY_CITY: 2, PRODUCT: 3, VARIANT: 4, RATE_PLAN: 5, AGENT_TIER: 6, AGENT_GROUP: 7, AGENT: 8,
    };
    const matching = candidates.filter(rule => {
      const channelMatches = rule.kind === CommercialRuleKind.CHANNEL_MARKUP
        ? markupChannelId && rule.distributionChannelId === markupChannelId
        : rule.distributionChannelId == null || rule.distributionChannelId === channelId;
      if (!channelMatches) return false;
      switch (rule.scopeType) {
        case 'GLOBAL': return true;
        case 'CATEGORY_CITY': return locationKey != null && categoryCityKey(rule.categoryCity) === locationKey;
        case 'AGENT_TIER': return !!tier && rule.agentTier?.trim().toLowerCase() === tier;
        case 'AGENT_GROUP': return groupIds.includes(rule.agentGroupId);
        default: return Boolean(ids[rule.scopeType] && rule[scopeTargetFields[rule.scopeType as keyof typeof scopeTargetFields]] === ids[rule.scopeType]);
      }
    });
    const selected: any[] = [];
    for (const kind of Object.values(CommercialRuleKind)) {
      const sameKind = matching.filter((r) => r.kind === kind).map((r) => ({ r, v: r.versions[0] })).filter((x) => x.v);
      if (!sameKind.length) continue;
      const maxSpecificity = Math.max(...sameKind.map((x) => specificity[x.r.scopeType as CommercialScopeType]));
      const scopedByBusinessScope = sameKind.filter((x) => specificity[x.r.scopeType as CommercialScopeType] === maxSpecificity);
      const channelQualified = scopedByBusinessScope.some((x) => channelId && x.r.distributionChannelId === channelId);
      const scoped = scopedByBusinessScope.filter((x) => channelQualified ? x.r.distributionChannelId === channelId : x.r.distributionChannelId == null);
      const maxPriority = Math.max(...scoped.map((x) => x.v.priority));
      const top = scoped.filter((x) => x.v.priority === maxPriority);
      if (top.length > 1 && top.some((x) => x.v.stackingMode === CommercialStackingMode.EXCLUSIVE)) throw new ConflictException({ code: 'AMBIGUOUS_RULE', message: `Multiple exclusive ${kind} rules have the same specificity and priority` });
      selected.push(...top.map((x) => ({ rule: { ...x.r, versions: [x.v] }, config: x.v.config })));
    }
    return selected;
  }

  async vendorBasePricePreview(scope: PricingScope, dto: VendorRatePricePreviewDto, agreement: {
    currency: string; supplierModel: SupplierCommercialModel; supplierCommissionPercent: number | null;
    agreementCommissionBeforeBoost?: number | null;
  }) {
    const channel = 'VOYA_AGENT';
    const ratePlanId = scope.ratePlanId ?? '';
    const serviceDate = new Date(dto.serviceDate + 'T00:00:00Z');
    const rules = (await this.resolveRules({ ratePlanId, serviceDate: serviceDate.toISOString(), channel } as QuoteDto,
      this.prisma, loadQuoteData, undefined, scope)).filter(item => item.rule.kind !== 'PROMOTION');
    const perPerson = dto.pricingUnit === 'PER_PERSON';
    const rows = dto.rows.map(({ ticket, band, amount, mrp }) => {
      const quote = this.calculator.calculate({
        ratePlanId, serviceDate, units: 1, channel, agentFacingRequired: false,
        travellers: perPerson ? [{ travellerType: ticket, quantity: 1 }] : [],
      }, {
        ...agreement, pricingUnit: dto.pricingUnit, bookingMode: 'INSTANT',
        travellerPrices: perPerson ? [{ travellerType: ticket, amount }] : [],
        supplierBaseAmount: amount,
        sourcePayload: { editorV2: true, agreementPricing: true, ...(mrp !== undefined && { ticketMrp: { [ticket]: mrp } }) },
      }, rules);
      return {
        ticket, band, guestPays: quote.ready ? quote.finalAmount : null,
        youReceive: quote.supplier!.vendorPayable,
        ...(agreement.supplierModel === 'COMMISSIONABLE' && { commission: quote.supplier!.commission }),
      };
    });
    return { currency: agreement.currency, commissionPercent: agreement.supplierCommissionPercent, rows };
  }

  async guestListingPrices(input: { activityStartsAt?: Date | null; ratePlanId: string; serviceDate: Date; slotCode?: string; scheduleTemplateId: string },
    versions: any[], minimumAge = 0,
    context?: { productId: string; limits: PreviewLimits; extras: ProductAddOn[]; basket?: string; comparison?: boolean }) {
    const day = input.serviceDate;
    const applicable = versions.filter(version => {
      const source = version.sourcePayload || {};
      return (!version.effectiveFrom || version.effectiveFrom <= day) && (!version.effectiveTo || version.effectiveTo > day)
        && (!source.pricingDays?.length || source.pricingDays.includes(localDayCode(day, source.pricingTimezone)))
        && (!source.pricingSlotCodes?.length || source.pricingSlotCodes.includes(input.slotCode));
    });
    const priority = (v: any) => (v.sourcePayload?.pricingSlotCodes?.length ? 2 : 0) +
      (v.sourcePayload?.pricingDays?.length && v.sourcePayload.pricingDays.length < 7 ? 1 : 0);
    const chosen = applicable.sort((a,b) => priority(b) - priority(a) ||
      Number(b.status === 'DRAFT') - Number(a.status === 'DRAFT') || b.versionNumber - a.versionNumber)[0];
    if (!chosen) return { prices: [] };
    const version = (await applyDateRateTerms(this.prisma, input.ratePlanId, chosen, input)).version;
    const payload = version.sourcePayload || {};
    const booking = payload.bookingRules || {};
    const refund = validateRefundPolicy(booking.refundPolicy);
    const cancellation = refund.valid ? refundPolicySummary(refund.policy) : undefined;
    const amendments = !amendmentIssue(booking.amendmentTerms) ? amendmentSummary(booking.amendmentTerms) : undefined;
    const rows: VisitorRow[] = payload.visitorPrices || [];
    const categories = rows.length ? (rows[0]?.categoryMrp ? selectedBands(rows[0]) :
      (rows[0]?.saarc != null ? ['indian','foreign','saarc'] as const : ['indian','foreign'] as const)) : [undefined];
    const perPerson = version.pricingUnit === 'PER_PERSON';
    const tickets: string[] = perPerson ? version.travellerPrices.map((row: any) => row.travellerType)
      .filter((key: string) => (key !== 'INFANT' || minimumAge < 3) && (!context || eligibleTicket(key, context.limits))) : ['GROUP'];
    const rules = await this.resolveRules({ ratePlanId: input.ratePlanId, serviceDate: day.toISOString(), channel: 'VOYA_AGENT' } as QuoteDto);
    const singleRules = [...rules];
    if (context) await this.appendVendorPromotion(singleRules, context.productId,
      { ...input, travellers: perPerson ? [{travellerType: tickets[0], quantity: 1}] : [] }, this.prisma, loadQuoteData, true);
    const prices = Array.from(categories).flatMap(band => tickets.map(ticket => {
      const row = rows.find(item => item.travellerType === ticket);
      const mrp = band && row?.categoryMrp ? row.categoryMrp[band] : payload.ticketMrp?.[ticket];
      const result = this.calculator.calculate({ ...input, channel: 'VOYA_AGENT', units: 1, agentFacingRequired: false,
        travellers: perPerson ? [{ travellerType: ticket, quantity: 1 }] : [],
        visitorCategory: band?.toUpperCase() as 'INDIAN' | 'FOREIGN' | 'SAARC' | undefined, visitorEligibilityVerified: true,
      }, version, singleRules);
      // Project public amounts only. Never fall back to supplier costs on an incomplete quote.
      const net = version.supplierModel === 'NET_RATE' ? (band ? row?.[band] : perPerson ?
        version.travellerPrices.find((t: any) => t.travellerType === ticket)?.amount : version.supplierBaseAmount) : undefined;
      return { ticket, band, ...(context?.comparison && net != null ? { net: String(net) } : {}), currency: version.currency, amount: result.ready ? result.finalAmount : null,
        mrp: mrp != null && Number.isFinite(Number(mrp)) ? String(mrp) : undefined };
    }));
    if (context?.basket) {
      const { issue, ...items } = previewBasket(context.basket, context.limits, context.extras, tickets, categories);
      if (issue) return { prices, cancellation, amendments, issue };
      await this.appendVendorPromotion(rules, context.productId, { ...input, travellers: items.travellers }, this.prisma, loadQuoteData, true);
      const quote = this.calculator.calculate({ ...input, channel: 'VOYA_AGENT', agentFacingRequired: false,
        visitorEligibilityVerified: true, ...items }, version, rules);
      const subtotal = (quote.calculationOutputs as { ticketAmount?: string })?.ticketAmount ?? quote.finalAmount;
      return { prices, cancellation, amendments, ...(quote.ready ?
        { estimate: { total: quote.finalAmount, subtotal, currency: version.currency, savings: quote.promotionAmount } } :
        { issue: 'No price is available for this selection.' }) };
    }
    return { prices, cancellation, amendments };
  }

  async listingPrices(variants: Array<{ id: string; ratePlans?: any[] }>, minimumAge = 0) {
    const candidates = variants.flatMap(variant => (variant.ratePlans ?? []).flatMap(plan =>
      (plan.commercialVersions ?? []).map((version: any) => ({ plan, version }))));
    const now = new Date();
    const prices = await Promise.all(candidates.map(async ({ plan, version }) => {
      const currency = String(version.currency || plan.currency || 'INR').toUpperCase();
      const people = (version.travellerPrices ?? []).filter((price: any) => price.amount != null &&
        (minimumAge < 3 || price.travellerType !== 'INFANT'));
      const raw = version.pricingUnit === 'PER_PERSON' || version.pricingUnit == null
        ? people.map((price: any) => Number(price.amount))
        : version.supplierBaseAmount != null ? [Number(version.supplierBaseAmount)] : [];
      if (!raw.length) return null;
      if (version.supplierModel !== 'NET_RATE') return { currency, amount: Math.min(...raw) };
      const serviceDate = new Date(Math.max(now.getTime(), new Date(version.effectiveFrom).getTime()));
      if (!Number.isFinite(serviceDate.getTime())) return null;
      let rules;
      try {
        rules = (await this.resolveRules({ ratePlanId: plan.id, serviceDate: serviceDate.toISOString(), channel: 'VOYA_AGENT' } as QuoteDto))
          .filter(item => item.rule.kind === 'VOYA_REVENUE');
      } catch (error) {
        if (error instanceof ConflictException) return null;
        throw error;
      }
      if (!rules.length) return null;
      const isEditorV2 = version.sourcePayload?.editorV2 === true;
      const listingVersion = { ...version, sourcePayload: isEditorV2 ? { editorV2: true, ticketMrp: version.sourcePayload.ticketMrp } : {}, ratePeriods: [] };
      const selections = version.pricingUnit === 'PER_PERSON'
        ? people.map((price: any) => [{ travellerType: price.travellerType, quantity: 1 }]) : [[]];
      const amounts = selections.map((travellers: any) => this.calculator.calculate({
        ratePlanId: plan.id, serviceDate, units: 1, travellers, agentFacingRequired: false,
      }, listingVersion, rules).agentFacingAmount);
      return { currency, amount: Math.min(...amounts.map(Number)) };
    }));
    const minima = new Map<string, number>();
    for (const price of prices) if (price && Number.isFinite(price.amount))
      minima.set(price.currency, Math.min(minima.get(price.currency) ?? Infinity, price.amount));
    return Array.from(minima, ([currency, amount]) => ({ currency, amount }))
      .sort((left, right) => left.currency.localeCompare(right.currency));
  }

  /** Trusted server-side calculation seam for marketplace and Phase 6.
   * The caller has already established the agent context; this method never
   * uses vendor-user ownership checks and returns the full internal result
   * only to other backend services.
   */
  async evaluateInternal(input: { ratePlanId: string; serviceDate: Date; activityStartsAt?: Date | null; openDated?: boolean; units: number; travellers: Array<{ travellerType: string; quantity: number }>; agentTenantId?: string; channel?: string; agentFacingRequired?: boolean; slotCode?: string; scheduleTemplateId?: string; pickupOption?: PickupOption; addOns?: BookingAddOn[]; includeProductAddOns?: boolean; visitorCategory?: 'INDIAN' | 'FOREIGN' | 'SAARC'; visitorEligibilityVerified?: boolean }, client: PrismaService | Prisma.TransactionClient = this.prisma, read: QuoteRead = loadQuoteData, preview?: CommercialPreview) {
    const plan = await read('plan:' + input.ratePlanId, () => client.ratePlan.findUnique({
      where: { id: input.ratePlanId }, include: { variant: { include: { product: true } } },
    }));
    if (!plan) throw new NotFoundException('Rate plan not found');
    const day = input.serviceDate.toISOString();
    const versions = await read('versions:' + plan.id + ':' + day, () => client.ratePlanCommercialVersion.findMany({
      where: { ratePlanId: plan.id, status: CommercialVersionStatus.ACTIVE, ...dateWindow(input.serviceDate) }, include: versionSelect,
    }));
    const applicableVersions = versions.filter((version: any) => { const payload = version.sourcePayload as any; if (input.openDated ? openDatedValidity(payload) == null : input.openDated === false && payload?.availabilityBookingType === "OPEN") return false; if (input.openDated) return true; const dayCode = localDayCode(input.serviceDate, payload?.pricingTimezone); const pricingDays: string[] = Array.isArray(payload?.pricingDays) ? payload.pricingDays : []; const pricingSlots: string[] = Array.isArray(payload?.pricingSlotCodes) ? payload.pricingSlotCodes : []; return (!pricingDays.length || pricingDays.includes(dayCode)) && (!pricingSlots.length || (input.slotCode && pricingSlots.includes(input.slotCode))); });
    const specificity = (version: any) => { const payload = version.sourcePayload as any; return (Array.isArray(payload?.pricingSlotCodes) && payload.pricingSlotCodes.length ? 2 : 0) + (Array.isArray(payload?.pricingDays) && payload.pricingDays.length && payload.pricingDays.length < 7 ? 1 : 0); };
    const maxSpecificity = applicableVersions.length ? Math.max(...applicableVersions.map(specificity)) : 0;
    const selectedVersions = applicableVersions.filter((version: any) => specificity(version) === maxSpecificity);
    let version: any = null;
    let ambiguousVersion = false;
    try { version = selectEffectiveVersion(selectedVersions as any, input.serviceDate); } catch { ambiguousVersion = true; }
    const specialTerms = this.specialTerms;
    if (!input.openDated && specialTerms && version) {
      version = await read('terms:' + version.id + ':' + day, () => specialTerms.versionForDate(client, plan, version, input.serviceDate));
    }
    const dated = version && !input.openDated ? await read(
      'calendar:' + version.id + ':' + day + ':' + input.scheduleTemplateId + ':' + input.slotCode,
      () => applyDateRateTerms(client, plan.id, version, input),
    ) : null;
    if (dated) version = dated.version;
    if (version?.bookingMode === 'VENDOR_CONFIRMATION' && (plan.sourcePayload as { vendorEditorV2?: boolean })?.vendorEditorV2) {
      version = { ...version, confirmationSlaMinutes: vendorConfirmationMinutes };
    }
    let rules = await this.resolveRules({ ...input, serviceDate: day } as QuoteDto, client, read, preview?.agentTier?.name);
    if (preview?.agentTier && !rules.some(item => item.rule.kind === 'AGENT_COMMERCIAL' && item.rule.scopeType === 'AGENT_TIER')) {
      // A tier-only estimate uses the tier default unless an approved tier rule applies.
      rules = rules.filter(item => item.rule.kind !== 'AGENT_COMMERCIAL');
      rules.push({
        rule: { id: 'preview-agent-tier-default', kind: CommercialRuleKind.AGENT_COMMERCIAL, scopeType: CommercialScopeType.AGENT_TIER },
        config: { model: 'SELLING_PRICE_COMMISSION', commissionPercent: String(preview.agentTier.commissionPercent) },
      });
    }
    const qaOverride = await getQaOnlyEligibilityOverride(client, plan.variant.productId, input.agentTenantId, new Date(), plan.id);
    if (qaOverride && input.channel === 'VOYA_AGENT') {
      rules = rules.filter((item) => item.rule.kind !== CommercialRuleKind.VOYA_REVENUE && item.rule.kind !== CommercialRuleKind.AGENT_COMMERCIAL);
      const qaVersion = { id: `qa-only:${plan.id}:${input.agentTenantId}`, priority: 1_000_000, stackingMode: CommercialStackingMode.EXCLUSIVE, effectiveFrom: new Date(input.serviceDate), effectiveTo: new Date(qaOverride.expiresAt) };
      rules.push({ rule: { id: `qa-only-voya-revenue:${plan.id}:${input.agentTenantId}`, kind: CommercialRuleKind.VOYA_REVENUE, scopeType: CommercialScopeType.RATE_PLAN, versions: [qaVersion] }, config: { model: 'MARKUP_PERCENT', percent: String(qaOverride.voyaRevenuePercent) } });
      rules.push({ rule: { id: `qa-only-agent-commercial:${plan.id}:${input.agentTenantId}`, kind: CommercialRuleKind.AGENT_COMMERCIAL, scopeType: CommercialScopeType.AGENT, versions: [qaVersion] }, config: { model: 'NET_PLUS_MARKUP', markupAmount: String(qaOverride.agentMarkupAmount) } });
    }
    const promotionPreview = preview?.vendorPromotion;
    if (promotionPreview === undefined) {
      await this.appendVendorPromotion(rules, plan.variant.productId, input, client, read);
    } else if (promotionPreview && (promotionPreview.stackWithPlatform || !rules.some(item => item.rule.kind === 'PROMOTION'))) {
      this.addVendorPromotionRule(rules, { id: 'preview', startsAt: input.serviceDate, endsAt: input.serviceDate },
        promotionPreview.discountType, promotionPreview.value);
    }
    const revision = (input.includeProductAddOns || input.addOns?.length) && plan.variant.product.currentRevisionId
      ? await client.productRevision.findUnique({ where: { id: plan.variant.product.currentRevisionId }, select: { sourcePayload: true } }) : null;
    const availableAddOns = availableProductAddOns(revision?.sourcePayload);
    const pricedAddOns = resolveProductAddOns(availableAddOns, input.addOns);
    const pickupFee = input.pickupOption === 'DISTANT' ? pickupOffer(plan.variant)?.distantFee : undefined;
    if (pricedAddOns && pickupFee) pricedAddOns.push({ id: 'distant-pickup', name: 'Distant pickup fee', price: pickupFee, quantity: 1 });
    const pricingInput = { ...input, ...(pricedAddOns?.length ? { pricedAddOns } : {}) };
    const result = this.calculator.calculate(pricingInput, version, rules);
    if (!pricedAddOns) { result.ready = false; result.reasonCodes.push('ADD_ON_NO_LONGER_AVAILABLE'); }
    Object.assign(result, { availableAddOns });
    const amendmentTerms = version?.sourcePayload?.bookingRules?.amendmentTerms;
    if (amendmentTerms) Object.assign(result, { amendmentTerms });
    const categoryMrp = version?.sourcePayload?.visitorPrices?.[0]?.categoryMrp;
    if (categoryMrp) Object.assign(result, { visitorCategories: Object.keys(categoryMrp).map(key => key.toUpperCase()) });
    Object.assign(result, { visitorPricingAvailable: Array.isArray(version?.sourcePayload?.visitorPrices) && version.sourcePayload.visitorPrices.length > 0, saarcPricingAvailable: Boolean(version?.sourcePayload?.visitorPrices?.some((row: any) => row.saarc != null)) });
    this.attachSpecialTerms(result, version);
    if (dated?.trace) result.calculationInputs = { ...result.calculationInputs as object, ...dated.trace };
    if (input.openDated) Object.assign(result, { openDatedValidityDays: openDatedValidity(version?.sourcePayload) });
    if (qaOverride && input.channel === 'VOYA_AGENT') (result as any).qaOnlyTestFixture = true;
    if (ambiguousVersion && !result.reasonCodes.includes('AMBIGUOUS_RULE')) { result.reasonCodes.push('AMBIGUOUS_RULE'); result.ready = false; }
    const availabilityPayload = version?.sourcePayload as any;
    if (availabilityPayload?.availabilityBookingType === 'OPEN' && Number.isInteger(availabilityPayload.openDatedValidityDays)) {
      const latestAllowed = new Date();
      latestAllowed.setHours(23, 59, 59, 999);
      latestAllowed.setDate(latestAllowed.getDate() + Number(availabilityPayload.openDatedValidityDays));
      if (input.serviceDate > latestAllowed) {
        result.reasonCodes.push('OPEN_DATED_VALIDITY_EXCEEDED');
        result.ready = false;
      }
    }
    if (version?.bookingMode !== 'INSTANT' && (!Number.isInteger(version?.confirmationSlaMinutes) || version.confirmationSlaMinutes <= 0)) { if (!result.reasonCodes.includes('CONFIRMATION_SLA_MISSING')) result.reasonCodes.push('CONFIRMATION_SLA_MISSING'); result.ready = false; }
    result.confirmationSlaMinutes = version?.bookingMode === 'INSTANT' ? null : version?.confirmationSlaMinutes ?? null;
    result.quoteFingerprint = this.quoteFingerprint(result);
    if (preview?.commissionBoost) {
      const commissionBoostEstimate = estimateCommissionBoost(preview.commissionBoost, result, Boolean(qaOverride && input.channel === 'VOYA_AGENT'), () =>
        this.calculator.calculate(pricingInput, {
          ...version,
          supplierCommissionPercent: version.agreementCommissionBeforeBoost,
          agreementCommissionBeforeBoost: undefined,
        }, rules));
      return { ...result, commissionBoostEstimate };
    }
    return result;
  }

  async websiteBenchmarkChannels(client: Prisma.TransactionClient, productId: string, variantId: string, ratePlanId: string) {
    const mappings = await client.ratePlanChannelMapping.findMany({
      where: { ratePlanId, status: 'ACTIVE', channel: { active: true,
        productMappings: { some: { productId, status: 'ACTIVE' } },
        variantMappings: { some: { variantId, status: 'ACTIVE' } } } },
      select: { channel: { select: { code: true, name: true, type: true } } },
    });
    return mappings.map(row => row.channel).filter(channel => channel.code === 'VOYA_AGENT' ||
      channel.type === 'OTA' || /mmt|makemytrip/i.test((channel.code + channel.name).replace(/[^a-z]/gi, '')));
  }

  async websiteBenchmarkRates(client: Prisma.TransactionClient,
    input: Parameters<CommercialService['evaluateInternal']>[0], currency: string, channels: { code: string; name: string }[], read?: QuoteRead) {
    const comparisons = await Promise.all(channels.map(async channel => ({
      channel: channel.code, name: channel.name,
      quote: await this.evaluateInternal({ ...input, channel: channel.code, addOns: undefined, pickupOption: undefined }, client, read),
    })));
    return comparisons.filter(row => row.quote.ready && row.quote.currency === currency)
      .map(row => ({ channel: row.channel, name: row.name, price: row.quote.finalAmount }))
      .sort((a, b) => a.channel.localeCompare(b.channel));
  }

  private async appendVendorPromotion(rules: Array<{ rule: any; config: any }>, productId: string, input: { serviceDate: Date; activityStartsAt?: Date | null; travellers: Array<{ travellerType: string; quantity: number }> }, client: PrismaService | Prisma.TransactionClient, read: QuoteRead = loadQuoteData, readOnly = false) {
    const db = client as any;
    if (typeof db.promotion?.findFirst !== 'function') return;
    const now = new Date();
    const promotion: any = await read('promotion:' + productId + ':' + input.serviceDate.toISOString(), () =>
      db.promotion.findFirst({ where: { productId, active: true, draft: false, startsAt: { lte: input.serviceDate }, endsAt: { gte: input.serviceDate },
        OR: [{ bookingStartsAt: null }, { bookingStartsAt: { lte: now } }], AND: [{ OR: [{ bookingEndsAt: null }, { bookingEndsAt: { gte: now } }] }] },
      orderBy: { createdAt: 'asc' } }));
    if (!promotion) return;
    if (promotion.validWeekdays?.length) {
      const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(input.serviceDate).toUpperCase();
      const weekdayCode = ({ MON: 'MON', TUE: 'TUE', WED: 'WED', THU: 'THU', FRI: 'FRI', SAT: 'SAT', SUN: 'SUN' } as Record<string, string>)[weekday];
      if (!promotion.validWeekdays.includes(weekdayCode)) return;
    }
    const condition = Number(promotion.conditionValue);
    if (['EARLY_BIRD', 'LAST_MINUTE', 'GROUP_DISCOUNT'].includes(promotion.promotionType) &&
        (!Number.isInteger(condition) || condition < 1)) return;
    if (promotion.promotionType === 'EARLY_BIRD') {
      const target = input.activityStartsAt ? new Date(input.activityStartsAt) : new Date(input.serviceDate);
      const leadDays = Math.floor((Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate()) - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86400000);
      if (leadDays < condition) return;
    } else if (promotion.promotionType === 'LAST_MINUTE') {
      const hoursUntilStart = input.activityStartsAt ? (new Date(input.activityStartsAt).getTime() - now.getTime()) / 3600000 : Number.POSITIVE_INFINITY;
      if (hoursUntilStart < 0 || hoursUntilStart > condition) return;
    } else if (promotion.promotionType === 'GROUP_DISCOUNT') {
      const pax = input.travellers.reduce((total, traveller) => total + Number(traveller.quantity || 0), 0);
      if (pax < condition) return;
    }
    if (rules.some((item) => item.rule.kind === 'PROMOTION') && !promotion.stackWithPlatform) return;
    if (promotion.maxDiscountedBookings != null) {
      if (typeof db.$queryRaw !== 'function') return;
      if (!readOnly) await db.$queryRaw`SELECT "id" FROM "Promotion" WHERE "id" = ${promotion.id} FOR UPDATE`;
      const rows = await db.$queryRaw<Array<{ count: bigint | number }>>`SELECT COUNT(*)::bigint AS "count" FROM "BookingEconomicsSnapshot" WHERE "promotionContext"->>'vendorPromotionId' = ${promotion.id}`;
      if (Number(rows[0]?.count || 0) >= Number(promotion.maxDiscountedBookings)) return;
    }
    const fixed = promotion.promotionType === 'FLAT_OFF' || (promotion.discountAmount != null && Number(promotion.discountPercent) === 0);
    const value = fixed ? Number(promotion.discountAmount || 0) : Number(promotion.discountPercent || 0);
    if (!(value > 0)) return;
    this.addVendorPromotionRule(rules, promotion, fixed ? 'FIXED' : 'PERCENT', value);
  }

  private addVendorPromotionRule(rules: Array<{ rule: any; config: any }>, promotion: { id: string; name?: string; startsAt: Date; endsAt: Date }, discountType: 'FIXED' | 'PERCENT', value: number) {
    const id = 'vendor-promotion:' + promotion.id;
    rules.push({
      rule: { id, kind: 'PROMOTION', scopeType: 'PRODUCT', versions: [{ id, priority: 0, stackingMode: 'STACK', effectiveFrom: promotion.startsAt, effectiveTo: promotion.endsAt }] },
      config: { discountType, value: String(value), funder: 'SUPPLIER', applicationStage: 'POST_TAX', vendorPromotionId: promotion.id, vendorPromotionName: promotion.name },
    });
  }

  async previewVendorPromotion(user: AuthUser, dto: VendorPromotionPreviewDto) {
    if (dto.discountType === 'PERCENT' && dto.value > 100) throw new BadRequestException('Enter a discount up to 100%.');
    const plan = await this.ownedRatePlan(user, dto.ratePlanId);
    const serviceDate = new Date(dto.serviceDate);
    const session = await this.prisma.serviceSession.findFirst({
      where: { serviceDate, status: 'OPEN', archivedAt: null, scheduleTemplate: { archivedAt: null, ratePlanMappings: { some: { ratePlanId: plan.id, active: true } } } },
      orderBy: [{ localStartTime: 'asc' }, { id: 'asc' }],
    });
    const input = {
      ratePlanId: plan.id, serviceDate, units: 1, travellers: [{ travellerType: dto.travellerType, quantity: dto.partySize }],
      channel: 'VOYA_WEB', agentFacingRequired: false, openDated: false,
      ...(session ? { activityStartsAt: session.startsAt, slotCode: session.sessionKey, scheduleTemplateId: session.scheduleTemplateId } : {}),
    };
    const [standard, discounted] = await Promise.all([
      this.evaluateInternal(input, this.prisma, loadQuoteData, { vendorPromotion: null }),
      this.evaluateInternal(input, this.prisma, loadQuoteData, { vendorPromotion: dto }),
    ]);
    if (!standard.ready || !discounted.ready || !standard.supplier || !discounted.supplier) {
      throw new BadRequestException('A checkout price is unavailable for this date and ticket selection.');
    }
    return { standardPrice: standard.finalAmount, discountedPrice: discounted.finalAmount, commission: discounted.supplier.commission,
      vendorPayable: discounted.supplier.vendorPayable, standardVendorPayable: standard.supplier.vendorPayable,
      currency: discounted.currency, startTime: session?.localStartTime,
      promotionApplied: discounted.appliedRules.some(rule => rule.ruleId === 'vendor-promotion:preview') };
  }

  projectForAgent(result: any) {
    return {
      ...(result.openDatedValidityDays ? { openDatedValidityDays: result.openDatedValidityDays } : {}),
      currency: result.currency,
      pricingUnit: result.pricingUnit,
      bookingMode: result.bookingMode,
      finalAmount: result.finalAmount,
      agentFacingAmount: result.agentFacingAmount,
      ...(result.calculationOutputs?.ticketMrp ? { ticketMrp: result.calculationOutputs.ticketMrp } : {}),
      ...((result.calculationOutputs?.addOns?.length) ? { ticketAmount: result.calculationOutputs.ticketAmount, addOns: result.calculationOutputs.addOns.map(({ id, name, price, quantity, amount }: any) => ({ id, name, price, quantity, amount })) } : {}),
      tax: result.tax ? { mode: result.tax.mode, amount: result.tax.amount } : null,
      promotion: {
        amount: result.promotionAmount,
        funder: result.promotionFunder,
        ...agentPromotion(result.promotionDisplay),
      },
      commercialEligibility: result.commercialEligibility,
      ratePlanCommercialVersionId: result.ratePlanCommercialVersionId,
      ready: result.ready,
      reasonCodes: result.reasonCodes,
      quoteFingerprint: result.quoteFingerprint ?? this.quoteFingerprint(result),
      confirmationSlaMinutes: result.confirmationSlaMinutes ?? null,
    };
  }

  quoteFingerprint(result: any) {
    const inputs = (result.calculationInputs || {}) as any;
    return fingerprint({ ratePlanCommercialVersionId: result.ratePlanCommercialVersionId ?? null, currency: result.currency ?? null, pricingUnit: result.pricingUnit ?? null, bookingMode: result.bookingMode ?? null, finalAmount: result.finalAmount ?? null, tax: result.tax ?? null, promotion: result.promotion ?? { amount: result.promotionAmount ?? null, funder: result.promotionFunder ?? null }, foc: result.foc ?? { amount: result.focAmount ?? null }, commercialEligibility: result.commercialEligibility ?? null, visitorCategory: inputs.visitorCategory ?? null, visitorEligibilityVerified: inputs.visitorEligibilityVerified === true, ruleVersionIds: (result.appliedRules ?? []).map((rule: any) => rule.ruleVersionId).sort(), ...(inputs.specialTermsId ? { specialTermsId: inputs.specialTermsId } : {}), calendarPrices: inputs.calendarPrices ?? null, commissionBoost: inputs.commissionBoost ?? null, ...(inputs.pricedAddOns?.length ? { addOns: inputs.pricedAddOns } : {}) });
  }

  private attachSpecialTerms(result: { calculationInputs: unknown }, version: any) {
    const specialTermsId = version?.sourcePayload?.specialTermsId;
    if (specialTermsId) result.calculationInputs = { ...(result.calculationInputs as Record<string, unknown>), specialTermsId };
  }

  async commissionBoosts(ratePlanIds?: string[]) {
    const versions = await this.prisma.ratePlanCommercialVersion.findMany({
      where: { ...commissionBoostVersionWhere, ratePlanId: ratePlanIds ? { in: ratePlanIds } : undefined },
      select: { id: true, sourcePayload: true, supplierCommissionPercent: true, effectiveFrom: true, effectiveTo: true,
        ratePlan: { select: { id: true, name: true, validFrom: true, validTo: true, variant: { select: { name: true, product: {
          select: { productCode: true, currentRevision: { select: { productName: true } }, tenant: { select: { name: true } } },
        } } } } } },
      orderBy: [{ effectiveFrom: 'desc' }, { id: 'asc' }],
    });
    const now = new Date();
    return versions.flatMap(version => {
      const { ratePlan } = version;
      const effectiveFrom = new Date(Math.max(+version.effectiveFrom, +ratePlan.validFrom));
      const effectiveTo = new Date(Math.min(version.effectiveTo ? +version.effectiveTo : Infinity, +ratePlan.validTo));
      const boost = currentCommissionBoost({ ...version, effectiveFrom, effectiveTo }, now);
      if (!boost) return [];
      const { product } = ratePlan.variant;
      return [{ id: version.id, vendor: product.tenant.name, product: product.currentRevision?.productName || product.productCode,
        ratePlanId: ratePlan.id, plan: ratePlan.name, option: ratePlan.variant.name, ...boost }];
    });
  }

  async adminPricePreview(dto: AdminPricePreviewDto) {
    const { commissionBoostVersionId, expectedBookings, previewAgentTier, previewSessionId, openDated, beforeAgencyTerms, ...selection } = dto;
    if (beforeAgencyTerms && (selection.channel !== 'VOYA_AGENT' || selection.agentTenantId || previewAgentTier)) {
      throw new BadRequestException('Choose the catalogue price without selecting an agency or tier.');
    }
    if (previewSessionId && openDated) throw new BadRequestException('Choose an open-dated ticket or a scheduled departure.');
    if (previewAgentTier != null && (selection.channel !== 'VOYA_AGENT' || selection.agentTenantId)) {
      throw new BadRequestException('Select an agent tier or an agency for an Agent portal preview.');
    }
    const tiers = previewAgentTier != null ? await commercialAgentTierDefaults(this.prisma) : undefined;
    const agentTier = tiers?.find(tier => tier.name.trim().toLowerCase() === previewAgentTier?.trim().toLowerCase());
    if (previewAgentTier != null && (!agentTier || !Number.isFinite(Number(agentTier.commissionPercent)) ||
      Number(agentTier.commissionPercent) < 0 || Number(agentTier.commissionPercent) > 100)) {
      throw new BadRequestException('Select a configured agent tier.');
    }
    const requestedDate = new Date(selection.serviceDate);
    const requestedSlot = selection.slotCode?.trim();
    const sessions = requestedSlot || previewSessionId ? await this.prisma.serviceSession.findMany({
      where: {
        serviceDate: new Date(indiaServiceDay.format(requestedDate) + 'T00:00:00Z'),
        status: 'OPEN', archivedAt: null,
        scheduleTemplate: { status: 'ACTIVE', archivedAt: null, ratePlanMappings: { some: { ratePlanId: selection.ratePlanId, active: true } } },
        AND: [{ OR: [{ slotTemplateId: null }, { slotTemplate: { active: true, archivedAt: null } }] }],
        ...(previewSessionId ? { id: previewSessionId }
          : { OR: [{ sessionKey: requestedSlot }, { slotTemplate: { slotCode: requestedSlot } }] }),
      },
      select: { serviceDate: true, startsAt: true, sessionKey: true, scheduleTemplateId: true,
        slotTemplate: { select: { slotCode: true } } },
      take: 2,
    }) : [];
    if (sessions.length > 1) throw new BadRequestException('More than one session matches this code and service day. Enter a unique session code.');
    const session = sessions[0];
    if (previewSessionId && !session) throw new BadRequestException('The linked departure is no longer open for this rate plan and day.');
    const input = { ...selection, serviceDate: session?.serviceDate ?? requestedDate,
      slotCode: session?.slotTemplate?.slotCode ?? session?.sessionKey ?? requestedSlot,
      openDated: session ? false : openDated, agentFacingRequired: selection.channel === 'VOYA_AGENT' && !agentTier && !beforeAgencyTerms,
      ...(session && { activityStartsAt: session.startsAt, scheduleTemplateId: session.scheduleTemplateId }),
    };
    const preview = agentTier || commissionBoostVersionId ? {
      agentTier, ...(commissionBoostVersionId && { commissionBoost: { versionId: commissionBoostVersionId, expectedBookings } }),
    } : undefined;
    const [quote, policy] = await Promise.all([
      this.evaluateInternal(input, undefined, undefined, preview),
      readPlatformMarginPolicy(this.prisma),
    ]);
    const margin = checkPlatformMargin({
      finalAmount: quote.ready ? quote.finalAmount : null,
      voyaRevenue: quote.voya?.revenue,
      agentCommission: quote.agent?.commission,
      voyaPromotionFunding: quote.promotionFundingBreakdown?.VOYA,
      channelCode: selection.channel,
    }, policy);
    const marginGuardrail = selection.channel === 'VENDOR_WEBSITE'
      ? { ...policy, netAmount: null, netPercent: null, feeAmount: null, status: 'NOT_APPLICABLE' as const }
      : margin;
    const previewSlot = (session || requestedSlot) && { code: input.slotCode, matched: Boolean(session), startsAt: session?.startsAt ?? null };
    return { ...quote, marginGuardrail, ...(agentTier && { previewAgentTier: agentTier.name }), ...(previewSlot && { previewSlot }) };
  }

  async calculatorOptions(search = '', ratePlanId?: string) {
    const text = search.trim();
    const contains = { contains: text, mode: Prisma.QueryMode.insensitive };
    const availablePlans = {
      status: 'ACTIVE', variant: { status: { not: 'ARCHIVED' }, product: { deletedAt: null, tenant: { kind: TenantKind.VENDOR } } },
    } satisfies Prisma.RatePlanWhereInput;
    const select = { id: true, name: true, ratePlanCode: true, validFrom: true, validTo: true,
      variant: { select: { name: true, revision: { select: { productName: true } },
        product: { select: { productCode: true, currentRevision: { select: { productName: true } } } } } },
    } satisfies Prisma.RatePlanSelect;
    const [plans, channels, agents, marginPolicy, tiers, selected] = await Promise.all([
      this.prisma.ratePlan.findMany({
        where: {
          ...availablePlans,
          ...(text ? { OR: [
            { name: contains }, { ratePlanCode: contains }, { variant: { name: contains } },
            { variant: { product: { productCode: contains } } },
            { variant: { product: { currentRevision: { productName: contains } } } },
            { variant: { revision: { productName: contains } } },
          ] } : {}),
        },
        select,
        orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 51,
      }),
      this.prisma.distributionChannel.findMany({ where: { active: true }, select: { id: true, code: true, name: true, type: true, active: true }, orderBy: { name: 'asc' } }),
      this.prisma.tenant.findMany({ where: { kind: TenantKind.TRAVEL_AGENT, users: { some: { active: true } } },
        select: { id: true, name: true, agentCommercialProfile: { select: { tier: true } } }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
      readPlatformMarginPolicy(this.prisma),
      commercialAgentTierDefaults(this.prisma),
      ratePlanId ? this.prisma.ratePlan.findFirst({ where: { ...availablePlans, id: ratePlanId }, select }) : null,
    ]);
    const option = (p: typeof plans[number]) => ({
      id: p.id, code: p.ratePlanCode, name: p.name, option: p.variant.name,
      product: p.variant.revision?.productName || p.variant.product.currentRevision?.productName || p.variant.product.productCode,
      validFrom: p.validFrom, validTo: p.validTo,
    });
    return {
      plans: plans.slice(0, 50).map(option), morePlans: plans.length > 50,
      selectedPlan: selected ? option(selected) : null,
      channels: channels.map(({ active, ...channel }) => ({ ...channel, supportsChannelMarkup: supportsChannelMarkup({ ...channel, active }) })),
      agents: agents.map(a => ({ id: a.id, name: a.name, tier: a.agentCommercialProfile?.tier })),
      tiers: tiers.map(tier => ({ name: tier.name, commissionPercent: Number(tier.commissionPercent) })),
      marginPolicy,
    };
  }

  async quote(user: AuthUser, dto: QuoteDto) {
    const plan = user.role === 'SUPER_ADMIN' || user.role === 'ADMIN' ? await this.prisma.ratePlan.findUnique({ where: { id: dto.ratePlanId }, include: { variant: { include: { product: true } } } }) : await this.ownedRatePlan(user, dto.ratePlanId);
    if (!plan) throw new NotFoundException('Rate plan not found');
    const versions = await this.prisma.ratePlanCommercialVersion.findMany({ where: { ratePlanId: plan.id, status: CommercialVersionStatus.ACTIVE, ...dateWindow(new Date(dto.serviceDate)) }, include: versionSelect });
    let version: any = null; let ambiguousVersion = false;
    const applicableVersions = versions.filter((item: any) => { const payload = item.sourcePayload as any; const dayCode = localDayCode(new Date(dto.serviceDate), payload?.pricingTimezone); const pricingDays: string[] = Array.isArray(payload?.pricingDays) ? payload.pricingDays : []; const pricingSlots: string[] = Array.isArray(payload?.pricingSlotCodes) ? payload.pricingSlotCodes : []; return (!pricingDays.length || pricingDays.includes(dayCode)) && (!pricingSlots.length || (dto.slotCode && pricingSlots.includes(dto.slotCode))); });
    const specificity = (item: any) => { const payload = item.sourcePayload as any; return (Array.isArray(payload?.pricingSlotCodes) && payload.pricingSlotCodes.length ? 2 : 0) + (Array.isArray(payload?.pricingDays) && payload.pricingDays.length && payload.pricingDays.length < 7 ? 1 : 0); };
    const maxSpecificity = applicableVersions.length ? Math.max(...applicableVersions.map(specificity)) : 0;
    try { version = selectEffectiveVersion(applicableVersions.filter((item: any) => specificity(item) === maxSpecificity) as any, new Date(dto.serviceDate)); } catch { ambiguousVersion = true; }
    if (this.specialTerms && version) version = await this.specialTerms.versionForDate(this.prisma, plan, version, new Date(dto.serviceDate));
    const input = { ...dto, serviceDate: new Date(dto.serviceDate) };
    const dated = version ? await applyDateRateTerms(this.prisma, plan.id, version, input) : null;
    if (dated) version = dated.version;
    const result = this.calculator.calculate(input, version, await this.resolveRules(dto));
    if (dated?.trace) result.calculationInputs = { ...result.calculationInputs as object, ...dated.trace };
    this.attachSpecialTerms(result, version);
    if (ambiguousVersion && !result.reasonCodes.includes('AMBIGUOUS_RULE')) { result.reasonCodes.push('AMBIGUOUS_RULE'); result.ready = false; }
    return { ...result, projection: 'INTERNAL', confidential: { supplier: result.supplier, voya: result.voya, agent: result.agent } };
  }

  toBookingSnapshotData(quote: any) {
    if (!quote.ratePlanCommercialVersionId || !quote.supplier) throw new ConflictException('Quote is not snapshot-ready');
    return {
      ratePlanCommercialVersionId: quote.ratePlanCommercialVersionId,
      currency: quote.currency, pricingUnit: quote.pricingUnit, supplierCommercialModel: quote.supplier.model,
      supplierGrossBasis: quote.supplier.grossBasis, supplierCommission: quote.supplier.commission, vendorPayable: quote.supplier.vendorPayable,
      voyaRevenueModel: quote.voya?.model, voyaRevenue: quote.voya?.revenue || '0.00', agentCommercialModel: quote.agent?.model,
      agentFacingAmount: quote.agentFacingAmount, agentCommission: quote.agent?.commission || '0.00', taxMode: quote.tax?.mode || 'NONE',
      taxAmount: quote.tax?.amount || '0.00', taxContext: quote.tax?.context || quote.tax || {}, promotionAmount: quote.promotionAmount,
      promotionFunder: ['SUPPLIER', 'VOYA', 'AGENT', 'SHARED'].includes(quote.promotionFunder) ? quote.promotionFunder : null, promotionContext: {
        applicationStage: quote.promotionApplicationStage, fundingBreakdown: quote.promotionFundingBreakdown,
        vendorPromotionId: quote.appliedRules?.find((rule: any) => rule.config?.vendorPromotionId)?.config?.vendorPromotionId ?? null,
        ...(quote.promotionDisplay ? { display: agentPromotion(quote.promotionDisplay) } : {}),
      },
      focAmount: quote.foc?.discountAmount || quote.focAmount || '0.00', focContext: quote.foc || {}, finalAmount: quote.finalAmount,
      commercialEligibility: { decision: quote.commercialEligibility }, calculationInputs: quote.calculationInputs, calculationOutputs: quote.calculationOutputs, ruleTrace: quote.appliedRules,
    };
  }

  async listRules() {
    const rows = await this.prisma.commercialRule.findMany({
      where: { archivedAt: null },
      include: {
        ...scopeRelations,
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: { createdBy: { select: { fullName: true } }, activatedBy: { select: { fullName: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const publicCodes = await publicIdentifierMap(this.prisma, PublicEntity.COMMERCIAL_RULE, rows.map(row => row.id));
    return rows.map(row => ({ ...row, publicCode: publicCodes.get(row.id) || null, scopeLabel: pricingScopeLabel(row) }));
  }
  ruleScopeOptions(scope: CommercialScopeType, q = '') {
    return commercialRuleScopeOptions(this.prisma, scope, q);
  }
  private async validateScope(dto: CreateCommercialRuleDto) {
    if (dto.kind === CommercialRuleKind.CHANNEL_MARKUP) {
      if (!dto.distributionChannelId) throw new ConflictException('Select a partner sales channel for the markup.');
      const channel = await this.prisma.distributionChannel.findUnique({
        where: { id: dto.distributionChannelId }, select: { code: true, type: true, active: true },
      });
      if (!channel || !supportsChannelMarkup(channel)) throw new NotFoundException('Active partner sales channel not found.');
    }
    const fields = Object.entries(scopeTargetFields).filter(([, field]) => dto[field] != null);
    if (dto.scopeType === 'GLOBAL' && fields.length) throw new ConflictException('GLOBAL rules cannot contain scope ids');
    if (dto.scopeType !== 'GLOBAL' && (fields.length !== 1 || fields[0][0] !== dto.scopeType)) throw new ConflictException(`Exactly one ${dto.scopeType} scope id is required`);
    if (dto.scopeType === 'VENDOR') { const tenant = await this.prisma.tenant.findUnique({ where: { id: dto.vendorTenantId }, select: { kind: true } }); if (tenant?.kind !== TenantKind.VENDOR) throw new ConflictException('vendorTenantId must identify a vendor tenant'); }
    if (dto.scopeType === 'AGENT') { const tenant = await this.prisma.tenant.findUnique({ where: { id: dto.agentTenantId }, select: { kind: true } }); if (tenant?.kind !== TenantKind.TRAVEL_AGENT) throw new ConflictException('agentTenantId must identify a travel-agent tenant'); }
    if (dto.scopeType === 'AGENT_GROUP' && !(await this.prisma.agentGroup.findFirst({ where: { id: dto.agentGroupId, active: true }, select: { id: true } }))) throw new NotFoundException('Active agent group not found');
    if (dto.scopeType === 'PRODUCT' && !(await this.prisma.product.findUnique({ where: { id: dto.productId }, select: { id: true } }))) throw new NotFoundException('Product not found');
    if (dto.scopeType === 'VARIANT' && !(await this.prisma.productVariant.findUnique({ where: { id: dto.variantId }, select: { id: true } }))) throw new NotFoundException('Variant not found');
    if (dto.scopeType === 'RATE_PLAN' && !(await this.prisma.ratePlan.findUnique({ where: { id: dto.ratePlanId }, select: { id: true } }))) throw new NotFoundException('Rate plan not found');
    const categoryCity = categoryCityTarget(dto.categoryCity);
    if (dto.scopeType === 'CATEGORY_CITY' && (!categoryCity || !(await publishedCategoryCity(this.prisma, categoryCity)))) {
      throw new NotFoundException('Published category in this city not found.');
    }
    const agentTier = dto.agentTier?.trim();
    if (dto.scopeType === 'AGENT_TIER' && (!agentTier || !(await commercialAgentTiers(this.prisma)).includes(agentTier))) {
      throw new NotFoundException('Approved agent tier not found.');
    }
    return { vendorTenantId: dto.vendorTenantId, productId: dto.productId, variantId: dto.variantId, ratePlanId: dto.ratePlanId,
      agentGroupId: dto.agentGroupId, agentTenantId: dto.agentTenantId, agentTier,
      categoryCity: categoryCity ? { ...categoryCity } : undefined, distributionChannelId: dto.distributionChannelId };
  }

  async createRule(user: AuthUser, dto: CreateCommercialRuleDto) {
    if (!user.sub) throw new ForbiddenException();
    const scopeFields = await this.validateScope(dto);
    return this.prisma.$transaction(async (tx) => {
      const rule = await tx.commercialRule.create({ data: { code: dto.code, name: dto.name, kind: dto.kind, scopeType: dto.scopeType, ...scopeFields, createdById: user.sub } });
      await ensurePublicIdentifier(tx, PublicEntity.COMMERCIAL_RULE, rule.id, await allocatePublicCode(tx, PublicEntity.COMMERCIAL_RULE, 'RULE-', 4));
      await this.audit.write(tx, { actor: user, action: 'COMMERCIAL_RULE_CREATED', entityType: 'CommercialRule', entityId: rule.id, afterState: { code: rule.code, kind: rule.kind, scopeType: rule.scopeType, ...scopeFields } });
      await this.outbox.enqueue(tx, { eventType: 'COMMERCIAL_RULE_CREATED', aggregateType: 'CommercialRule', aggregateId: rule.id, payload: { code: rule.code, kind: rule.kind, scopeType: rule.scopeType } });
      return rule;
    }).catch((error) => {
      if (error?.code === 'P2002') throw new ConflictException('A commercial rule with this code and scope already exists');
      throw error;
    });
  }
  async createRuleWithInitialVersion(user: AuthUser, dto: CreateCommercialRuleWithVersionDto) {
    if (!user.sub) throw new ForbiddenException();
    const scopeFields = await this.validateScope(dto.rule);
    validateRuleConfig(dto.rule.kind, dto.version.config as any);
    if (dto.version.stackingMode === CommercialStackingMode.STACKABLE && dto.rule.kind !== CommercialRuleKind.PROMOTION) throw new ConflictException({ code: 'STACKING_NOT_SUPPORTED_FOR_RULE_KIND', message: 'STACKABLE is supported only for PROMOTION rules' });
    const effectiveFrom = new Date(dto.version.effectiveFrom);
    const effectiveTo = dto.version.effectiveTo ? new Date(dto.version.effectiveTo) : null;
    if (effectiveTo && effectiveTo <= effectiveFrom) throw new ConflictException('effectiveTo must be after effectiveFrom');
    const proposalReason = dto.version.proposalReason?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      const rule = await tx.commercialRule.create({ data: { code: dto.rule.code, name: dto.rule.name, kind: dto.rule.kind, scopeType: dto.rule.scopeType, ...scopeFields, createdById: user.sub } });
      await ensurePublicIdentifier(tx, PublicEntity.COMMERCIAL_RULE, rule.id, await allocatePublicCode(tx, PublicEntity.COMMERCIAL_RULE, 'RULE-', 4));
      const version = await tx.commercialRuleVersion.create({ data: {
        ruleId: rule.id, versionNumber: 1, effectiveFrom, effectiveTo, priority: dto.version.priority,
        stackingMode: dto.version.stackingMode || CommercialStackingMode.EXCLUSIVE,
        config: dto.version.config as Prisma.InputJsonValue, proposalReason, createdById: user.sub,
      } });
      await this.audit.write(tx, { actor: user, action: 'COMMERCIAL_RULE_CREATED', entityType: 'CommercialRule', entityId: rule.id, afterState: { code: rule.code, kind: rule.kind, scopeType: rule.scopeType, initialVersionId: version.id, ...scopeFields } });
      await this.outbox.enqueue(tx, { eventType: 'COMMERCIAL_RULE_CREATED', aggregateType: 'CommercialRule', aggregateId: rule.id, payload: { code: rule.code, kind: rule.kind, scopeType: rule.scopeType, initialVersionId: version.id } });
      await this.audit.write(tx, { actor: user, action: 'COMMERCIAL_RULE_VERSION_CREATED', entityType: 'CommercialRuleVersion',
        entityId: version.id, reason: proposalReason ?? undefined, afterState: { ruleId: rule.id, versionNumber: 1 } });
      await this.outbox.enqueue(tx, { eventType: 'COMMERCIAL_RULE_VERSION_CREATED', aggregateType: 'CommercialRuleVersion', aggregateId: version.id, payload: { ruleId: rule.id, versionNumber: 1 } });
      return { rule, version };
    }).catch((error) => {
      if (error?.code === 'P2002') throw new ConflictException('A commercial rule with this code and scope already exists');
      throw error;
    });
  }
  async createRuleVersion(user: AuthUser, ruleId: string, dto: CreateCommercialRuleVersionDto) {
    const rule = await this.prisma.commercialRule.findUnique({ where: { id: ruleId } }); if (!rule) throw new NotFoundException('Commercial rule not found');
    validateRuleConfig(rule.kind, dto.config as any);
    if (dto.stackingMode === CommercialStackingMode.STACKABLE && rule.kind !== CommercialRuleKind.PROMOTION) throw new ConflictException({ code: 'STACKING_NOT_SUPPORTED_FOR_RULE_KIND', message: `STACKABLE is supported only for PROMOTION rules` });
    const from = new Date(dto.effectiveFrom); const to = dto.effectiveTo ? new Date(dto.effectiveTo) : null; if (to && to <= from) throw new ConflictException('effectiveTo must be after effectiveFrom');
    const proposalReason = dto.proposalReason?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CommercialRule" WHERE "id" = ${ruleId} FOR UPDATE`;
      const lockedRule = await tx.commercialRule.findUniqueOrThrow({ where: { id: ruleId } });
      if (lockedRule.archivedAt) throw new ConflictException({ code: 'COMMERCIAL_RULE_ARCHIVED', message: 'Archived commercial rules cannot receive new versions' });
      if (dto.stackingMode === CommercialStackingMode.STACKABLE && lockedRule.kind !== CommercialRuleKind.PROMOTION) throw new ConflictException({ code: 'STACKING_NOT_SUPPORTED_FOR_RULE_KIND', message: `STACKABLE is supported only for PROMOTION rules` });
      const latest = await tx.commercialRuleVersion.findFirst({ where: { ruleId }, orderBy: { versionNumber: 'desc' }, select: { versionNumber: true } });
      const created = await tx.commercialRuleVersion.create({ data: {
        ruleId, versionNumber: (latest?.versionNumber || 0) + 1, effectiveFrom: from, effectiveTo: to, priority: dto.priority,
        stackingMode: dto.stackingMode, config: dto.config as Prisma.InputJsonValue, proposalReason, createdById: user.sub,
      } });
      await this.audit.write(tx, { actor: user, action: 'COMMERCIAL_RULE_VERSION_CREATED', entityType: 'CommercialRuleVersion',
        entityId: created.id, reason: proposalReason ?? undefined, afterState: { ruleId, versionNumber: created.versionNumber } });
      await this.outbox.enqueue(tx, { eventType: 'COMMERCIAL_RULE_VERSION_CREATED', aggregateType: 'CommercialRuleVersion', aggregateId: created.id, payload: { ruleId, versionNumber: created.versionNumber } });
      return created;
    }).catch((error) => { if (error?.code === 'P2002') throw new ConflictException('Commercial rule version number was allocated concurrently; retry'); throw error; });
  }
  async activateRuleVersion(user: AuthUser, id: string, reason?: string) {
    requireApprovalReviewer(user, 'PRICING_RULE');
    const version = await this.prisma.commercialRuleVersion.findUnique({ where: { id }, include: { rule: true } }); if (!version) throw new NotFoundException('Commercial rule version not found');
    if (version.status !== CommercialRuleVersionStatus.DRAFT) throw new ConflictException('Only draft rule versions can be activated');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CommercialRule" WHERE "id" = ${version.ruleId} FOR UPDATE`;
      const candidate = await tx.commercialRuleVersion.findUniqueOrThrow({ where: { id }, include: { rule: true } });
      if (candidate.status !== CommercialRuleVersionStatus.DRAFT) throw new ConflictException('Only draft rule versions can be activated');
      if (candidate.createdById === user.sub) throw new ConflictException('COMMERCIAL_RULE_MAKER_CANNOT_APPROVE');
      if (candidate.rule.archivedAt) throw new ConflictException({ code: 'COMMERCIAL_RULE_ARCHIVED', message: 'Archived commercial rules cannot activate new versions' });
      if (candidate.stackingMode === CommercialStackingMode.STACKABLE && candidate.rule.kind !== CommercialRuleKind.PROMOTION) throw new ConflictException({ code: 'STACKING_NOT_SUPPORTED_FOR_RULE_KIND', message: `STACKABLE is supported only for PROMOTION rules` });
      const overlapping = await tx.commercialRuleVersion.findMany({ where: { ruleId: candidate.ruleId, status: CommercialRuleVersionStatus.ACTIVE, effectiveFrom: { lt: candidate.effectiveTo || new Date('9999-12-31') }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: candidate.effectiveFrom } }] } });
      if (overlapping.length > 1 || overlapping.some((old) => old.effectiveFrom >= candidate.effectiveFrom || old.effectiveTo !== null)) throw new ConflictException({ code: 'COMMERCIAL_RULE_VERSION_OVERLAP_REQUIRES_SPLIT', message: 'The candidate overlaps an existing bounded or same-start rule version; split the effective history explicitly' });
      for (const old of overlapping) await tx.commercialRuleVersion.update({ where: { id: old.id }, data: { effectiveTo: candidate.effectiveFrom } });
      const activated = await tx.commercialRuleVersion.updateMany({ where: { id, status: CommercialRuleVersionStatus.DRAFT }, data: { status: CommercialRuleVersionStatus.ACTIVE, activatedById: user.sub } });
      if (activated.count !== 1) throw new ConflictException('Rule version was activated concurrently; reload and retry');
      const active = await tx.commercialRuleVersion.findUniqueOrThrow({ where: { id } });
      await this.audit.write(tx, { actor: user, action: 'COMMERCIAL_RULE_VERSION_ACTIVATED', entityType: 'CommercialRuleVersion',
        entityId: id, reason, afterState: { ruleId: candidate.ruleId, previousVersionId: overlapping[0]?.id,
          previousEffectiveTo: overlapping[0]?.effectiveTo, newVersionId: id, cutoverAt: new Date().toISOString() } });
      await this.outbox.enqueue(tx, { eventType: 'COMMERCIAL_RULE_VERSION_ACTIVATED', aggregateType: 'CommercialRuleVersion', aggregateId: id, payload: { ruleId: candidate.ruleId, versionNumber: active.versionNumber } });
      return active;
    });
  }
  async rejectRuleVersion(user: AuthUser, id: string, reason: string) {
    requireApprovalReviewer(user, 'PRICING_RULE');
    if (!reason.trim()) throw new ConflictException('A rejection reason is required.');
    return this.prisma.$transaction(async tx => {
      const version = await tx.commercialRuleVersion.findUnique({ where: { id } });
      if (!version) throw new NotFoundException('Commercial rule version not found');
      if (version.createdById === user.sub) throw new ConflictException('A different staff member must review the pricing rule.');
      const changed = await tx.commercialRuleVersion.updateMany({ where: { id, status: CommercialRuleVersionStatus.DRAFT },
        data: { status: CommercialRuleVersionStatus.RETIRED } });
      if (!changed.count) throw new ConflictException('This pricing rule version has already been reviewed.');
      await this.audit.write(tx, { actor: user, action: 'COMMERCIAL_RULE_VERSION_REJECTED', entityType: 'CommercialRuleVersion', entityId: id,
        reason, beforeState: { status: 'DRAFT' }, afterState: { status: 'RETIRED', ruleId: version.ruleId } });
      return { rejected: true };
    });
  }
  async archiveRule(user: AuthUser, id: string) { return this.prisma.$transaction(async (tx) => { const rule = await tx.commercialRule.findUnique({ where: { id } }); if (!rule) throw new NotFoundException('Commercial rule not found'); const result = await tx.commercialRule.update({ where: { id }, data: { archivedAt: new Date() } }); await this.audit.write(tx, { actor: user, action: 'COMMERCIAL_RULE_ARCHIVED', entityType: 'CommercialRule', entityId: id }); await this.outbox.enqueue(tx, { eventType: 'COMMERCIAL_RULE_ARCHIVED', aggregateType: 'CommercialRule', aggregateId: id, payload: { code: rule.code } }); return result; }); }
  async listGroups() { return this.prisma.agentGroup.findMany({ include: { members: { include: { agentTenant: { select: { id: true, name: true, kind: true } } } } }, orderBy: { name: 'asc' } }); }
  async createGroup(user: AuthUser, dto: CreateAgentGroupDto) { return this.prisma.$transaction(async (tx) => { const group = await tx.agentGroup.create({ data: dto }); await this.audit.write(tx, { actor: user, action: 'AGENT_GROUP_CREATED', entityType: 'AgentGroup', entityId: group.id }); await this.outbox.enqueue(tx, { eventType: 'AGENT_GROUP_CREATED', aggregateType: 'AgentGroup', aggregateId: group.id, payload: { code: group.code } }); return group; }).catch((error) => { if (error?.code === 'P2002') throw new ConflictException('An agent group with this code already exists'); throw error; }); }
  async addMember(user: AuthUser, groupId: string, dto: AgentGroupMemberDto) { return this.prisma.$transaction(async (tx) => { const group = await tx.agentGroup.findFirst({ where: { id: groupId, active: true }, select: { id: true } }); if (!group) throw new NotFoundException('Active agent group not found'); const tenant = await tx.tenant.findUnique({ where: { id: dto.agentTenantId }, select: { kind: true } }); if (tenant?.kind !== TenantKind.TRAVEL_AGENT) throw new ConflictException('Only travel-agent tenants can be group members'); const member = await tx.agentGroupMember.create({ data: { agentGroupId: groupId, agentTenantId: dto.agentTenantId } }); await this.audit.write(tx, { actor: user, action: 'AGENT_GROUP_MEMBER_ADDED', entityType: 'AgentGroupMember', entityId: member.id }); await this.outbox.enqueue(tx, { eventType: 'AGENT_GROUP_MEMBER_ADDED', aggregateType: 'AgentGroupMember', aggregateId: member.id, payload: { groupId, agentTenantId: dto.agentTenantId } }); return member; }); }
  async removeMember(user: AuthUser, groupId: string, agentTenantId: string) {
    return this.prisma.$transaction(async (tx) => {
      const member = await tx.agentGroupMember.findUnique({ where: { agentGroupId_agentTenantId: { agentGroupId: groupId, agentTenantId } } });
      if (!member) throw new NotFoundException('Agent group member not found');
      await tx.agentGroupMember.delete({ where: { id: member.id } });
      await this.audit.write(tx, { actor: user, action: 'AGENT_GROUP_MEMBER_REMOVED', entityType: 'AgentGroupMember', entityId: member.id });
      await this.outbox.enqueue(tx, { eventType: 'AGENT_GROUP_MEMBER_REMOVED', aggregateType: 'AgentGroupMember', aggregateId: member.id, payload: { groupId, agentTenantId } });
      return { deleted: true };
    });
  }
}
