import { compareProductMatch, matchLocation, minimumMatchConfidence, productMatchConfidence } from './product-similarity';
import { Cron } from '@nestjs/schedule';
import { requireApprovalReviewer, selectionRuleReviewType } from '../common/work-queue-approval-roles';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import {
  ExperienceDisplayMode,
  ExperienceSelectionRuleSet,
  OfferSelectionPolicy,
  Prisma,
  ProductMatchSuggestionStatus,
  ProductStatus,
  TenantKind,
  UserRole,
} from "@prisma/client";
import { AuthUser } from "../common/auth.types";
import { AuditService } from "../audit/audit.service";
import { PrismaService } from "../prisma/prisma.service";
import { PublicEntity, allocatePublicCode, ensurePublicIdentifier, publicIdentifier, publicIdentifierMap } from "../common/public-identifiers";
import { calculatedAvailable } from "../inventory/inventory.types";
import { channelPublishedCapacity } from "../distribution/distribution-math";
import { CommercialService } from "../commercial/commercial.service";
import { checkPlatformMargin, readPlatformMarginPolicy } from "../commercial/commercial-margin";
import { ChannelEligibilityService } from "../distribution/channel-eligibility.service";
import { minimumComparableVendorCost, quotedVendorCost, scoreSelectionOffer, selectionQualitySignals, shouldApplySupplierAllocation } from "./selection-scoring";
import { tiedVendors, usesDailyBookingTieBreak, vendorBookingsToday } from './selection-booking-ties';
import { referenceVendorMetrics } from './reference-selection-metrics';
import { defaultCommissionRankWeightPercent } from './commission-rank-weight';
import { matchingBookingOutcomes } from './matching-booking-outcomes';
import {
  CreateExperienceMasterDto,
  CreateExperienceMasterPairDto,
  DecideExperienceSuggestionDto,
  ExperiencePreviewQueryDto,
  ExperienceProductPairDto,
  ExperienceProductSearchDto,
  LinkExperienceProductDto,
  MapMasterOptionDto,
  PinExperienceProductDto,
  UpdateExperienceMasterDto,
  UpdateExperienceSelectionRulesDto,
} from "./experience-matching.dto";

const productInclude = {
  currentRevision: true,
  tenant: {
    select: {
      id: true,
      name: true,
      vendorProfile: {
        select: { displayName: true, legalBusinessName: true, verificationStatus: true },
      },
    },
  },
} as const;

const matchProductInclude = {
  ...productInclude,
  currentRevision: { select: {
    productName: true, type: true, subType: true, cityName: true, stateName: true, countryName: true,
    category: true, durationValue: true, durationUnit: true, lat: true, lon: true,
  } },
  experienceMaster: { select: { canonicalName: true } },
} as const;

type MatchProductState = { id: string; currentRevisionId: string | null; experienceMasterId: string | null };
type MatchProduct = Prisma.ProductGetPayload<{ include: typeof matchProductInclude }>;
type PairProduct = Pick<MatchProduct, 'id' | 'productCode' | 'currentRevisionId' | 'currentRevision'>;

function matchAuditNames(source: PairProduct, candidate: PairProduct) {
  return {
    sourceProductName: source.currentRevision?.productName || source.productCode,
    candidateProductName: candidate.currentRevision?.productName || candidate.productCode,
  };
}

const matchableProduct = {
  deletedAt: null, isTestData: false, status: { not: ProductStatus.ARCHIVED },
  tenant: { kind: TenantKind.VENDOR }, currentRevisionId: { not: null },
} satisfies Prisma.ProductWhereInput;

