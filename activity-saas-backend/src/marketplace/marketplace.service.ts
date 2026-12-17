import { publishedReviews } from '../vendor-reviews/published-reviews';
import { CommercialService } from "../commercial/commercial.service";
import { availableProductAddOns } from '../common/product-add-ons';
import { ageAssignedTicketBands } from "../common/vendor-editor-rules";
import { guestEligibilityOf } from "../common/guest-eligibility";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { FilePurpose, FileVisibility, ProductRevisionStatus, ProductStatus, RatePlanStatus, TenantKind, VariantStatus } from '@prisma/client';
import { AuthUser } from '../common/auth.types';
import { EligibilityService } from '../eligibility/eligibility.service';
import { MarketplaceProductViewDto, MarketplaceSearchDto } from '../eligibility/eligibility.dto';
import { PrismaService } from '../prisma/prisma.service';
import { MarketplaceRankingService } from './marketplace-ranking.service';
import { DemandObservationService } from '../demand/demand-observation.service';
import { ChannelEligibilityService } from '../distribution/channel-eligibility.service';
import { channelPublishedCapacity } from '../distribution/distribution-math';
import { BuyBoxService } from '../buy-box/buy-box.service';
import { PublicEntity, publicIdentifierMap } from '../common/public-identifiers';
import { minimumComparableVendorCost, quotedVendorCost, scoreSelectionOffer, selectionQualitySignals, shouldApplySupplierAllocation } from '../experience-matching/selection-scoring';
import { tiedVendors, usesDailyBookingTieBreak, vendorBookingsToday } from '../experience-matching/selection-booking-ties';
import { referenceVendorMetrics } from '../experience-matching/reference-selection-metrics';
import { getQaOnlyEligibilityOverridesForAgent } from '../qa/qa-only-eligibility';

type SearchOptions = { productId?: string; includeSelectionVendorCost?: boolean };

@Injectable()
export class MarketplaceService {
  constructor(private readonly prisma: PrismaService, private readonly eligibility: EligibilityService, private readonly ranking: MarketplaceRankingService, @Optional() private readonly buyBox: BuyBoxService = null as any, private readonly observations: DemandObservationService = null as any, @Optional() private readonly channelEligibility?: ChannelEligibilityService, @Optional() private readonly commercial?: CommercialService) {}