function matchVersion(source: MatchProductState, candidate: MatchProductState) {
  const state = [source, candidate].map(row => [row.id, row.currentRevisionId, row.experienceMasterId]);
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

function suggestedMasterLink(source: Pick<MatchProductState, 'id' | 'experienceMasterId'>, candidate: typeof source) {
  if (!source.experienceMasterId && candidate.experienceMasterId) {
    return { productId: source.id, experienceMasterId: candidate.experienceMasterId };
  }
  if (!candidate.experienceMasterId && source.experienceMasterId) {
    return { productId: candidate.id, experienceMasterId: source.experienceMasterId };
  }
  return null;
}

function masterMatchKey(link: { productId: string; experienceMasterId: string }) {
  return link.productId + ':' + link.experienceMasterId;
}

async function rejectedMasterLinks(db: Pick<Prisma.TransactionClient, 'productMasterMatchRejection'>, masterIds: string[]) {
  const rows = masterIds.length ? await db.productMasterMatchRejection.findMany({
    where: { experienceMasterId: { in: masterIds } }, select: { productId: true, experienceMasterId: true },
  }) : [];
  return new Set(rows.map(masterMatchKey));
}

const defaultSelectionConfiguration = {
  objective: 'MARGIN', priceWeight: 40, ratingWeight: 20, reliabilityWeight: 20, inventoryWeight: 10, contractWeight: 10,
  factorBasis: 'OPERATIONAL_QUALITY',
  autoFailover: true, absorbPriceGap: 'LOWER_OF_50_OR_5_PERCENT', lockMinutes: 15, allocation: 'WINNER_TAKES_ALL',
  commissionRankWeightPercent: null,
};

function selectionConfiguration(source: typeof defaultSelectionConfiguration | ExperienceSelectionRuleSet) {
  return {
    objective: source.objective, priceWeight: source.priceWeight, ratingWeight: source.ratingWeight,
    reliabilityWeight: source.reliabilityWeight, inventoryWeight: source.inventoryWeight, contractWeight: source.contractWeight,
    factorBasis: source.factorBasis ?? 'OPERATIONAL_QUALITY',
    autoFailover: source.autoFailover, absorbPriceGap: source.absorbPriceGap, lockMinutes: source.lockMinutes, allocation: source.allocation,
    commissionRankWeightPercent: source.commissionRankWeightPercent ?? null,
  };
}

function normalize(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
@Injectable()
export class ExperienceMatchingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly commercial: CommercialService = null as any,
    @Optional() private readonly channelEligibility?: ChannelEligibilityService,
  ) {}

  private async ensureMasterOptionsForProduct(tx: any, masterId: string, productId: string) {
    const variants = await tx.productVariant.findMany({
      where: { productId, status: "ACTIVE", archivedAt: null },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    for (const variant of variants) {
      const optionKey = normalize(variant.name).replace(/\s+/g, "-") || variant.id;
      const option = await tx.experienceMasterOption.upsert({
        where: { experienceMasterId_optionKey: { experienceMasterId: masterId, optionKey } },
        create: { experienceMasterId: masterId, optionKey, name: variant.name.trim() || "Option" },
        update: { active: true },
        select: { id: true },
      });
      await tx.experienceMasterOptionPlacement.upsert({
        where: { productVariantId: variant.id },
        create: { masterOptionId: option.id, productVariantId: variant.id },
        update: {},
      });
    }
    const options = await tx.experienceMasterOption.findMany({
      where: { experienceMasterId: masterId },
      select: { id: true, optionKey: true },
      orderBy: [{ optionKey: "asc" }, { id: "asc" }],
    });
    const masterCode = await publicIdentifier(tx, PublicEntity.MASTER_PRODUCT, masterId);
    const masterNumber = masterCode?.match(/^MP-(\d+)$/)?.[1];
    if (!masterNumber) return;
    const prefix = `MO-${masterNumber}-`;
    const identifiers = await tx.publicIdentifier.findMany({
      where: { entityType: PublicEntity.MASTER_OPTION, publicCode: { startsWith: prefix } },
      select: { publicCode: true },
    });
    let next = Math.max(0, ...identifiers.map((row: any) => Number(String(row.publicCode).slice(prefix.length)) || 0)) + 1;
    for (const option of options) {
      if (await publicIdentifier(tx, PublicEntity.MASTER_OPTION, option.id)) continue;
      await ensurePublicIdentifier(tx, PublicEntity.MASTER_OPTION, option.id, `${prefix}${String(next++).padStart(2, "0")}`);
    }
  }

  private async resolveMasterId(idOrCode: string) {
    const identifier = await this.prisma.publicIdentifier?.findUnique?.({
      where: { publicCode: idOrCode },
      select: { entityType: true, entityId: true },
    });
    return identifier?.entityType === PublicEntity.MASTER_PRODUCT ? identifier.entityId : idOrCode;
  }

  private async resolveMasterOption(idOrCode: string) {
    const identifier = await this.prisma.publicIdentifier?.findUnique?.({ where: { publicCode: idOrCode }, select: { entityType: true, entityId: true } });
    const optionId = identifier?.entityType === PublicEntity.MASTER_OPTION ? identifier.entityId : idOrCode;
    return this.prisma.experienceMasterOption.findUnique({ where: { id: optionId }, select: { id: true, experienceMasterId: true } });
  }

  private async selectionRulesView(scope: string, row: ExperienceSelectionRuleSet | null) {
    const live = row?.status === 'LIVE' ? row : scope !== 'GLOBAL'
      ? await this.prisma.experienceSelectionRuleSet.findUnique({ where: { scope: 'GLOBAL', status: 'LIVE' } })
      : null;
    const configuration = selectionConfiguration(live ?? defaultSelectionConfiguration);
    const marginPolicy = await readPlatformMarginPolicy(this.prisma);
    return {
      ...row,
      ...configuration,
      scope,
      liveScope: live?.scope ?? null,
      liveStatus: live?.status ?? 'UNCONFIGURED',
      status: row?.pendingConfiguration ? 'PENDING_APPROVAL' : live?.scope === scope ? 'LIVE' : live ? 'INHERITED' : 'UNCONFIGURED',
      pendingReviewId: row?.pendingConfiguration ? row.pendingReviewId ?? row.id : null,
      commissionRankWeightEffectivePercent: configuration.commissionRankWeightPercent ?? defaultCommissionRankWeightPercent(),
      marginFloorPercent: marginPolicy.minimumPercent,
      publicCode: row ? await publicIdentifier(this.prisma, PublicEntity.SELECTION_RULE_SET, row.id) : null,
      weights: {
        price: configuration.priceWeight,
        rating: configuration.ratingWeight,
        reliability: configuration.reliabilityWeight,
        inventory: configuration.inventoryWeight,
        contract: configuration.contractWeight,
      },
    };
  }

  async selectionRules(scope = "GLOBAL") {
    const normalizedScope = String(scope || "GLOBAL")
      .trim()
      .toUpperCase();
    if (
      !["GLOBAL", "VOYA_WEB", "VOYA_AGENT", "VOYA_API"].includes(
        normalizedScope,
      )
    )
      throw new ConflictException("Unsupported selection rule scope");
    const row = await this.prisma.experienceSelectionRuleSet.findUnique({
      where: { scope: normalizedScope },
    });
    return this.selectionRulesView(normalizedScope, row);
  }

  async updateSelectionRules(
    actor: AuthUser,
    dto: UpdateExperienceSelectionRulesDto,
  ) {
    if (actor.role === UserRole.ADMIN && !dto.submitForApproval) {
      throw new ConflictException(
        "Normal admins must submit selection-rule changes for approval",
      );
    }
    const scope = String(dto.scope || "GLOBAL").trim().toUpperCase();
    if (!["GLOBAL", "VOYA_WEB", "VOYA_AGENT", "VOYA_API"].includes(scope))
      throw new ConflictException("Unsupported selection rule scope");
    if (dto.commissionRankWeightPercent != null && (scope !== 'GLOBAL' || !dto.submitForApproval))
      throw new ConflictException('The commission ranking weight requires a Global proposal and independent approval');
    if (dto.factorBasis != null && !dto.submitForApproval)
      throw new ConflictException('Changing selection factor sources requires independent approval');
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.experienceSelectionRuleSet.upsert({
        where: { scope },
        update: {},
        create: { scope, createdById: actor.sub, status: 'DRAFT' },
      });
      await tx.$queryRaw`SELECT "id" FROM "ExperienceSelectionRuleSet" WHERE "scope" = ${scope} FOR UPDATE`;
      const current = await tx.experienceSelectionRuleSet.findUnique({ where: { scope } });
      if (!current) throw new NotFoundException("Selection rule set not found");
      if (current.pendingConfiguration) {
        throw new ConflictException("A selection-rule change is already awaiting approval");
      }
      const inherited = scope !== 'GLOBAL' && current.status !== 'LIVE'
        ? await tx.experienceSelectionRuleSet.findUnique({ where: { scope: 'GLOBAL', status: 'LIVE' } })
        : null;
      const baseline = inherited ?? current;
      const next = {
        objective: dto.objective ?? baseline.objective,
        priceWeight: dto.priceWeight ?? baseline.priceWeight,
        ratingWeight: dto.ratingWeight ?? baseline.ratingWeight,
        reliabilityWeight: dto.reliabilityWeight ?? baseline.reliabilityWeight,
        inventoryWeight: dto.inventoryWeight ?? baseline.inventoryWeight,
        contractWeight: dto.contractWeight ?? baseline.contractWeight,
        factorBasis: dto.factorBasis ?? baseline.factorBasis ?? 'OPERATIONAL_QUALITY',
        autoFailover: dto.autoFailover ?? baseline.autoFailover,
        absorbPriceGap: dto.absorbPriceGap ?? baseline.absorbPriceGap,
        lockMinutes: dto.lockMinutes ?? baseline.lockMinutes,
        allocation: dto.allocation ?? baseline.allocation,
        ...(scope === 'GLOBAL' && { commissionRankWeightPercent: dto.commissionRankWeightPercent ?? current.commissionRankWeightPercent ?? null }),
      };
      const weightTotal = next.priceWeight + next.ratingWeight + next.reliabilityWeight + next.inventoryWeight + next.contractWeight;
      if (weightTotal !== 100)
        throw new ConflictException(`Selection rule weights must total 100%; received ${weightTotal}%`);
      const updated = dto.submitForApproval
        ? await tx.experienceSelectionRuleSet.update({
            where: { id: current.id },
            data: { pendingConfiguration: next as Prisma.InputJsonValue, pendingReviewId: randomUUID(), pendingUpdatedById: actor.sub, pendingUpdatedAt: new Date() },
          })
        : await tx.experienceSelectionRuleSet.update({
            where: { id: current.id },
            data: { ...next, status: 'LIVE', updatedById: actor.sub },
          });
      if (!(await publicIdentifier(tx, PublicEntity.SELECTION_RULE_SET, updated.id))) {
        await ensurePublicIdentifier(tx, PublicEntity.SELECTION_RULE_SET, updated.id, await allocatePublicCode(tx, PublicEntity.SELECTION_RULE_SET, "SRS-", 2));
      }
      await this.audit.write(tx, {
        actor,
        action: dto.submitForApproval ? "EXPERIENCE_SELECTION_RULES_SUBMITTED" : "EXPERIENCE_SELECTION_RULES_UPDATED",
        entityType: "ExperienceSelectionRuleSet",
        entityId: updated.id,
        beforeState: dto.submitForApproval ? { activeConfiguration: selectionConfiguration(baseline) } : undefined,
        afterState: dto.submitForApproval
          ? { pendingConfiguration: next, submittedById: actor.sub, weightsTotal: weightTotal, reviewId: updated.pendingReviewId }
          : { ...next, weightsTotal: weightTotal },
      });
      return updated;
    });
    return this.selectionRulesView(scope, result);
  }

  async approveSelectionRules(actor: AuthUser, scope = "GLOBAL") {
    return this.decideSelectionRules(actor, scope, 'approve');
  }

  async decideSelectionRuleReview(actor: AuthUser, id: string, decision: 'approve' | 'reject', reason?: string) {
    requireApprovalReviewer(actor, selectionRuleReviewType);
    const rule = await this.prisma.experienceSelectionRuleSet.findFirst({
      where: {
        OR: [{ pendingReviewId: id }, { id, pendingReviewId: null }],
        pendingConfiguration: { not: Prisma.AnyNull },
      },
      select: { scope: true },
    });
    if (!rule) throw new NotFoundException('Pending selection-rule proposal not found.');
    return this.decideSelectionRules(actor, rule.scope, decision, reason, id);
  }

  private async decideSelectionRules(actor: AuthUser, scope: string, decision: 'approve' | 'reject', reason?: string, expectedReviewId?: string) {
    if (actor.role !== UserRole.SUPER_ADMIN && actor.role !== UserRole.ADMIN)
      throw new ConflictException("Only an Admin can approve selection rules");
    requireApprovalReviewer(actor, selectionRuleReviewType);
    if (decision === 'reject' && !reason?.trim()) throw new BadRequestException('Enter a reason before rejecting.');
    const normalizedScope = String(scope || "GLOBAL").trim().toUpperCase();
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "ExperienceSelectionRuleSet" WHERE "scope" = ${normalizedScope} FOR UPDATE`;
      const current = await tx.experienceSelectionRuleSet.findUnique({ where: { scope: normalizedScope } });
      if (!current) throw new NotFoundException("Selection rule set not found");
      if (!current.pendingConfiguration)
        throw new ConflictException("No selection-rule proposal is awaiting approval");
      const reviewId = current.pendingReviewId ?? current.id;
      if (expectedReviewId && expectedReviewId !== reviewId)
        throw new ConflictException('The proposal changed. Open its current Work queue review.');
      if (current.pendingUpdatedById === actor.sub)
        throw new ConflictException("A different Admin must review this selection-rule change");
      const configuration = current.pendingConfiguration as Prisma.ExperienceSelectionRuleSetUpdateInput;
      const inherited = normalizedScope !== 'GLOBAL' && current.status !== 'LIVE'
        ? await tx.experienceSelectionRuleSet.findUnique({ where: { scope: 'GLOBAL', status: 'LIVE' } })
        : null;
      const activeRule = inherited ?? (current.status === 'LIVE' ? current : null);
      const liveConfiguration = activeRule ? selectionConfiguration(activeRule) : null;
      const approved = decision === 'approve';
      const updated = await tx.experienceSelectionRuleSet.update({
        where: { id: current.id },
        data: {
          ...(approved ? { ...configuration, status: 'LIVE', updatedById: actor.sub } : {}),
          pendingConfiguration: Prisma.DbNull,
          pendingReviewId: null,
          pendingUpdatedById: null,
          pendingUpdatedAt: null,
        },
      });
      const key = { type: selectionRuleReviewType, referenceId: reviewId };
      const result = { decision: approved ? 'APPROVED' : 'REJECTED', decidedById: actor.sub, decidedAt: new Date() };
      await tx.adminWorkItem.upsert({ where: { type_referenceId: key }, create: { ...key, ...result }, update: result });
      await this.audit.write(tx, {
        actor,
        action: approved ? "EXPERIENCE_SELECTION_RULES_APPROVED" : "EXPERIENCE_SELECTION_RULES_REJECTED",
        entityType: "ExperienceSelectionRuleSet",
        entityId: updated.id,
        reason: reason?.trim(),
        beforeState: { scope: updated.scope, liveConfiguration, pendingConfiguration: current.pendingConfiguration },
        afterState: { scope: updated.scope, status: updated.status, liveConfiguration: approved ? current.pendingConfiguration : liveConfiguration, reviewId },
      });
      return updated;
    });
    return this.selectionRulesView(normalizedScope, updated);
  }

  async preview(id: string, query: ExperiencePreviewQueryDto, options: { includeVendorCost?: boolean } = {}) {
    const now = new Date();
    const requestedIdentifier = await this.prisma.publicIdentifier?.findUnique?.({ where: { publicCode: id }, select: { entityType: true, entityId: true } });
    const requestedOption = requestedIdentifier?.entityType === PublicEntity.MASTER_OPTION
      ? await this.prisma.experienceMasterOption.findUnique({ where: { id: requestedIdentifier.entityId }, select: { id: true, experienceMasterId: true } })
      : null;
    const masterId = requestedOption?.experienceMasterId || await this.resolveMasterId(id);
    const serviceDate = query.serviceDate
      ? new Date(`${query.serviceDate}T00:00:00.000Z`)
      : new Date();
    const channelCode =
      (
        { WEB: "VOYA_WEB", AGENT: "VOYA_AGENT", API: "VOYA_API" } as Record<
          string,
          string
        >
      )[query.channel || "WEB"] || "VOYA_WEB";
    if (query.agentTenantId) {
      const agent = await this.prisma.tenant.findUnique({ where: { id: query.agentTenantId }, include: { agentProfile: true } });
      if (agent?.kind !== TenantKind.TRAVEL_AGENT || agent.agentProfile?.verificationStatus !== "APPROVED")
        throw new ConflictException("Preview agent must be an approved travel agent");
    }
    const marginPolicy = await readPlatformMarginPolicy(this.prisma);
    const minimumMarginPercent = marginPolicy.minimumPercent;
    const master: any = await this.prisma.experienceMaster.findUnique({
      where: { id: masterId },
      include: {
        placements: true,
        buyBox: { select: { status: true, selectionPolicy: true, displayMode: true } },
        products: {
          where: { deletedAt: null, status: { not: ProductStatus.ARCHIVED } },
          include: {
            currentRevision: true,
            tenant: {
              select: {
                id: true,
                name: true,
                vendorProfile: {
                  select: { displayName: true, legalBusinessName: true, verificationStatus: true },
                },
              },
            },
            variants: {
              where: { status: "ACTIVE", archivedAt: null },
              include: {
                masterOptionPlacement: { include: { masterOption: true } },
                ratePlans: {
                  where: {
                    status: "ACTIVE",
                    validFrom: { lte: serviceDate },
                    validTo: { gt: serviceDate },
                  },
                  include: {
                    channelMappings: {
                      where: { status: "ACTIVE", enabled: true },
                      include: { channel: true, inventoryRule: true },
                    },
                    commercialVersions: {
                      where: {
                        status: "ACTIVE",
                        effectiveFrom: { lte: serviceDate },
                        OR: [
                          { effectiveTo: null },
                          { effectiveTo: { gt: serviceDate } },
                        ],
                      },
                      orderBy: { versionNumber: "desc" },
                      take: 1,
                      include: { travellerPrices: true },
                    },
                    scheduleMappings: {
                      where: { active: true },
                      include: {
                        scheduleTemplate: {
                          include: {
                            sessions: {
                              where: { serviceDate, status: "OPEN", archivedAt: null },
                              include: { inventoryState: true, slotTemplate: { select: { slotCode: true } } },
                            },
                          },
                        },
                      },
                    },
                  },
                  orderBy: { updatedAt: "desc" },
                },
              },
              orderBy: { updatedAt: "desc" },
            },
          },
          orderBy: { updatedAt: "desc" },
        },
      },
    });
    if (!master) throw new NotFoundException("Experience master not found");
    const rules: any = await this.prisma.experienceSelectionRuleSet.findFirst({
      where: { scope: { in: [channelCode, "GLOBAL"] }, status: "LIVE" },
      orderBy: { scope: "desc" },
    });
    const [productPublicCodes, ratePlanPublicCodes, masterPublicCode] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.PRODUCT, master.products.map((product: any) => product.id)),
      publicIdentifierMap(this.prisma, PublicEntity.RATE_PLAN, master.products.flatMap((product: any) => product.variants.flatMap((variant: any) => variant.ratePlans.map((plan: any) => plan.id)))),
      publicIdentifier(this.prisma, PublicEntity.MASTER_PRODUCT, master.id),
    ]);
    const placementPriority = (productId: string) => Number(master.placements?.find((placement: any) => placement.productId === productId)?.priority ?? 0);
    const maxPlacementPriority = Math.max(0, ...master.products.map((product: any) => placementPriority(product.id)));
    const rawOffers = await Promise.all(master.products.flatMap((product: any) =>
      product.variants.flatMap((variant: any) =>
        variant.ratePlans.map(async (plan: any) => {
          const masterOption = variant.masterOptionPlacement?.masterOption;
          if (requestedOption && masterOption?.id !== requestedOption.id) return null;
          const commercial = plan.commercialVersions?.[0];
          const adultPrice =
            commercial?.travellerPrices?.find(
              (price: any) => price.travellerType === "ADULT",
            ) || commercial?.travellerPrices?.[0];
          const selectedChannelMapping = plan.channelMappings?.find(
            (mapping: any) => mapping.channel?.code === channelCode && mapping.channel?.active,
          );
          const channelAvailable = Boolean(selectedChannelMapping);
          const sessions = (plan.scheduleMappings ?? []).flatMap((mapping: any) => {
            const schedule = mapping.scheduleTemplate;
            if (!schedule || schedule.status !== "ACTIVE" || schedule.effectiveFrom > serviceDate || (schedule.effectiveTo && schedule.effectiveTo <= serviceDate)) return [];
            return (schedule.sessions ?? []).map((session: any) => ({
              sessionId: session.id,
              serviceDate: session.serviceDate,
              startsAt: session.startsAt,
              scheduleTemplateId: schedule.id,
              slotCode: session.slotTemplate?.slotCode ?? session.sessionKey,
              availableCapacity: session.inventoryState
                ? calculatedAvailable(Number(session.inventoryState.totalCapacity ?? 0), Number(session.inventoryState.blockedCapacity ?? 0), Number(session.inventoryState.heldCapacity ?? 0), Number(session.inventoryState.confirmedCapacity ?? 0), session.status)
                : 0,
              inventoryReady: !schedule.capacityUnitReviewRequired,
            }));
          });
          const channelRule = selectedChannelMapping?.inventoryRule;
          const availableSession = sessions.map((session: any) => ({
            ...session,
            publishedCapacity: channelPublishedCapacity(session.availableCapacity, Number(channelRule?.capacityBuffer ?? 0), channelRule?.maxPublishedCapacity == null ? null : Number(channelRule.maxPublishedCapacity)),
          })).filter((session: any) => session.inventoryReady && session.publishedCapacity > 0).sort((a: any, b: any) => b.publishedCapacity - a.publishedCapacity)[0] ?? null;
          const productPublished = product.status === ProductStatus.LIVE && product.currentRevision?.status === "PUBLISHED";
          const vendorVerified = product.tenant.vendorProfile?.verificationStatus === "VERIFIED";
          const sourcePrice = Number(adultPrice?.amount ?? plan.basePrice ?? 0);
          const quote = this.commercial && availableSession && channelAvailable && productPublished && vendorVerified
            ? await this.commercial.evaluateInternal({
                ratePlanId: plan.id,
                serviceDate,
                activityStartsAt: availableSession.startsAt,
                scheduleTemplateId: availableSession.scheduleTemplateId,
                slotCode: availableSession.slotCode,
                units: 1,
                travellers: [{ travellerType: "ADULT", quantity: 1 }],
                agentTenantId: query.agentTenantId,
                channel: channelCode,
                agentFacingRequired: Boolean(query.agentTenantId),
              })
            : null;
          const quoteReady = Boolean(quote?.ready);
          const price = quoteReady ? Number(quote?.finalAmount) : sourcePrice;
          const marginInput = quote ? {
            finalAmount: quote.finalAmount,
            voyaRevenue: quote.voya?.revenue,
            agentCommission: quote.agent?.commission,
            voyaPromotionFunding: quote.promotionFundingBreakdown?.VOYA,
            channelCode,
          } : null;
          const margin = marginInput ? checkPlatformMargin(marginInput, marginPolicy) : null;
          const netMarginAmount = margin?.netAmount ?? null;
          const netMarginPercent = margin?.netPercent ?? null;
          const marginFloorStatus = !quoteReady || (channelCode === "VOYA_AGENT" && !query.agentTenantId)
            ? "UNVERIFIED" : margin?.status ?? "UNVERIFIED";
          const channelGate = this.channelEligibility && availableSession && channelAvailable
            ? await this.channelEligibility.evaluate({
                channelCode,
                productId: product.id,
                variantId: variant.id,
                ratePlanId: plan.id,
                serviceDate: availableSession.serviceDate,
                currency: quote?.currency || commercial?.currency || plan.currency,
                units: 1,
              })
            : null;
          return {
            productId: product.id,
            productVariantId: variant.id,
            productCode: product.productCode,
            publicCode: productPublicCodes.get(product.id) || null,
            vendor:
              product.tenant.vendorProfile?.displayName ||
              product.tenant.vendorProfile?.legalBusinessName ||
              product.tenant.name,
            vendorId: product.tenant.id,
            offerName: plan.name,
            ratePlanCode: plan.ratePlanCode,
            ratePlanPublicCode: ratePlanPublicCodes.get(plan.id) || null,
            price,
            currency: quote?.currency || commercial?.currency || plan.currency,
            vendorCost: quoteReady ? quotedVendorCost(quote?.supplier?.vendorPayable) : undefined,
            rating: null,
            ratingAvailable: false,
            reliability: null,
            reliabilityAvailable: false,
            connectionType: product.currentRevision.voucherCodeSource ?? null,
            bookingMode: commercial?.bookingMode || null,
            channelAvailable,
            channelEligible: channelGate?.eligible ?? channelAvailable,
            channelEligibilityReasonCodes: channelGate?.reasonCodes ?? [],
            marginPercent: netMarginPercent ?? 0,
            netMarginAmount,
            marginFloorStatus,
            commercialReady: quoteReady,
            contractPriority: placementPriority(product.id),
            availableCapacity: availableSession?.publishedCapacity ?? 0,
            sessionId: availableSession?.sessionId ?? null,
            productPublished,
            vendorVerified,
            variantName: variant.name,
            masterOptionId: masterOption?.id ?? null,
            masterOptionCode: masterOption ? await publicIdentifier(this.prisma, PublicEntity.MASTER_OPTION, masterOption.id) : null,
            masterOptionName: masterOption?.name ?? null,
            status: product.status,
          };
        }),
      ),
    ));
    const candidateOffers = rawOffers.filter(Boolean);
    const usesReferenceFactors = rules?.factorBasis === 'ACCEPTANCE_AND_LIVE_SLOT';
    const referenceMetrics = usesReferenceFactors
      ? await referenceVendorMetrics(this.prisma, [...new Set<string>(candidateOffers.map(offer => offer.vendorId))], now)
      : null;
    const qualityRows = !usesReferenceFactors && this.prisma.supplierQualitySnapshot?.findFirst
      ? await Promise.all([...new Set(candidateOffers.map((offer: any) => offer.vendorId))].map((vendorTenantId) =>
          this.prisma.supplierQualitySnapshot.findFirst({
            where: { vendorTenantId },
            orderBy: { generatedAt: "desc" },
            include: { metricSnapshots: true },
          }),
        ))
      : [];
    const qualityByVendor = new Map<string, any>();
    for (const snapshot of qualityRows) if (snapshot) qualityByVendor.set(snapshot.vendorTenantId, snapshot);
    for (const offer of candidateOffers) {
      const reference = referenceMetrics?.get(offer.vendorId);
      const quality = referenceMetrics ? { rating: reference?.rating ?? null, reliability: reference?.acceptance ?? null }
        : selectionQualitySignals(qualityByVendor.get(offer.vendorId)?.metricSnapshots ?? []);
      offer.rating = quality.rating;
      offer.ratingAvailable = quality.rating !== null;
      offer.reliability = quality.reliability;
      offer.reliabilityAvailable = quality.reliability !== null;
      if (reference) offer.acceptanceDecisions = reference.decisions;
    }
    const candidateOffer = (offer: any) => offer.channelAvailable && offer.channelEligible && offer.price > 0 && offer.productPublished && offer.vendorVerified && offer.availableCapacity > 0 && offer.commercialReady;
    const eligibleOffer = (offer: any) => candidateOffer(offer) && offer.marginFloorStatus === "PASS";
    const provisionalOffer = (offer: any) => candidateOffer(offer) && offer.marginFloorStatus === "UNVERIFIED";
    const provisional = !this.commercial || (channelCode === "VOYA_AGENT" && !query.agentTenantId);
    const vendorCostObjective = rules?.objective === 'LOWEST_VENDOR_COST';
    const eligibleForCost = candidateOffers.filter(eligibleOffer);
    const costCandidates = eligibleForCost.length || !provisional ? eligibleForCost : candidateOffers.filter(provisionalOffer);
    const minimumVendorCost = vendorCostObjective ? minimumComparableVendorCost(costCandidates) : undefined;
    const comparableVendorCost = !vendorCostObjective || minimumVendorCost !== undefined;
    const prices = candidateOffers
      .filter((offer: any) => eligibleOffer(offer) || provisionalOffer(offer))
      .map((offer: any) => offer.price);
    const minimumPrice = prices.length ? Math.min(...prices) : 0;
    const maximumMargin = Math.max(0, ...candidateOffers.filter((offer: any) => eligibleOffer(offer) || provisionalOffer(offer)).map((offer: any) => Number(offer.netMarginAmount ?? 0)));
    const weightedOffers: Array<{ score: number; vendorId: string; price: number; productId: string; productVariantId: string; ratePlanCode: string;
      vendorCost?: number; eligible: boolean; provisionalEligible: boolean }> = candidateOffers
      .map((offer: any) => {
        const score = rules ? scoreSelectionOffer({
          price: offer.price,
          minimumPrice,
          margin: Number(offer.netMarginAmount ?? 0),
          maximumMargin,
          vendorCost: offer.vendorCost,
          minimumVendorCost,
          rating: offer.rating,
          reliability: offer.reliability,
          connectionType: offer.connectionType,
          hasLiveSlot: offer.availableCapacity > 0,
          contractPriority: offer.contractPriority,
          maximumContractPriority: maxPlacementPriority,
        }, rules) : (offer.price > 0 && minimumPrice > 0 ? minimumPrice / offer.price * 100 : 0);
        return {
          ...offer,
          score,
          eligible: eligibleOffer(offer),
          provisionalEligible: provisionalOffer(offer),
        };
      });
    const buyBox = master.buyBox?.status === 'OPEN' ? master.buyBox : null;
    const dailyTieBreak = rules && (buyBox?.displayMode ?? master.displayMode) !== 'ALL_OFFERS' &&
      usesDailyBookingTieBreak(rules.allocation, master.selectionPolicy, buyBox?.selectionPolicy);
    const eligibilityRank = (offer: (typeof weightedOffers)[number]) => offer.eligible ? 2 : provisional && offer.provisionalEligible ? 1 : 0;
    const tiedVendorIds = dailyTieBreak ? new Set([
      ...tiedVendors(weightedOffers.filter(offer => eligibilityRank(offer) === 2)),
      ...tiedVendors(weightedOffers.filter(offer => eligibilityRank(offer) === 1)),
    ]) : new Set<string>();
    const bookingCountsToday = await vendorBookingsToday(this.prisma, tiedVendorIds, now);
    const bookingsToday = (offer: (typeof weightedOffers)[number]) => bookingCountsToday.get(offer.vendorId) ?? 0;
    weightedOffers.sort((a, b) =>
      eligibilityRank(b) - eligibilityRank(a) || b.score - a.score ||
      (eligibilityRank(a) > 0 ? bookingsToday(a) - bookingsToday(b) : 0) || (comparableVendorCost ? a.price - b.price : 0));
    const eligible = weightedOffers.filter(offer => offer.eligible);
    const automaticWinner = eligible[0] || (provisional ? weightedOffers.find((offer: any) => offer.provisionalEligible) : null) || null;
    const activeOptionPin: any = requestedOption ? await this.prisma.experienceMasterOptionPlacement.findFirst({
      where: { masterOptionId: requestedOption.id, pinnedById: { not: null }, OR: [{ pinnedUntil: null }, { pinnedUntil: { gt: new Date() } }] },
      include: { productVariant: { select: { id: true, productId: true } } },
    }) : null;
    const activeProductPin = !requestedOption ? (master.placements ?? []).find((placement: any) => placement.pinnedById && (!placement.pinnedUntil || placement.pinnedUntil > new Date())) : null;
    const activePin = activeOptionPin ? { productId: activeOptionPin.productVariant.productId, productVariantId: activeOptionPin.productVariantId, pinnedUntil: activeOptionPin.pinnedUntil, pinReason: activeOptionPin.pinReason } : activeProductPin;
    const pinnedWinner = activePin ? (eligible.find((offer: any) => requestedOption ? offer.productVariantId === activePin.productVariantId : offer.productId === activePin.productId) || (provisional ? weightedOffers.find((offer: any) => (requestedOption ? offer.productVariantId === activePin.productVariantId : offer.productId === activePin.productId) && offer.provisionalEligible) : null)) : null;
    let winner = pinnedWinner || automaticWinner;
    const pinApplied = Boolean(pinnedWinner);
    let allocationApplied = false;
    if (winner && !pinApplied && !provisional && rules && shouldApplySupplierAllocation(rules.allocation, eligible.map((offer: any) => offer.score))) {
      const productIds = [...new Set([...master.products.map((product: any) => product.id), ...(master.placements ?? []).map((placement: any) => placement.productId)])];
      const bookingCounts = await this.prisma.booking.groupBy({
        by: ["vendorTenantId"],
        where: { recordType: "CANONICAL", productId: { in: productIds } },
        _count: { _all: true },
      });
      const allocations = new Map<string, number>(bookingCounts.map((row: any) => [row.vendorTenantId, Number(row._count?._all ?? 0)]));
      const suppliers = [...new Set<string>(eligible.map((offer: any) => String(offer.vendorId)))].sort((left, right) => placementPriority(right) - placementPriority(left) || left.localeCompare(right));
      let selectedSupplier: string | undefined;
      if (rules.allocation === "ROUND_ROBIN" && suppliers.length) {
        selectedSupplier = suppliers.reduce((best: string, supplier: string) => (allocations.get(supplier) ?? 0) < (allocations.get(best) ?? 0) ? supplier : best, suppliers[0]);
      } else if (rules.allocation === "SPLIT_70_30" && suppliers.length > 1) {
        const totalAssigned = bookingCounts.reduce((sum: number, row: any) => sum + Number(row._count?._all ?? 0), 0);
        const slot = totalAssigned % 10;
        if (slot >= 7) selectedSupplier = suppliers.slice(1)[(slot - 7) % (suppliers.length - 1)];
      }
      if (selectedSupplier) {
        winner = eligible.find((offer: any) => offer.vendorId === selectedSupplier) ?? winner;
        allocationApplied = winner.vendorId === selectedSupplier;
      }
    }
    const bookingTieBreakApplied = Boolean(winner && !pinApplied && !allocationApplied && tiedVendorIds.has(winner.vendorId) &&
      weightedOffers.some(offer => eligibilityRank(offer) === eligibilityRank(winner) && offer.score === winner.score &&
        bookingsToday(offer) > bookingsToday(winner)));
    return {
      master: {
        id: master.id,
        publicCode: masterPublicCode,
        canonicalName: master.canonicalName,
        selectionPolicy: master.selectionPolicy,
      },
      serviceDate: serviceDate.toISOString().slice(0, 10),
      channel: query.channel || "WEB",
      channelCode,
      rulesStatus: rules?.status || "DEFAULT",
      factorBasis: rules?.factorBasis ?? 'OPERATIONAL_QUALITY',
      provisional,
      masterOption: requestedOption ? { id: requestedOption.id, publicCode: await publicIdentifier(this.prisma, PublicEntity.MASTER_OPTION, requestedOption.id) } : null,
      pin: activePin ? { productId: activePin.productId, productVariantId: activePin.productVariantId ?? null, pinnedUntil: activePin.pinnedUntil, reason: activePin.pinReason, applied: pinApplied, unavailable: !pinnedWinner } : null,
      marginFloorPercent: minimumMarginPercent,
      allocationApplied,
      bookingTieBreakApplied,
      vendorCostComparable: vendorCostObjective ? comparableVendorCost : undefined,
      offers: weightedOffers.map(({ vendorCost, ...offer }) => ({
        ...offer,
        ...(vendorCostObjective && options.includeVendorCost ? { vendorCost: vendorCost ?? null } : {}),
        ...(bookingCountsToday.has(offer.vendorId) && { vendorBookingsToday: bookingsToday(offer) }),
        selected:
          winner?.productId === offer.productId &&
          winner?.ratePlanCode === offer.ratePlanCode,
      })),
      winnerProductId: winner?.productId || null,
      winnerRatePlanCode: winner?.ratePlanCode || null,
    };
  }

  private async product(id: string) {
    const value: any = await this.prisma.product.findFirst({
      where: { id, deletedAt: null, tenant: { kind: TenantKind.VENDOR } },
      include: productInclude,
    });
    if (!value?.currentRevision)
      throw new NotFoundException(
        "Vendor product with a current revision not found",
      );
    return value;
  }

  @Cron('0 30 2 * * *', { name: 'refresh-product-match-suggestions', timeZone: 'Asia/Kolkata', waitForCompletion: true })
  private async refreshSuggestions() {
    await this.prisma.$transaction(async tx => {
      const [lock] = await tx.$queryRaw<Array<{ acquired: boolean }>>`SELECT pg_try_advisory_xact_lock(68156510) AS acquired`;
      if (!lock?.acquired) return;
      const products = await tx.product.findMany({
        where: matchableProduct,
        select: { id: true, tenantId: true, experienceMasterId: true, currentRevision: { select: {
          id: true, productName: true, type: true, cityName: true, stateName: true, countryName: true,
          category: true, durationValue: true, durationUnit: true, lat: true, lon: true,
        } } },
        orderBy: { id: "asc" },
      });
      const groups = new Map<string, typeof products>();
      for (const item of products) {
        const key = item.currentRevision && matchLocation(item.currentRevision);
        if (!key) continue;
        const group = groups.get(key) ?? [];
        group.push(item);
        groups.set(key, group);
      }
      const masterIds = [...new Set(products.map(product => product.experienceMasterId).filter((id): id is string => id != null))];
      const rejected = await rejectedMasterLinks(tx, masterIds);
      const pending: Prisma.ProductMatchSuggestionCreateManyInput[] = [];
      for (const group of groups.values()) {
        for (const [index, source] of group.entries()) {
          for (const candidate of group.slice(index + 1)) {
            if (source.tenantId === candidate.tenantId || (source.experienceMasterId && candidate.experienceMasterId)) continue;
            const link = suggestedMasterLink(source, candidate);
            if (link && rejected.has(masterMatchKey(link))) continue;
            const confidence = productMatchConfidence(source.currentRevision!, candidate.currentRevision!);
            if (confidence >= minimumMatchConfidence) pending.push({
              sourceProductId: source.id, candidateProductId: candidate.id, confidence,
              fingerprint: createHash('sha256').update(source.currentRevision!.id + ':' + candidate.currentRevision!.id).digest('hex'),
            });
          }
        }
      }
      const current = await tx.productMatchSuggestion.findMany({
        where: { status: ProductMatchSuggestionStatus.PENDING },
        select: { id: true, sourceProductId: true, candidateProductId: true, fingerprint: true, confidence: true },
      });
      const proposals = new Map(pending.map(item => [item.sourceProductId + ':' + item.candidateProductId, item]));
      const obsolete: string[] = [];
      for (const row of current) {
        const next = proposals.get(row.sourceProductId + ':' + row.candidateProductId);
        if (!next) { obsolete.push(row.id); continue; }
        if (row.fingerprint !== next.fingerprint || row.confidence !== next.confidence) {
          await tx.productMatchSuggestion.updateMany({
            where: { id: row.id, status: ProductMatchSuggestionStatus.PENDING },
            data: { fingerprint: next.fingerprint, confidence: next.confidence },
          });
        }
        proposals.delete(row.sourceProductId + ':' + row.candidateProductId);
      }
      if (obsolete.length) {
        await tx.productMatchSuggestion.deleteMany({ where: { id: { in: obsolete }, status: ProductMatchSuggestionStatus.PENDING } });
      }
      const newSuggestions = [...proposals.values()];
      for (let offset = 0; offset < newSuggestions.length; offset += 500) {
        await tx.productMatchSuggestion.createMany({ data: newSuggestions.slice(offset, offset + 500), skipDuplicates: true });
      }
    }, { timeout: 30000 });
  }

  async products(query: ExperienceProductSearchDto) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));
    const term = query.search?.trim();
    const where: Prisma.ProductWhereInput = {
      ...matchableProduct,
      ...(query.vendorId ? { tenantId: query.vendorId } : {}),
    };
    if (term)
      where.OR = [
        { productCode: { contains: term, mode: "insensitive" } },
        {
          currentRevision: {
            productName: { contains: term, mode: "insensitive" },
          },
        },
        { tenant: { name: { contains: term, mode: "insensitive" } } },
        {
          tenant: {
            vendorProfile: {
              displayName: { contains: term, mode: "insensitive" },
            },
          },
        },
        {
          tenant: {
            vendorProfile: {
              legalBusinessName: { contains: term, mode: "insensitive" },
            },
          },
        },
      ];
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        include: productInclude,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      items: rows.map(row => this.productSummary(row)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  private productSummary(row: any) {
    const r = row.currentRevision;
    return {
      id: row.id,
      productCode: row.productCode,
      name: r?.productName || row.productCode,
      type: r?.type,
      subType: r?.subType,
      cityName: r?.cityName || null,
      stateName: r?.stateName || null,
      countryName: r?.countryName || null,
      destination: [r?.cityName, r?.stateName, r?.countryName]
        .filter(Boolean)
        .join(", "),
      vendor: {
        id: row.tenant.id,
        name: row.tenant.vendorProfile?.displayName || row.tenant.vendorProfile?.legalBusinessName || row.tenant.name,
      },
      status: row.status,
      experienceMasterId: row.experienceMasterId || null,
    };
  }

  async suggestions() {
    await this.refreshSuggestions();
    return (await this.pendingSuggestions()).slice(0, 100);
  }

  async pendingSuggestions() {
    const rows = await this.prisma.productMatchSuggestion.findMany({
      where: { status: ProductMatchSuggestionStatus.PENDING, sourceProduct: matchableProduct, candidateProduct: matchableProduct,
        OR: [{ sourceProduct: { experienceMasterId: null } }, { candidateProduct: { experienceMasterId: null } }] },
      include: {
        sourceProduct: { include: matchProductInclude },
        candidateProduct: { include: matchProductInclude },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const masterIds = [...new Set(rows.flatMap(row => [
      row.sourceProduct.experienceMasterId, row.candidateProduct.experienceMasterId,
    ].filter((id): id is string => id != null)))];
    const [existingOffers, rejected] = await Promise.all([
      masterIds.length ? this.prisma.product.findMany({
        where: { experienceMasterId: { in: masterIds }, deletedAt: null },
        select: { experienceMasterId: true, tenantId: true },
      }) : [],
      rejectedMasterLinks(this.prisma, masterIds),
    ]);
    const masterVendors = new Set(existingOffers.map(offer => offer.experienceMasterId + ':' + offer.tenantId));
    const visible = rows.flatMap(row => {
      const { sourceProduct, candidateProduct } = row;
      if (sourceProduct.tenantId === candidateProduct.tenantId || !sourceProduct.currentRevision || !candidateProduct.currentRevision) return [];
      const { confidence, factors } = compareProductMatch(sourceProduct.currentRevision, candidateProduct.currentRevision);
      if (confidence < minimumMatchConfidence) return [];
      const master = sourceProduct.experienceMaster ?? candidateProduct.experienceMaster;
      const [source, candidate] = sourceProduct.experienceMaster ? [candidateProduct, sourceProduct] : [sourceProduct, candidateProduct];
      if (candidate.experienceMasterId && masterVendors.has(candidate.experienceMasterId + ':' + source.tenantId)) return [];
      const link = suggestedMasterLink(source, candidate);
      if (link && rejected.has(masterMatchKey(link))) return [];
      return [{ id: row.id, confidence, factors, fingerprint: row.fingerprint, createdAt: row.createdAt,
        matchVersion: matchVersion(sourceProduct, candidateProduct),
        source: this.productSummary(source), candidate: this.productSummary(candidate), existingMasterName: master?.canonicalName ?? null }];
    }).sort((left, right) => right.confidence - left.confidence ||
      left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id));
    const shownMasterLinks = new Set<string>();
    return visible.filter(row => {
      const target = row.candidate.experienceMasterId;
      if (!target) return true;
      const key = masterMatchKey({ productId: row.source.id, experienceMasterId: target });
      if (shownMasterLinks.has(key)) return false;
      shownMasterLinks.add(key);
      return true;
    });
  }

  async masters() {
    const rows: any[] = await this.prisma.experienceMaster.findMany({
      include: {
        products: { include: productInclude, orderBy: { updatedAt: "desc" } },
        placements: true,
        options: {
          where: { active: true },
          include: { placements: { include: { productVariant: { select: { id: true, name: true, productId: true } } } } },
          orderBy: [{ optionKey: "asc" }, { createdAt: "asc" }],
        },
      },
      orderBy: { updatedAt: "desc" },
    });
    return Promise.all(rows.map(async (master) => {
      const optionCodes = await publicIdentifierMap(this.prisma, PublicEntity.MASTER_OPTION, master.options.map((option: any) => option.id));
      return {
        ...master,
        options: master.options.map((option: any) => ({ ...option, publicCode: optionCodes.get(option.id) || null })),
        products: master.products.map((item: any) => this.productSummary(item)),
      };
    }));
  }

  async pinProduct(actor: AuthUser, masterId: string, dto: PinExperienceProductDto) {
    const option = await this.resolveMasterOption(masterId);
    masterId = option?.experienceMasterId || await this.resolveMasterId(masterId);
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx: any) => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "public"."ExperienceMaster" WHERE "id" = $1 FOR UPDATE', masterId);
      const master = await tx.experienceMaster.findUnique({ where: { id: masterId }, select: { id: true } });
      if (!master) throw new NotFoundException('Experience master not found');
      const product = await tx.product.findFirst({ where: { id: dto.productId, experienceMasterId: masterId }, select: { id: true } });
      if (!product) throw new NotFoundException('Product is not linked to this experience master');
      if (option) {
        if (!dto.productVariantId) throw new ConflictException('A productVariantId is required when pinning a master option');
        const variant = await tx.productVariant.findFirst({ where: { id: dto.productVariantId, productId: dto.productId, masterOptionPlacement: { is: { masterOptionId: option.id } } }, select: { id: true } });
        if (!variant) throw new NotFoundException('Product option is not mapped to this master option');
        if (dto.pinnedUntil && new Date(dto.pinnedUntil) <= now) throw new ConflictException('Pin expiry must be in the future');
        if (!dto.pinned) {
          await tx.experienceMasterOptionPlacement.update({ where: { productVariantId: variant.id }, data: { pinnedUntil: null, pinnedById: null, pinReason: null } });
          return { productId: dto.productId, productVariantId: variant.id, masterOptionId: option.id, pinned: false, pinnedUntil: null, reason: null };
        }
        await tx.experienceMasterOptionPlacement.updateMany({ where: { masterOptionId: option.id, productVariantId: { not: variant.id } }, data: { pinnedUntil: null, pinnedById: null, pinReason: null } });
        const placement = await tx.experienceMasterOptionPlacement.update({ where: { productVariantId: variant.id }, data: { pinnedUntil: dto.pinnedUntil ? new Date(dto.pinnedUntil) : null, pinnedById: actor.sub, pinReason: dto.reason?.trim() || null } });
        return { productId: dto.productId, productVariantId: placement.productVariantId, masterOptionId: option.id, pinned: true, pinnedUntil: placement.pinnedUntil, reason: placement.pinReason };
      }
      if (dto.pinnedUntil && new Date(dto.pinnedUntil) <= now) throw new ConflictException('Pin expiry must be in the future');
      if (!dto.pinned) {
        await tx.experienceOfferPlacement.updateMany({ where: { experienceMasterId: masterId, productId: dto.productId }, data: { pinnedUntil: null, pinnedById: null, pinReason: null } });
        return { productId: dto.productId, pinned: false, pinnedUntil: null, reason: null };
      }
      await tx.experienceOfferPlacement.updateMany({ where: { experienceMasterId: masterId, productId: { not: dto.productId } }, data: { pinnedUntil: null, pinnedById: null, pinReason: null } });
      const placement = await tx.experienceOfferPlacement.upsert({
        where: { experienceMasterId_productId: { experienceMasterId: masterId, productId: dto.productId } },
        create: { experienceMasterId: masterId, productId: dto.productId, pinnedUntil: dto.pinnedUntil ? new Date(dto.pinnedUntil) : null, pinnedById: actor.sub, pinReason: dto.reason?.trim() || null },
        update: { pinnedUntil: dto.pinnedUntil ? new Date(dto.pinnedUntil) : null, pinnedById: actor.sub, pinReason: dto.reason?.trim() || null },
      });
      return { productId: placement.productId, pinned: true, pinnedUntil: placement.pinnedUntil, reason: placement.pinReason };
    });
    await this.audit.write(this.prisma, {
      actor,
      action: result.pinned ? 'EXPERIENCE_PRODUCT_PINNED' : 'EXPERIENCE_PRODUCT_UNPINNED',
      entityType: 'ExperienceMaster',
      entityId: masterId,
      afterState: result,
    });
    return result;
  }

  async mapMasterOption(actor: AuthUser, sourceOptionCode: string, dto: MapMasterOptionDto) {
    const sourceOption = await this.resolveMasterOption(sourceOptionCode);
    const targetOption = await this.resolveMasterOption(dto.targetMasterOptionId);
    if (!sourceOption || !targetOption || sourceOption.experienceMasterId !== targetOption.experienceMasterId)
      throw new NotFoundException('Master option was not found in this experience');
    const result = await this.prisma.$transaction(async (tx: any) => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "public"."ExperienceMaster" WHERE "id" = $1 FOR UPDATE', sourceOption.experienceMasterId);
      const placement = await tx.experienceMasterOptionPlacement.findUnique({
        where: { productVariantId: dto.productVariantId },
        include: { productVariant: { select: { id: true, productId: true } } },
      });
      if (!placement || placement.masterOptionId !== sourceOption.id)
        throw new NotFoundException('Supplier option is not mapped to the source master option');
      const product = await tx.product.findFirst({ where: { id: placement.productVariant.productId, experienceMasterId: sourceOption.experienceMasterId }, select: { id: true } });
      if (!product) throw new ConflictException('Supplier product is no longer linked to this experience');
      const updated = await tx.experienceMasterOptionPlacement.update({ where: { productVariantId: dto.productVariantId }, data: { masterOptionId: targetOption.id, pinnedUntil: null, pinnedById: null, pinReason: null } });
      await tx.experienceMasterOption.updateMany({ where: { id: sourceOption.id, placements: { none: {} } }, data: { active: false } });
      await tx.experienceMasterOption.update({ where: { id: targetOption.id }, data: { active: true } });
      await this.audit.write(tx, { actor, action: 'EXPERIENCE_MASTER_OPTION_MAPPED', entityType: 'ExperienceMasterOption', entityId: targetOption.id, beforeState: { sourceMasterOptionId: sourceOption.id, productVariantId: dto.productVariantId }, afterState: { targetMasterOptionId: targetOption.id, productVariantId: dto.productVariantId } });
      return updated;
    });
    return { ...result, sourceMasterOptionId: sourceOption.id, targetMasterOptionId: targetOption.id };
  }

  async insights(now = new Date()) {
    const [products, outcomes] = await Promise.all([
      this.prisma.product.groupBy({
        by: ['tenantId'],
        where: { experienceMasterId: { not: null }, deletedAt: null, isTestData: false, tenant: { kind: 'VENDOR' } },
        _count: { _all: true },
      }),
      matchingBookingOutcomes(this.prisma, now),
    ]);
    const offers = new Map(products.map(row => [row.tenantId, row._count._all]));
    const results = new Map(outcomes.map(row => [row.vendorId, row]));
    const ids = [...new Set([...offers.keys(), ...results.keys()])];
    if (!ids.length) return [];
    const vendors = await this.prisma.tenant.findMany({
      where: { id: { in: ids }, kind: 'VENDOR' },
      select: { id: true, name: true, vendorProfile: { select: { displayName: true, legalBusinessName: true } } },
    });
    const names = new Map(vendors.map(row => [row.id, row.vendorProfile?.displayName || row.vendorProfile?.legalBusinessName || row.name]));
    const totalWon = outcomes.reduce((sum, row) => sum + row.confirmed, 0);
    return ids.map(vendorId => {
      const outcome = results.get(vendorId);
      const bookings30d = outcome?.confirmed ?? 0;
      return {
        vendorId, vendorName: names.get(vendorId) ?? 'Former vendor', mappedOffers: offers.get(vendorId) ?? 0,
        bookings30d, winRate: totalWon ? Math.round(bookings30d / totalWon * 100) : null,
        mainReasonWhenLosing: outcome?.declineReason ?? 'No recorded decline reason',
        failoversHandled: outcome?.saved ?? 0,
        declines30d: outcome?.declined ?? 0,
      };
    }).sort((a, b) => b.mappedOffers - a.mappedOffers || (b.winRate ?? -1) - (a.winRate ?? -1) ||
      a.vendorName.localeCompare(b.vendorName) || a.vendorId.localeCompare(b.vendorId));
  }

  private async unlinkedPair(db: Pick<Prisma.TransactionClient, 'product'>, dto: ExperienceProductPairDto) {
    const rows = await db.product.findMany({
      where: { ...matchableProduct, id: { in: [dto.productId, dto.candidateProductId] } },
      include: matchProductInclude,
    });
    const source = rows.find(product => product.id === dto.productId);
    const candidate = rows.find(product => product.id === dto.candidateProductId);
    if (!source?.currentRevision || !candidate?.currentRevision) {
      throw new NotFoundException('One of the vendor products is no longer available for matching.');
    }
    if (source.tenantId === candidate.tenantId) {
      throw new BadRequestException('Choose products from two different vendors.');
    }
    if (source.experienceMasterId || candidate.experienceMasterId) {
      throw new ConflictException('One of the vendor products is already linked to a master. Choose another product.');
    }
    return { source, candidate, firstRevision: source.currentRevision, secondRevision: candidate.currentRevision };
  }

  async comparePair(dto: ExperienceProductPairDto) {
    const pair = await this.unlinkedPair(this.prisma, dto);
    return {
      ...compareProductMatch(pair.firstRevision, pair.secondRevision),
      minimumConfidence: minimumMatchConfidence,
      matchVersion: matchVersion(pair.source, pair.candidate),
    };
  }

  async createMasterPair(actor: AuthUser, dto: CreateExperienceMasterPairDto) {
    const masterId = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" IN (${dto.productId}, ${dto.candidateProductId}) ORDER BY "id" FOR NO KEY UPDATE`;
      const { source, candidate } = await this.unlinkedPair(tx, dto);
      if (dto.matchVersion !== matchVersion(source, candidate)) {
        throw new ConflictException('The vendor products changed. Review the updated comparison before linking.');
      }
      const master = await this.createLinkedPair(tx, actor, source, candidate, undefined,
        ['Initial canonical offer', 'Manually confirmed cross-vendor match']);
      await this.audit.write(tx, {
        actor, action: 'EXPERIENCE_MASTER_CREATED', entityType: 'ExperienceMaster', entityId: master.id,
        afterState: { canonicalName: master.canonicalName, productId: source.id, productIds: [source.id, candidate.id] },
      });
      await this.audit.write(tx, {
        actor, action: 'EXPERIENCE_PRODUCT_LINKED', entityType: 'ExperienceMaster', entityId: master.id,
        afterState: { productId: candidate.id, reason: 'Manually confirmed cross-vendor match' },
      });
      return master.id;
    });
    return this.detail(masterId);
  }

  private async createLinkedPair(
    tx: Prisma.TransactionClient, actor: AuthUser, source: PairProduct, candidate: PairProduct,
    canonicalName: string | undefined, reasons: [string, string],
  ) {
    const revision = source.currentRevision;
    if (!revision?.type || !revision.cityName || !revision.stateName || !revision.countryName) {
      throw new ConflictException('Source product is missing required experience master identity fields');
    }
    const master = await tx.experienceMaster.create({
      data: {
        id: randomUUID(), canonicalName: (canonicalName?.trim() || revision.productName || source.productCode).trim(),
        type: revision.type, subType: revision.subType || null,
        cityName: revision.cityName, stateName: revision.stateName, countryName: revision.countryName,
        displayMode: ExperienceDisplayMode.SINGLE_OFFER, selectionPolicy: OfferSelectionPolicy.CHEAPEST,
        createdById: actor.sub, updatedById: actor.sub,
      },
    });
    await ensurePublicIdentifier(tx, PublicEntity.MASTER_PRODUCT, master.id, await allocatePublicCode(tx, PublicEntity.MASTER_PRODUCT, 'MP-', 4));
    const linked = await tx.product.updateMany({
      where: {
        ...matchableProduct, experienceMasterId: null,
        OR: [source, candidate].map(product => ({ id: product.id, currentRevisionId: product.currentRevisionId })),
      },
      data: { experienceMasterId: master.id },
    });
    if (linked.count !== 2) throw new ConflictException('The vendor products changed before the pair could be linked.');
    await tx.experienceOfferPlacement.createMany({
      data: [source, candidate].map((product, index) => ({
        experienceMasterId: master.id, productId: product.id, placementType: 'PREFERRED', priority: 0, reason: reasons[index],
      })),
    });
    await this.ensureMasterOptionsForProduct(tx, master.id, source.id);
    await this.ensureMasterOptionsForProduct(tx, master.id, candidate.id);
    return master;
  }

  async createMaster(actor: AuthUser, dto: CreateExperienceMasterDto) {
    const source: any = await this.product(dto.productId);
    if (source.experienceMasterId) throw new ConflictException('Product is already linked to an experience master');
    const master: any = await this.prisma.$transaction(async (tx) => {
      const created = await tx.experienceMaster.create({
        data: {
          id: randomUUID(),
          canonicalName: dto.canonicalName.trim(),
          type: source.currentRevision.type,
          subType: source.currentRevision.subType || null,
          cityName: source.currentRevision.cityName,
          stateName: source.currentRevision.stateName,
          countryName: source.currentRevision.countryName,
          displayMode: dto.displayMode ?? ExperienceDisplayMode.SINGLE_OFFER,
          selectionPolicy: dto.selectionPolicy ?? OfferSelectionPolicy.CHEAPEST,
          createdById: actor.sub,
          updatedById: actor.sub,
        },
      });
      await ensurePublicIdentifier(tx, PublicEntity.MASTER_PRODUCT, created.id, await allocatePublicCode(tx, PublicEntity.MASTER_PRODUCT, "MP-", 4));
      const linked = await tx.product.updateMany({
        where: { id: source.id, experienceMasterId: null, currentRevisionId: source.currentRevisionId },
        data: { experienceMasterId: created.id },
      });
      if (!linked.count) throw new ConflictException('The vendor product changed before the master could be created.');
      await tx.experienceOfferPlacement.create({
        data: {
          experienceMasterId: created.id,
          productId: source.id,
          placementType: "PREFERRED",
          priority: 0,
          reason: "Initial canonical offer",
        },
      });
      await this.ensureMasterOptionsForProduct(tx, created.id, source.id);
      await this.audit.write(tx, {
        actor,
        action: "EXPERIENCE_MASTER_CREATED",
        entityType: "ExperienceMaster",
        entityId: created.id,
        afterState: {
          canonicalName: created.canonicalName,
          productId: source.id,
        },
      });
      return created;
    });
    return this.detail(master.id);
  }

  async detail(id: string) {
    const master: any = await this.prisma.experienceMaster.findUnique({
      where: { id },
      include: {
        products: { include: productInclude, orderBy: { updatedAt: "desc" } },
        placements: true,
        options: {
          where: { active: true },
          include: { placements: { include: { productVariant: { select: { id: true, name: true, productId: true } } } } },
          orderBy: [{ optionKey: "asc" }, { createdAt: "asc" }],
        },
      },
    });
    if (!master) throw new NotFoundException("Experience master not found");
    const masterOptions = master.options || [];
    const optionCodes = await publicIdentifierMap(this.prisma, PublicEntity.MASTER_OPTION, masterOptions.map((option: any) => option.id));
    return {
      ...master,
      options: masterOptions.map((option: any) => ({ ...option, publicCode: optionCodes.get(option.id) || null })),
      products: master.products.map((item: any) => this.productSummary(item)),
    };
  }

  async link(actor: AuthUser, masterId: string, dto: LinkExperienceProductDto) {
    const source: any = await this.product(dto.productId);
    const master = await this.prisma.experienceMaster.findUnique({
      where: { id: masterId },
      select: { id: true },
    });
    if (!master) throw new NotFoundException("Experience master not found");
    const linked: any = await this.prisma.product.findUnique({
      where: { id: source.id },
      select: { experienceMasterId: true },
    });
    if (linked?.experienceMasterId && linked.experienceMasterId !== masterId)
      throw new ConflictException(
        "Product is already linked to another experience master",
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT "id" FROM "public"."ExperienceMaster" WHERE "id" = $1 FOR UPDATE', masterId);
      const assigned = await tx.product.updateMany({
        where: { id: source.id, OR: [{ experienceMasterId: null }, { experienceMasterId: masterId }] },
        data: { experienceMasterId: masterId },
      });
      if (!assigned.count) throw new ConflictException('Product is already linked to another experience master');
      await tx.experienceOfferPlacement.upsert({
        where: {
          experienceMasterId_productId: {
            experienceMasterId: masterId,
            productId: source.id,
          },
        },
        update: {
          priority: dto.priority ?? 0,
          reason: dto.reason?.trim() || null,
        },
        create: {
          experienceMasterId: masterId,
          productId: source.id,
          priority: dto.priority ?? 0,
          reason: dto.reason?.trim() || null,
        },
      });
      await this.ensureMasterOptionsForProduct(tx, masterId, source.id);
      await tx.productMatchSuggestion.updateMany({
        where: {
          OR: [
            { sourceProductId: source.id },
            { candidateProductId: source.id },
          ],
          status: ProductMatchSuggestionStatus.PENDING,
        },
        data: {
          status: ProductMatchSuggestionStatus.ACCEPTED,
          experienceMasterId: masterId,
        },
      });
      await this.audit.write(tx, {
        actor,
        action: "EXPERIENCE_PRODUCT_LINKED",
        entityType: "ExperienceMaster",
        entityId: masterId,
        afterState: { productId: source.id, reason: dto.reason || null },
      });
    });
    return this.detail(masterId);
  }

  async unlink(actor: AuthUser, masterId: string, productId: string) {
    await this.prisma.$transaction(async (tx) => {
      if (typeof (tx as any).$executeRawUnsafe === "function")
        await (tx as any).$executeRawUnsafe(
          "SET LOCAL search_path TO public",
        );
      const masters = await (tx as any).$queryRawUnsafe(
        'SELECT "id" FROM "public"."ExperienceMaster" WHERE "id" = $1 FOR UPDATE',
        masterId,
      );
      if (!masters.length)
        throw new NotFoundException("Experience master not found");
      const product = await tx.product.findUnique({
        where: { id: productId },
        select: { experienceMasterId: true },
      });
      if (!product)
        throw new NotFoundException("Product not found");
      if (product.experienceMasterId !== masterId)
        throw new ConflictException(
          "Product is not linked to this experience master",
        );
      const count = await tx.product.count({
        where: { experienceMasterId: masterId },
      });
      if (count <= 1)
        throw new ConflictException(
          "An experience master must keep at least one product",
        );
      await tx.product.update({
        where: { id: productId },
        data: { experienceMasterId: null },
      });
      await tx.experienceOfferPlacement.deleteMany({
        where: { experienceMasterId: masterId, productId },
      });
      await tx.experienceMasterOptionPlacement.deleteMany({ where: { productVariant: { productId } } });
      await tx.experienceMasterOption.updateMany({ where: { experienceMasterId: masterId, placements: { none: {} } }, data: { active: false } });
      await this.audit.write(tx, {
        actor,
        action: "EXPERIENCE_PRODUCT_UNLINKED",
        entityType: "ExperienceMaster",
        entityId: masterId,
        afterState: { productId },
      });
    });
    return this.detail(masterId);
  }

  async update(actor: AuthUser, id: string, dto: UpdateExperienceMasterDto) {
    await this.detail(id);
    const updated = await this.prisma.experienceMaster.update({
      where: { id },
      data: {
        ...(dto.canonicalName === undefined
          ? {}
          : { canonicalName: dto.canonicalName.trim() }),
        ...(dto.displayMode === undefined
          ? {}
          : { displayMode: dto.displayMode }),
        ...(dto.selectionPolicy === undefined
          ? {}
          : { selectionPolicy: dto.selectionPolicy }),
        updatedById: actor.sub,
      },
    });
    await this.audit.write(this.prisma, {
      actor,
      action: "EXPERIENCE_MASTER_UPDATED",
      entityType: "ExperienceMaster",
      entityId: id,
      afterState: dto as Prisma.InputJsonValue,
    });
    return updated;
  }

  private async reviewableSuggestion(tx: Prisma.TransactionClient, id: string, expectedMatchVersion?: string) {
    const product = { select: { id: true, experienceMasterId: true } };
    const initial = await tx.productMatchSuggestion.findUnique({
      where: { id }, select: { status: true, sourceProduct: product, candidateProduct: product },
    });
    if (initial?.status !== ProductMatchSuggestionStatus.PENDING) {
      throw new ConflictException('Mapping suggestion is no longer pending');
    }
    const masterIds = [...new Set([initial.sourceProduct.experienceMasterId, initial.candidateProduct.experienceMasterId]
      .filter((masterId): masterId is string => masterId != null))];
    // Follow the manual linking order so reviewers cannot deadlock with an editor.
    if (masterIds.length) {
      await tx.$queryRaw`SELECT "id" FROM "ExperienceMaster" WHERE "id" IN (${Prisma.join(masterIds)}) ORDER BY "id" FOR UPDATE`;
    }
    await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" IN (${initial.sourceProduct.id}, ${initial.candidateProduct.id}) ORDER BY "id" FOR NO KEY UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "ProductMatchSuggestion" WHERE "id" = ${id} FOR UPDATE`;
    const suggestion = await tx.productMatchSuggestion.findUnique({
      where: { id },
      include: { sourceProduct: { include: productInclude }, candidateProduct: { include: productInclude } },
    });
    if (!suggestion || suggestion.status !== ProductMatchSuggestionStatus.PENDING) {
      throw new ConflictException('Mapping suggestion is no longer pending');
    }
    if (initial.sourceProduct.experienceMasterId !== suggestion.sourceProduct.experienceMasterId ||
        initial.candidateProduct.experienceMasterId !== suggestion.candidateProduct.experienceMasterId ||
        (expectedMatchVersion && expectedMatchVersion !== matchVersion(suggestion.sourceProduct, suggestion.candidateProduct))) {
      throw new ConflictException('The products or possible master changed. Refresh the suggested match before deciding.');
    }
    return suggestion;
  }

  async rejectSuggestion(actor: AuthUser, id: string, reason?: string, expectedMatchVersion?: string) {
    requireApprovalReviewer(actor, 'PRODUCT_MATCH');
    return this.prisma.$transaction(async tx => {
      const suggestion = await this.reviewableSuggestion(tx, id, expectedMatchVersion);
      const link = suggestedMasterLink(suggestion.sourceProduct, suggestion.candidateProduct);
      if (link) {
        const saved = await tx.productMasterMatchRejection.createMany({ data: [link], skipDuplicates: true });
        if (!saved.count) throw new ConflictException('This vendor product was already marked as different from the master.');
      }
      const changed = await tx.productMatchSuggestion.update({ where: { id },
        data: { status: ProductMatchSuggestionStatus.REJECTED } });
      await this.audit.write(tx, { actor, action: 'EXPERIENCE_MATCH_REJECTED', entityType: 'ProductMatchSuggestion', entityId: id, reason,
        afterState: link ?? undefined, metadata: matchAuditNames(suggestion.sourceProduct, suggestion.candidateProduct) });
      return changed;
    });
  }

  async decideSuggestion(actor: AuthUser, id: string, dto: DecideExperienceSuggestionDto) {
    requireApprovalReviewer(actor, 'PRODUCT_MATCH');
    if (dto.decision === 'REJECT') return this.rejectSuggestion(actor, id, dto.reason, dto.matchVersion);
    const masterId = await this.prisma.$transaction(async tx => {
      const suggestion = await this.reviewableSuggestion(tx, id, dto.matchVersion);
      const source = suggestion.sourceProduct;
      const candidate = suggestion.candidateProduct;
      if (source.tenantId === candidate.tenantId) throw new ConflictException('A multi-supplier master requires products from different vendors');
      if ([source, candidate].some(product => product.isTestData || product.deletedAt || product.status === ProductStatus.ARCHIVED)
        || !source.currentRevision || !candidate.currentRevision
        || productMatchConfidence(source.currentRevision, candidate.currentRevision) < minimumMatchConfidence) {
        throw new ConflictException('The products changed. Refresh the suggested matches before deciding.');
      }
      if (source.experienceMasterId && candidate.experienceMasterId) throw new ConflictException('Both products already have a master.');
      const existing = source.experienceMasterId ? source : candidate.experienceMasterId ? candidate : null;
      if (existing) {
        const linkedProduct = existing.id === source.id ? candidate : source;
        const existingMasterId = existing.experienceMasterId!;
        const different = await tx.productMasterMatchRejection.findUnique({
          where: { productId_experienceMasterId: { productId: linkedProduct.id, experienceMasterId: existingMasterId } },
        });
        if (different) throw new ConflictException('This vendor product was already marked as different from the master.');
        const duplicate = await tx.product.findFirst({ where: { experienceMasterId: existingMasterId, tenantId: linkedProduct.tenantId, deletedAt: null }, select: { id: true } });
        if (duplicate) throw new ConflictException('This vendor already has an offer for the master product.');
        const linked = await tx.product.updateMany({ where: {
          id: linkedProduct.id, experienceMasterId: null, currentRevisionId: linkedProduct.currentRevisionId,
          status: { not: ProductStatus.ARCHIVED }, deletedAt: null, isTestData: false,
        }, data: { experienceMasterId: existingMasterId } });
        if (!linked.count) throw new ConflictException('The vendor product changed before it could be linked.');
        await tx.experienceOfferPlacement.create({ data: { experienceMasterId: existingMasterId, productId: linkedProduct.id,
          placementType: 'PREFERRED', priority: 0, reason: 'Accepted mapping suggestion' } });
        await this.ensureMasterOptionsForProduct(tx, existingMasterId, linkedProduct.id);
        await tx.productMatchSuggestion.update({ where: { id }, data: { status: ProductMatchSuggestionStatus.ACCEPTED, experienceMasterId: existingMasterId } });
        await this.audit.write(tx, { actor, action: 'EXPERIENCE_MATCH_ACCEPTED', entityType: 'ProductMatchSuggestion', entityId: id,
          afterState: { experienceMasterId: existingMasterId, productIds: [source.id, candidate.id] }, metadata: matchAuditNames(source, candidate) });
        return existingMasterId;
      }
      const master = await this.createLinkedPair(tx, actor, source, candidate, dto.canonicalName,
        ['Accepted mapping suggestion source', 'Accepted mapping suggestion candidate']);
      await tx.productMatchSuggestion.update({ where: { id }, data: { status: ProductMatchSuggestionStatus.ACCEPTED, experienceMasterId: master.id } });
      await this.audit.write(tx, { actor, action: 'EXPERIENCE_MATCH_ACCEPTED', entityType: 'ProductMatchSuggestion', entityId: id,
        afterState: { experienceMasterId: master.id, productIds: [source.id, candidate.id] }, metadata: matchAuditNames(source, candidate) });
      return master.id;
    });
    return this.detail(masterId);
  }
}