  private async attachListingSummaries(products: any[]) {
    if (!products.length || !this.commercial) return;
    const now = new Date();
    const variants = await this.prisma.productVariant.findMany({
      where: { productId: { in: products.map(product => product.id) }, status: 'ACTIVE', archivedAt: null,
        revision: { status: 'PUBLISHED' } },
      select: { id: true, productId: true, revisionId: true, durationMinutes: true, ratePlans: {
        where: { status: 'ACTIVE', validTo: { gt: now } },
        include: { commercialVersions: { where: { status: 'ACTIVE', OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] },
          orderBy: { effectiveFrom: 'asc' }, take: 1, include: { travellerPrices: true } } },
      } },
    });
    await Promise.all(products.map(async product => {
      const options = variants.filter(variant => variant.productId === product.id &&
        (!product._listingRevisionId || variant.revisionId === product._listingRevisionId));
      const durations = options.flatMap(option => option.durationMinutes ? [option.durationMinutes] : []);
      product.startingPrices = await this.commercial!.listingPrices(options, product.guestEligibility?.minAge);
      product.minDurationMinutes = durations.length ? Math.min(...durations) : null;
      product.maxDurationMinutes = durations.length ? Math.max(...durations) : null;
      delete product._listingRevisionId;
    }));
  }

  private validatePriceCurrency(dto: MarketplaceSearchDto) {
    if ((dto.priceMin != null || dto.priceMax != null) && !dto.currency) throw new BadRequestException('MARKETPLACE_PRICE_CURRENCY_REQUIRED');
  }

  private async assertApprovedAgent(user: AuthUser) {
    if (user.role !== 'TRAVEL_AGENT' || !user.tenantId) throw new ForbiddenException('An authenticated Travel Agent is required');
    const tenant: any = await this.prisma.tenant.findUnique({ where: { id: user.tenantId }, include: { agentProfile: true } });
    if (!tenant || tenant.kind !== TenantKind.TRAVEL_AGENT || tenant.agentProfile?.verificationStatus !== 'APPROVED') throw new ForbiddenException('Travel Agent approval is required for marketplace access');
    return user.tenantId;
  }

  private safeMedia(media: any) {
    if (!media || (media.fileAssetId && (!media.fileAsset || media.fileAsset.archivedAt || media.fileAsset.visibility !== FileVisibility.PUBLIC || media.fileAsset.purpose !== FilePurpose.PRODUCT_MEDIA))) return null;
    const url = media.externalUrl ?? (media.fileAssetId ? `/api/files/public/${media.fileAssetId}/content` : null);
    return url ? { id: media.id, kind: media.kind, description: media.description, rank: media.rank, url,
      ...(media.sourceType === 'AI_GENERATED' ? { aiGenerated: true } : {}) } : null;
  }

  private searchable(plan: any, query?: string) {
    if (!query?.trim()) return true;
    const q = query.trim().toLowerCase(); const revision = plan.variant.product.currentRevision; const fields = [revision.productName, revision.shortDescription, plan.variant.product.productCode, revision.type, revision.subType, revision.subCategory, revision.cityName, revision.stateName, revision.countryName, plan.variant.name, plan.variant.description].filter(Boolean).map((value) => String(value).toLowerCase());
    return fields.some((field) => field.includes(q));
  }

  private safeVariant(variant: any) {
    return { id: variant.id, variantCode: variant.variantCode, name: variant.name, description: variant.description, durationMinutes: variant.durationMinutes, privateShared: variant.privateShared, pickupIncluded: variant.pickupIncluded, pickupType: variant.pickupType, pickupInput: variant.pickupInput, pickupTimings: variant.pickupTimings, dropoffIncluded: variant.dropoffIncluded, dropoffTimings: variant.dropoffTimings, mealIncluded: variant.mealIncluded, mealType: variant.mealType, menu: variant.menu, pointsOfInterest: variant.pointsOfInterest, inclusions: variant.inclusions, exclusions: variant.exclusions, suitableFor: variant.suitableFor };
  }

  private async findEligibleOffers(agentTenantId: string, dto: MarketplaceSearchDto | MarketplaceProductViewDto, options: SearchOptions = {}) {
    const parsedDate = dto.openDated ? new Date() : new Date(dto.serviceDate); const serviceDate = new Date(Date.UTC(parsedDate.getUTCFullYear(), parsedDate.getUTCMonth(), parsedDate.getUTCDate()));
    const s: any = dto; const revisionWhere: any = { status: ProductRevisionStatus.PUBLISHED }; const variantWhere: any = { status: VariantStatus.ACTIVE, archivedAt: null, revision: { status: ProductRevisionStatus.PUBLISHED } };
    if (!options.productId) this.validatePriceCurrency(dto as MarketplaceSearchDto);
    if (s.durationMin != null && s.durationMax != null && s.durationMin > s.durationMax) throw new BadRequestException('durationMin must be less than or equal to durationMax');
    if (s.priceMin != null && s.priceMax != null && s.priceMin > s.priceMax) throw new BadRequestException('priceMin must be less than or equal to priceMax');
    if (options.productId) revisionWhere.productId = options.productId;
    if ('destination' in s && s.destination) revisionWhere.AND = [{ OR: [{ cityName: { contains: s.destination, mode: 'insensitive' } }, { stateName: { contains: s.destination, mode: 'insensitive' } }, { countryName: { contains: s.destination, mode: 'insensitive' } }] }];
    if ('category' in s && s.category) (revisionWhere.AND ??= []).push({ OR: [{ type: s.category }, { subType: s.category }, { subCategory: s.category }] });
    if ('durationMin' in s && (s.durationMin != null || s.durationMax != null)) variantWhere.durationMinutes = { ...(s.durationMin != null ? { gte: s.durationMin } : {}), ...(s.durationMax != null ? { lte: s.durationMax } : {}) };
    if ('privateShared' in s && s.privateShared) variantWhere.privateShared = { equals: s.privateShared, mode: 'insensitive' };
    if ('pickupIncluded' in s && s.pickupIncluded !== undefined) variantWhere.pickupIncluded = s.pickupIncluded;
    const qaOverrides = await getQaOnlyEligibilityOverridesForAgent(this.prisma, agentTenantId);
    const qaProductIds = qaOverrides.map((override) => override.productId);
    const qaRatePlanIds = qaProductIds.length ? (await this.prisma.ratePlan.findMany({ where: { variant: { productId: { in: qaProductIds } } }, select: { id: true } })).map((plan) => plan.id) : [];
    const channelMappingFilter: any = { some: { channel: { code: 'VOYA_AGENT', active: true }, OR: [{ status: 'ACTIVE', enabled: true }, ...(qaRatePlanIds.length ? [{ status: 'DRAFT', enabled: true, ratePlanId: { in: qaRatePlanIds } }] : [])] } };
    const productFilter: any = { outlet: { status: 'ACTIVE' }, ...(options.productId ? { id: options.productId } : {}), OR: [{ status: ProductStatus.LIVE, isTestData: false }, ...(qaProductIds.length ? [{ id: { in: qaProductIds }, status: ProductStatus.SUSPENDED }] : [])], currentRevision: revisionWhere, tenant: { kind: TenantKind.VENDOR, vendorProfile: { verificationStatus: 'VERIFIED' } } };
    const where: any = { status: RatePlanStatus.ACTIVE, ...(!dto.openDated ? { validFrom: { lte: serviceDate }, validTo: { gt: serviceDate } } : { commercialVersions: { some: { status: 'ACTIVE', sourcePayload: { path: ['availabilityBookingType'], equals: 'OPEN' } } } }), channelMappings: channelMappingFilter, variant: { ...variantWhere, product: productFilter }, scheduleMappings: { some: { active: true, scheduleTemplate: { status: 'ACTIVE', ...(dto.openDated ? { operatingModel: 'ALL_DAY' } : { effectiveFrom: { lte: serviceDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: serviceDate } }], sessions: { some: { serviceDate, status: 'OPEN', archivedAt: null } } }) } } } };
    const include = { travellerRules: true, channelMappings: { where: { status: 'ACTIVE', enabled: true, channel: { code: 'VOYA_AGENT', active: true } }, include: { channel: true, inventoryRule: true } }, variant: { include: { ticketTypes: true, product: { include: { experienceMaster: { include: { placements: true, buyBox: { include: { offers: { include: { bids: { where: { status: 'ACTIVE' }, orderBy: { submittedAt: 'desc' } } } } } } } }, currentRevision: { include: { media: { where: { archivedAt: null }, include: { fileAsset: { select: { id: true, visibility: true, purpose: true, archivedAt: true } } }, orderBy: { rank: 'asc' } } } } } } } }, scheduleMappings: { where: { active: true }, include: { scheduleTemplate: { include: { sessions: { where: { serviceDate, status: 'OPEN', archivedAt: null } } } } } } };
    const plans: any[] = []; const pageSize = 100; let cursor: string | undefined;
    do {
      const page: any[] = await this.prisma.ratePlan.findMany({ where, include, orderBy: { id: 'asc' }, take: pageSize, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) } as any);
      plans.push(...page);
      cursor = page.length === pageSize ? page[page.length - 1]?.id : undefined;
      if (!page.length) break;
    } while (cursor);
    const [productPublicCodes, ratePlanPublicCodes] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.PRODUCT, plans.map((plan: any) => plan.variant.product.id)),
      publicIdentifierMap(this.prisma, PublicEntity.RATE_PLAN, plans.map((plan: any) => plan.id)),
    ]);
    const offers: any[] = []; const eligibleBeforePrice: any[] = []; const eligibilityFailureCounts: Record<string, number> = {}; const soldOutSessionIds = new Set<string>();
    const priceValues = new Map<string, number[]>();
    const countFailure = (code?: string) => { if (code) eligibilityFailureCounts[code] = (eligibilityFailureCounts[code] ?? 0) + 1; };
    for (const plan of plans) {
      if (!this.searchable(plan, 'query' in s ? s.query : undefined)) continue;
      const currentRevision = plan.variant.product.currentRevision;
      if (s.subType && String(currentRevision.subType ?? '').toLowerCase() !== String(s.subType).toLowerCase()) continue;
      if ('childSuitable' in s && s.childSuitable === true && !plan.travellerRules.some((rule: any) => rule.type === 'CHILD' && rule.maxCount >= 1)) continue;
      const sessions = dto.openDated
        ? [{ id: undefined, serviceDate: null, scheduleTimezone: null }]
        : plan.scheduleMappings.flatMap((mapping: any) => mapping.scheduleTemplate.sessions.map((session: any) =>
            ({ ...session, scheduleTimezone: mapping.scheduleTemplate.timezone })));
      for (const session of sessions) {
        const eligibilityInput = { agentTenantId, ratePlanId: plan.id, sessionId: session.id, openDated: dto.openDated ?? false, travellers: s.travellers as any, units: s.units, channelCode: 'VOYA_AGENT' };
        const result = options.includeSelectionVendorCost
          ? await this.eligibility.evaluate(eligibilityInput, { includeSelectionVendorCost: true })
          : await this.eligibility.evaluate(eligibilityInput);
        if (!result.eligible) { for (const gate of (result.gates ?? []).filter((entry) => entry.status === 'FAIL')) { countFailure(gate.code); if (gate.code === 'INSUFFICIENT_INVENTORY') soldOutSessionIds.add(session.id); } continue; }
        let exposedInventory = result.inventory;
        if (this.channelEligibility) {
          const channelResult = await this.channelEligibility.evaluate({ channelCode: 'VOYA_AGENT', productId: plan.variant.product.id, variantId: plan.variant.id, ratePlanId: plan.id, serviceDate: session.serviceDate ?? undefined, currency: (result.commercial as any)?.currency, units: s.units, agentTenantId });
          if (!channelResult.eligible) {
            for (const gate of (channelResult.gates ?? []).filter((entry: any) => entry.status === 'FAIL')) countFailure(gate.code);
            continue;
          }
          if (!dto.openDated) {
          const channelMapping = plan.channelMappings?.[0];
          const inventoryRule = channelMapping?.inventoryRule;
          const available = Number((result.inventory as any)?.availableCapacity ?? 0);
          const publishedAvailable = channelPublishedCapacity(available, inventoryRule?.capacityBuffer ?? 0, inventoryRule?.maxPublishedCapacity ?? undefined);
          if (publishedAvailable < (result.capacityConsumption ?? 1)) {
            countFailure('INSUFFICIENT_INVENTORY');
            soldOutSessionIds.add(session.id);
            continue;
          }
          exposedInventory = { ...(result.inventory ?? {}), availableCapacity: publishedAvailable, channelExposureMode: inventoryRule?.exposureMode };
          }
        }
        const revision = plan.variant.product.currentRevision; const finalAmount = Number((result.commercial as any)?.finalAmount);
        if ('bookingMode' in s && s.bookingMode && result.bookingMode !== s.bookingMode) continue;
        if ('minRating' in s && s.minRating != null && Number(revision.starRating ?? 0) < s.minRating) continue;
        const coverMedia = revision.media
          .filter((item: any) => item.kind === 'IMAGE' && item.sourceType !== 'AI_GENERATED')
          .map((item: any) => this.safeMedia(item))
          .find(Boolean) ?? null;
        const adminMetadata = revision.sourcePayload && typeof revision.sourcePayload === 'object' ? (revision.sourcePayload as any).admin : null;
        const item: any = { product: { id: plan.variant.product.id, productCode: plan.variant.product.productCode, publicCode: productPublicCodes.get(plan.variant.product.id) || null, name: revision.productName, guestEligibility: guestEligibilityOf(revision.sourcePayload), _listingRevisionId: revision.id, shortDescription: revision.shortDescription, destination: { city: revision.cityName, state: revision.stateName, country: revision.countryName }, starRating: revision.starRating?.toString() ?? null, coverMedia, experienceMaster: plan.variant.product.experienceMaster ? { id: plan.variant.product.experienceMaster.id, canonicalName: plan.variant.product.experienceMaster.canonicalName, displayMode: plan.variant.product.experienceMaster.displayMode, selectionPolicy: plan.variant.product.experienceMaster.selectionPolicy, placements: plan.variant.product.experienceMaster.placements } : null }, variant: this.safeVariant(plan.variant), offer: { ratePlanId: plan.id, ticketAgeBands: ageAssignedTicketBands(plan), ratePlanCode: plan.ratePlanCode, publicCode: ratePlanPublicCodes.get(plan.id) || null, name: plan.name, sessionId: session.id, serviceDate: session.serviceDate, localStartTime: session.localStartTime, localEndTime: session.localEndTime, timezone: session.scheduleTimezone, openDated: dto.openDated === true, openDatedValidityDays: (result.commercial as any)?.openDatedValidityDays, startsAt: session.startsAt, bookingMode: result.bookingMode, quoteFingerprint: (result.commercial as any)?.quoteFingerprint ?? null, price: result.commercial ? { currency: (result.commercial as any).currency, finalAmount: (result.commercial as any).finalAmount, ticketMrp: (result.commercial as any).ticketMrp, tax: (result.commercial as any).tax, promotion: (result.commercial as any).promotion } : null, availability: exposedInventory, evaluatedAt: result.evaluatedAt }, _supplierId: plan.variant.product.tenant?.id ?? plan.variant.product.id, _commissionBoostPoints: result.commissionBoostPoints, _commissionScore: Number((result as any).selectionMetrics?.netMarginAmount ?? 0), _adminRankingBoost: ['PLUS_ONE', 'PLUS_TWO'].includes(adminMetadata?.rankingBoost) ? adminMetadata.rankingBoost : 'NONE' };
        if (qaProductIds.includes(plan.variant.product.id)) { item.product.qaOnlyTestFixture = true; item.product.insuranceDocumentStatus = 'UNVERIFIED_TEST_FIXTURE'; item.offer.qaOnlyTestFixture = true; }
        item._connectionType = revision.voucherCodeSource ?? null;
        item._vendorCost = quotedVendorCost(result.selectionMetrics?.vendorPayable);
        const offerCurrency = String((result.commercial as any)?.currency ?? '').toUpperCase();
        if (Number.isFinite(finalAmount) && offerCurrency) { const values = priceValues.get(offerCurrency) ?? []; values.push(finalAmount); priceValues.set(offerCurrency, values); }
        eligibleBeforePrice.push(item);
      }
    }
    const percentile = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); if (!sorted.length) return null; const middle = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2; };
    const priceSummary = Object.fromEntries([...priceValues.entries()].map(([currency, values]) => [currency, { offerCount: values.length, minimum: Math.min(...values), maximum: Math.max(...values), median: percentile(values) }]));
    const filtered = eligibleBeforePrice.filter((item) => {
      const amount = Number(item.offer.price?.finalAmount); const offerCurrency = String(item.offer.price?.currency ?? '').toUpperCase();
      if ((s.priceMin != null || s.priceMax != null) && offerCurrency !== String(s.currency).toUpperCase()) return false;
      if (s.priceMin != null && (!Number.isFinite(amount) || amount < s.priceMin)) return false;
      if (s.priceMax != null && (!Number.isFinite(amount) || amount > s.priceMax)) return false;
      return true;
    });
    const globalRanking = filtered.length ? await this.prisma.experienceSelectionRuleSet?.findUnique?.({
      where: { scope: 'GLOBAL', status: 'LIVE' }, select: { commissionRankWeightPercent: true },
    }) : null;
    for (const item of filtered) {
      item._ranking = this.ranking.score(item, s, globalRanking?.commissionRankWeightPercent ?? undefined);
      item.matchReasons = item._ranking.matchReasons;
      offers.push(item);
    }
    const requestedCurrency = String(s.currency ?? '').toUpperCase(); const requestedValues = priceValues.get(requestedCurrency) ?? [];
    const priceCeilingMiss = s.priceMax != null && eligibleBeforePrice.length > 0 && filtered.length === 0 && requestedValues.length > 0 && Math.min(...requestedValues) > s.priceMax;
    return { serviceDate: dto.serviceDate, offers, diagnostics: { candidateRatePlanCount: plans.length, candidateSessionCount: plans.reduce((sum, plan) => sum + plan.scheduleMappings.reduce((inner: number, mapping: any) => inner + mapping.scheduleTemplate.sessions.length, 0), 0), eligibleOfferCountBeforePrice: eligibleBeforePrice.length, resultProductCount: new Set(offers.map((item) => item.product.id)).size, resultOfferCount: offers.length, eligibilityFailureCounts, soldOutSessionIds: [...soldOutSessionIds], priceDiagnostics: { byCurrency: priceSummary, priceCeilingMiss } } };
  }

  private async collapseLinkedOffers(items: any[], selectionRules?: any, lockedSelections = new Map<string, any>()) {
    const now = new Date();
    const activeRules = selectionRules?.status === 'LIVE' ? selectionRules : null;
    const usesReferenceFactors = activeRules?.factorBasis === 'ACCEPTANCE_AND_LIVE_SLOT';
    const scoredVendorIds: string[] = activeRules
      ? [...new Set(items.filter((item) => item.product.experienceMaster && item.product.experienceMaster.displayMode !== 'ALL_OFFERS').map((item) => item._supplierId).filter(Boolean))]
      : [];
    const qualityRows = !usesReferenceFactors && scoredVendorIds.length && (this.prisma as any).supplierQualitySnapshot?.findFirst
      ? await Promise.all(scoredVendorIds.map((vendorTenantId) =>
          (this.prisma as any).supplierQualitySnapshot.findFirst({
            where: { vendorTenantId }, orderBy: { generatedAt: 'desc' }, include: { metricSnapshots: true },
          }),
        ))
      : [];
    const qualityByVendor = new Map(qualityRows.filter(Boolean).map((row: any) => [row.vendorTenantId, selectionQualitySignals(row.metricSnapshots ?? [])]));
    if (usesReferenceFactors) {
      for (const [id, metrics] of await referenceVendorMetrics(this.prisma, scoredVendorIds, now)) {
        qualityByVendor.set(id, { rating: metrics.rating, reliability: metrics.acceptance });
      }
    }
    const groups = new Map<string, any[]>();
    for (const item of items) { const master = item.product.experienceMaster; const key = master?.id ?? item.product.id; const group = groups.get(key) ?? []; group.push(item); groups.set(key, group); }
    const tiedVendorIds = new Set<string>();
    const rankedGroups = [...groups.values()].map(group => {
      const master = group[0].product.experienceMaster;
      const buyBoxPolicy = this.buyBox?.selectionPolicy(master);
      const showAll = this.buyBox?.shouldShowAll(master) ?? (master?.displayMode === 'ALL_OFFERS');
      const placementPriority = (item: any) => master?.placements?.find((placement: any) => placement.productId === item.product.id)?.priority ?? 0;
      const scores = new Map<any, number>();
      const ranking = { master, group, buyBoxPolicy, showAll, placementPriority, scores, dailyTieBreak: false, comparableVendorCost: true };
      if (!activeRules || !master || showAll) return ranking;
      const minimumPrice = Math.min(...group.map((item: any) => Number(item.offer.price?.finalAmount)).filter((value: number) => Number.isFinite(value) && value > 0), Number.POSITIVE_INFINITY);
      const maximumMargin = Math.max(...group.map((item: any) => Number(item._commissionScore)).filter((value: number) => Number.isFinite(value) && value > 0), 0);
      const maximumContractPriority = Math.max(...group.map(placementPriority), 0);
      const usesVendorCost = activeRules.objective === 'LOWEST_VENDOR_COST' && master.selectionPolicy !== 'ADMIN_SELECTED';
      const minimumVendorCost = usesVendorCost
        ? minimumComparableVendorCost(group.map(item => ({ vendorCost: item._vendorCost, currency: item.offer.price?.currency })))
        : undefined;
      if (usesVendorCost) ranking.comparableVendorCost = minimumVendorCost !== undefined;
      for (const item of group) {
        const amount = Number(item.offer.price?.finalAmount);
        scores.set(item, scoreSelectionOffer({
          price: Number.isFinite(amount) ? amount : 0,
          minimumPrice: Number.isFinite(minimumPrice) ? minimumPrice : 0,
          margin: Number(item._commissionScore ?? 0),
          maximumMargin,
          vendorCost: item._vendorCost,
          minimumVendorCost,
          ...qualityByVendor.get(item._supplierId),
          connectionType: item._connectionType,
          hasLiveSlot: Number(item.offer.availability?.availableCapacity ?? 0) > 0,
          contractPriority: placementPriority(item),
          maximumContractPriority,
        }, activeRules));
      }
      ranking.dailyTieBreak = usesDailyBookingTieBreak(activeRules.allocation, master.selectionPolicy, buyBoxPolicy);
      if (ranking.dailyTieBreak) {
        for (const vendorId of tiedVendors(group.map(item => ({ score: scores.get(item)!, vendorId: item._supplierId })))) tiedVendorIds.add(vendorId);
      }
      return ranking;
    });
    const bookingCountsToday = await vendorBookingsToday(this.prisma, tiedVendorIds, now);
    const output: any[] = [];
    for (const { master, group, buyBoxPolicy, showAll, placementPriority, scores, dailyTieBreak, comparableVendorCost } of rankedGroups) {
      const buyBoxSorted = (items: any[]) => [...items].sort((a, b) => { const bidA = this.buyBox?.activeBidAmount(master, a.product.id) ?? -1; const bidB = this.buyBox?.activeBidAmount(master, b.product.id) ?? -1; return bidB - bidA || Number(a.offer.price?.finalAmount ?? Number.POSITIVE_INFINITY) - Number(b.offer.price?.finalAmount ?? Number.POSITIVE_INFINITY); });
      if (!master || showAll) { output.push(...(buyBoxPolicy === 'HIGHEST_BID' ? buyBoxSorted(group) : group)); continue; }
      const weightedScore = (item: any) => scores.get(item) ?? 0;
      const ordered = [...group].sort((a, b) => {
        if (master.selectionPolicy === 'ADMIN_SELECTED' && placementPriority(a) !== placementPriority(b)) return placementPriority(b) - placementPriority(a);
        if (buyBoxPolicy === 'HIGHEST_BID') { const bidA = this.buyBox?.activeBidAmount(master, a.product.id) ?? -1; const bidB = this.buyBox?.activeBidAmount(master, b.product.id) ?? -1; if (bidA !== bidB) return bidB - bidA; }
        if (activeRules && master.selectionPolicy !== 'ADMIN_SELECTED') { const scoreA = weightedScore(a); const scoreB = weightedScore(b); if (scoreA !== scoreB) return scoreB - scoreA; }
        if (dailyTieBreak) {
          const byBookings = (bookingCountsToday.get(a._supplierId) ?? 0) - (bookingCountsToday.get(b._supplierId) ?? 0);
          if (byBookings) return byBookings;
        }
        if (comparableVendorCost && master.selectionPolicy === 'HIGHEST_COMMISSION' && a._commissionScore !== b._commissionScore) return b._commissionScore - a._commissionScore;
        if (master.selectionPolicy === 'BALANCED' && a._ranking.score !== b._ranking.score) return b._ranking.score - a._ranking.score;
        return comparableVendorCost
          ? Number(a.offer.price?.finalAmount ?? Number.POSITIVE_INFINITY) - Number(b.offer.price?.finalAmount ?? Number.POSITIVE_INFINITY)
          : 0;
      });
      const searchLock = lockedSelections.get(master.id);
      const lockedOffer = searchLock ? ordered.find((item: any) => item.product.id === searchLock.productId && item.offer.ratePlanId === searchLock.ratePlanId && item.offer.sessionId === searchLock.sessionId) : undefined;
      const activePin = master.placements?.find((placement: any) => placement.pinnedById && (!placement.pinnedUntil || new Date(placement.pinnedUntil) > new Date()));
      const pinnedOffer = activePin ? ordered.find((item: any) => item.product.id === activePin.productId) : undefined;
      let selected = lockedOffer ?? pinnedOffer ?? ordered[0];
      const scoreRanked = [...ordered].sort((left, right) => weightedScore(right) - weightedScore(left));
      if (!lockedOffer && !pinnedOffer && shouldApplySupplierAllocation(activeRules?.allocation, scoreRanked.map(weightedScore))) {
        const productIds = [...new Set(group.flatMap((item: any) => [item.product.id, ...(item.product.experienceMaster?.placements ?? []).map((placement: any) => placement.productId)]))];
        const bookingCounts = typeof (this.prisma as any).booking?.groupBy === 'function'
          ? await (this.prisma as any).booking.groupBy({ by: ['vendorTenantId'], where: { recordType: 'CANONICAL', productId: { in: productIds } }, _count: { _all: true } })
          : [];
        const allocations = new Map<string, number>(bookingCounts.map((row: any) => [row.vendorTenantId, Number(row._count?._all ?? 0)]));
        const suppliers = [...new Set(ordered.map((item: any) => item._supplierId))].sort((left: string, right: string) => {
          const priority = (supplierId: string) => Math.max(0, ...group.filter((item: any) => item._supplierId === supplierId).map((item: any) => Math.max(0, ...(item.product.experienceMaster?.placements ?? []).filter((placement: any) => group.some((candidate: any) => candidate.product.id === placement.productId && candidate._supplierId === supplierId)).map((placement: any) => Number(placement.priority) || 0))));
          return priority(right) - priority(left) || left.localeCompare(right);
        });
        if (activeRules.allocation === 'ROUND_ROBIN') {
          const nextSupplier = suppliers.reduce((best: string, supplier: string) => (allocations.get(supplier) ?? 0) < (allocations.get(best) ?? 0) ? supplier : best, suppliers[0]);
          selected = ordered.find((item: any) => item._supplierId === nextSupplier) ?? selected;
        } else if (suppliers.length > 1) {
          const totalAssigned = bookingCounts.reduce((sum: number, row: any) => sum + Number(row._count?._all ?? 0), 0);
          const slot = totalAssigned % 10;
          if (slot >= 7) {
          const alternatives = suppliers.slice(1);
            const nextSupplier = alternatives[(slot - 7) % alternatives.length];
            selected = ordered.find((item: any) => item._supplierId === nextSupplier) ?? selected;
          }
        }
      }
      output.push({
        ...selected,
        selection: {
          experienceMasterId: master.id,
          ruleSetId: activeRules?.id ?? null,
          ruleScope: activeRules?.scope ?? null,
          allocation: activeRules?.allocation ?? 'WINNER_TAKES_ALL',
          autoFailover: activeRules?.autoFailover ?? false,
          absorbPriceGap: activeRules?.absorbPriceGap ?? 'NEVER',
          lockMinutes: activeRules?.lockMinutes ?? null,
          pin: activePin ? { productId: activePin.productId, pinnedUntil: activePin.pinnedUntil, applied: Boolean(pinnedOffer) } : null,
          searchSelectionLocked: Boolean(lockedOffer),
          winner: { productId: selected.product.id, ratePlanId: selected.offer.ratePlanId, sessionId: selected.offer.sessionId },
          fallbackOffers: ordered.filter((item: any) => item !== selected).map((item: any) => ({ productId: item.product.id, ratePlanId: item.offer.ratePlanId, sessionId: item.offer.sessionId })),
        },
      });
    }
    return output;
  }

  async search(user: AuthUser, dto: MarketplaceSearchDto) {
    const agentTenantId = await this.assertApprovedAgent(user);
    const selectionRules = await this.prisma.experienceSelectionRuleSet?.findFirst?.({ where: { scope: { in: ['VOYA_AGENT', 'GLOBAL'] }, status: 'LIVE' }, orderBy: { scope: 'desc' } });
    const result = await this.findEligibleOffers(agentTenantId, dto, {
      includeSelectionVendorCost: !dto.openDated && selectionRules?.objective === 'LOWEST_VENDOR_COST',
    });
    const masterIds = [...new Set(result.offers.map((item: any) => item.product.experienceMaster?.id).filter(Boolean))];
    const existingLocks: any[] = dto.searchAttemptId && this.prisma.experienceSelectionLock?.findMany ? await this.prisma.experienceSelectionLock.findMany({ where: { agentTenantId, searchAttemptId: dto.searchAttemptId, experienceMasterId: { in: masterIds }, expiresAt: { gt: new Date() }, consumedAt: null } }) : [];
    const lockedSelections = new Map(existingLocks.map((lock) => [lock.experienceMasterId, lock]));
    const ranked = this.ranking.sort(result.offers, dto.sort);
    const sorted = dto.openDated ? ranked : await this.collapseLinkedOffers(ranked, selectionRules, lockedSelections);
    if (!dto.openDated && dto.searchAttemptId && this.prisma.experienceSelectionLock?.upsert) {
      for (const item of sorted) {
        if (!item.selection?.experienceMasterId) continue;
        const lockMinutes = Number(item.selection.lockMinutes) || 15;
        const priorLock = lockedSelections.get(item.selection.experienceMasterId);
        const changedWinner = priorLock && (priorLock.productId !== item.product.id || priorLock.ratePlanId !== item.offer.ratePlanId || priorLock.sessionId !== item.offer.sessionId);
        const lock = await this.prisma.experienceSelectionLock.upsert({
          where: { agentTenantId_searchAttemptId_experienceMasterId: { agentTenantId, searchAttemptId: dto.searchAttemptId, experienceMasterId: item.selection.experienceMasterId } },
          create: { agentTenantId, searchAttemptId: dto.searchAttemptId, experienceMasterId: item.selection.experienceMasterId, productId: item.product.id, ratePlanId: item.offer.ratePlanId, sessionId: item.offer.sessionId, expiresAt: new Date(Date.now() + lockMinutes * 60_000) },
          update: changedWinner ? { productId: item.product.id, ratePlanId: item.offer.ratePlanId, sessionId: item.offer.sessionId } : {},
        });
        item.selection.searchAttemptId = dto.searchAttemptId;
        item.selection.lockedUntil = lock.expiresAt;
        item.selection.searchSelectionLocked = lock.productId === item.product.id && lock.ratePlanId === item.offer.ratePlanId && lock.sessionId === item.offer.sessionId;
      }
    }
    const grouped = new Map<string, any>();
    for (const item of sorted) { let product = grouped.get(item.product.id); if (!product) { product = { ...item.product, variants: [] }; delete product.experienceMaster; grouped.set(item.product.id, product); } let variant = product.variants.find((entry: any) => entry.id === item.variant.id); if (!variant) { variant = { ...item.variant, offers: [] }; grouped.get(item.product.id).variants.push(variant); } variant.offers.push({ ...item.offer, matchReasons: item.matchReasons, selection: item.selection ?? null }); }
    const response = { serviceDate: dto.serviceDate, evaluatedAt: new Date().toISOString(), count: grouped.size, products: [...grouped.values()].slice(0, dto.limit ?? 50) };
    await this.attachListingSummaries(response.products);
    if (!dto.openDated && this.observations) await this.observations.record(user, dto, { ...result.diagnostics, resultProductCount: response.count, resultOfferCount: response.products.reduce((sum, product) => sum + product.variants.reduce((inner: number, variant: any) => inner + variant.offers.length, 0), 0) });
    return response;
  }

  async currencies() {
    const versions = await this.prisma.ratePlanCommercialVersion.findMany({ where: { status: 'ACTIVE' }, distinct: ['currency'], select: { currency: true }, orderBy: { currency: 'asc' } });
    return versions.map((version) => version.currency.toUpperCase());
  }

  async productView(user: AuthUser, productId: string, dto: MarketplaceProductViewDto) {
    const agentTenantId = await this.assertApprovedAgent(user); const result = await this.findEligibleOffers(agentTenantId, dto, { productId });
    if (!result.offers.length) throw new NotFoundException('Product has no eligible marketplace offer for this context');
    const qaOverrides = await getQaOnlyEligibilityOverridesForAgent(this.prisma, agentTenantId);
    const qaOnlyTestFixture = qaOverrides.some((override) => override.productId === productId);
    const source: any = await this.prisma.product.findFirst({ where: { id: productId, outlet: { status: 'ACTIVE' }, OR: [{ status: ProductStatus.LIVE, isTestData: false }, ...(qaOnlyTestFixture ? [{ status: ProductStatus.SUSPENDED }] : [])], currentRevision: { status: ProductRevisionStatus.PUBLISHED } }, include: { reviews: publishedReviews, currentRevision: { include: { media: { where: { archivedAt: null }, include: { fileAsset: { select: { id: true, visibility: true, purpose: true, archivedAt: true } } }, orderBy: { rank: 'asc' } } } } } });
    if (!source?.currentRevision) throw new NotFoundException('Published product not found');
    let selectedOffers = result.offers;
    let searchSelection: any = null;
    if (!dto.openDated && dto.searchAttemptId && source.experienceMasterId) {
      searchSelection = await this.prisma.experienceSelectionLock?.findFirst?.({ where: { agentTenantId, searchAttemptId: dto.searchAttemptId, experienceMasterId: source.experienceMasterId, productId: source.id, expiresAt: { gt: new Date() }, consumedAt: null } });
      if (!searchSelection) throw new BadRequestException('MARKETPLACE_SELECTION_LOCK_EXPIRED');
      selectedOffers = result.offers.filter((item: any) => item.offer.ratePlanId === searchSelection.ratePlanId && item.offer.sessionId === searchSelection.sessionId);
      if (!selectedOffers.length) throw new BadRequestException('MARKETPLACE_SELECTION_NO_LONGER_ELIGIBLE');
    }
    const selectionRules = await this.prisma.experienceSelectionRuleSet?.findFirst?.({ where: { scope: { in: ['VOYA_AGENT', 'GLOBAL'] }, status: 'LIVE' }, orderBy: { scope: 'desc' } }); const [publicProductCode] = await Promise.all([publicIdentifierMap(this.prisma, PublicEntity.PRODUCT, [source.id])]); const revision = source.currentRevision; const grouped = new Map<string, any>();
    for (const item of selectedOffers) { let variant = grouped.get(item.variant.id); if (!variant) { variant = { ...item.variant, offers: [] }; grouped.set(item.variant.id, variant); } variant.offers.push({ ...item.offer, selectionContext: !dto.openDated && source.experienceMasterId ? { experienceMasterId: source.experienceMasterId, ruleSetId: selectionRules?.id ?? null, ruleScope: selectionRules?.scope ?? null, allocation: selectionRules?.allocation ?? 'WINNER_TAKES_ALL', autoFailover: selectionRules?.autoFailover ?? false, absorbPriceGap: selectionRules?.absorbPriceGap ?? 'NEVER', lockMinutes: selectionRules?.lockMinutes ?? null, searchAttemptId: dto.searchAttemptId ?? null, lockedUntil: searchSelection?.expiresAt ?? null } : null }); }
    if (!qaOnlyTestFixture) {
      await this.prisma.productViewEvent.create({ data: { productId: source.id, vendorTenantId: source.tenantId, viewerTenantId: agentTenantId } });
    }
    const view = { reviews: qaOnlyTestFixture ? [] : source.reviews, availableAddOns: availableProductAddOns(revision.sourcePayload), _listingRevisionId: revision.id, id: source.id, productCode: source.productCode, publicCode: publicProductCode.get(source.id) || null, experienceMasterId: source.experienceMasterId || null, name: revision.productName, guestEligibility: guestEligibilityOf(revision.sourcePayload), description: revision.description, shortDescription: revision.shortDescription, highlights: revision.highlights, inclusions: revision.included?.length ? revision.included : [...new Set(selectedOffers.flatMap((item: any) => item.variant.inclusions ?? []))], exclusions: revision.notIncluded?.length ? revision.notIncluded : [...new Set(selectedOffers.flatMap((item: any) => item.variant.exclusions ?? []))], terms: revision.terms, importantInfo: revision.importantInfo, destination: { city: revision.cityName, state: revision.stateName, country: revision.countryName }, media: revision.media.map((item: any) => this.safeMedia(item)).filter(Boolean), variants: [...grouped.values()], ...(qaOnlyTestFixture ? { qaOnlyTestFixture: true, insuranceDocumentStatus: 'UNVERIFIED_TEST_FIXTURE' } : {}) };
    await this.attachListingSummaries([view]);
    return view;
  }
}
