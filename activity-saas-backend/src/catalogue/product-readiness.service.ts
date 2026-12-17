import { titleIssue, activityHighlightsIssue, summaryIssue, validMeetingPin } from '../common/single-product-qc';
import { normaliseRefundPolicy } from '../common/activity-refund-policy';
import { bulkRateHistory } from './bulk-rate-update';
import { verificationPending } from './listing-verification';
import { visitorCorrections, type VisitorIssue } from '../common/visitor-rates';
import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ProductRevisionStatus, ProductType, ScheduleStatus, SessionStatus, UserRole, VariantStatus } from '@prisma/client';
import { CommercialService } from '../commercial/commercial.service';
import { AuthUser } from '../common/auth.types';
import { requireTenant } from '../common/tenant';
import { PrismaService } from '../prisma/prisma.service';
import { ChannelDistributionReadinessService, ProductDistributionReadiness } from '../distribution/channel-distribution-readiness.service';
import { destinationIssue, durationReadiness } from '../common/product-entry-contract';
import { ProductDestinationsService } from './product-destinations.service';
import { openDatedLimit } from '../bookings/open-dated';

export type ReadinessSection = { ready: boolean; reasonCodes: string[]; details?: Record<string, unknown> };
export type ProductReadiness = {
  productId: string;
  revisionId: string | null;
  ready: boolean;
  sections: {
    basicInfo: ReadinessSection;
    experience: ReadinessSection;
    policies: ReadinessSection;
    voucher: ReadinessSection;
    options: ReadinessSection;
    rates: ReadinessSection;
    availability: ReadinessSection;
    mediaFulfilment: ReadinessSection;
    distribution: ReadinessSection;
  };
  reasonCodes: string[];
  distributionReady: boolean;
  distributionReasonCodes: string[];
  evaluatedAt: string;
};

const startOfToday = () => {
  const value = new Date();
  value.setHours(0, 0, 0, 0);
  return value;
};

@Injectable()
export class ProductReadinessService {
  constructor(private readonly prisma: PrismaService, private readonly commercial: CommercialService, @Optional() private readonly distributionReadiness?: ChannelDistributionReadinessService, @Optional() private readonly destinations?: ProductDestinationsService) {}

  async evaluate(user: AuthUser, productId: string, client: any = this.prisma): Promise<ProductReadiness> {
    const tenantId = user.role === UserRole.VENDOR ? requireTenant(user) : undefined;
    const product = await client.product.findFirst({
      where: { id: productId, ...(tenantId ? { tenantId } : { tenant: { kind: 'VENDOR' } }) },
      include: {
        revisions: {
          orderBy: { versionNumber: 'desc' },
          include: { media: { where: { archivedAt: null } }, fulfilmentPolicy: true, itineraryStops: { orderBy: { sequence: 'asc' } } },
        },
        variants: {
          where: { status: VariantStatus.ACTIVE, archivedAt: null },
          include: {
            ratePlans: {
              where: { status: 'ACTIVE' },
              include: {
                travellerRules: true,
                cancellationRules: true,
                commercialVersions: {
                  where: { status: { in: ['ACTIVE', 'DRAFT'] } },
                  orderBy: { versionNumber: 'desc' },
                  include: { travellerPrices: true },
                },
              },
            },
            schedules: {
              where: { status: ScheduleStatus.ACTIVE, archivedAt: null },
              include: {
                ratePlanMappings: { where: { active: true } },
                slotTemplates: { where: { active: true, archivedAt: null }, select: { id: true } },
                exceptions: { where: { archivedAt: null, type: 'BLACKOUT' }, select: { serviceDate: true } },
                sessions: {
                  where: { serviceDate: { gte: startOfToday() }, archivedAt: null, status: SessionStatus.OPEN },
                  include: { inventoryState: true },
                  orderBy: { serviceDate: 'asc' },
                  take: 30,
                },
              },
            },
          },
        },
      },
    });
    if (!product) throw new NotFoundException('Product not found');
    const commercialActor = tenantId ? user : { ...user, tenantId: product.tenantId };

    const revision = product.revisions.find((item: any) => item.status === ProductRevisionStatus.DRAFT || item.status === ProductRevisionStatus.UNDER_REVIEW) || product.revisions.find((item: any) => item.id === product.currentRevisionId) || product.revisions[0] || null;
    const section = (reasonCodes: string[], details?: Record<string, unknown>): ReadinessSection => ({ ready: reasonCodes.length === 0, reasonCodes, ...(details ? { details } : {}) });
    const strict = (revision?.sourcePayload as any)?.singleProductSpec === true &&
      ['DRAFT', 'UNDER_REVIEW'].includes(revision.status);
    const editorV2 = (revision?.sourcePayload as any)?.editorVersion === 2;
    const basicReasons: string[] = [];
    if (strict && titleIssue(revision.productName || '')) basicReasons.push('PRODUCT_TITLE_INVALID');
    if (strict && revision.category) {
      const tags = String(revision.subCategory || '').split(',').map(tag => tag.trim()).filter(Boolean);
      if (!tags.length || tags.length > 3 || new Set(tags).size !== tags.length)
        basicReasons.push('PRODUCT_SUBCATEGORIES_INVALID');
      else {
        const category = await client.activityCategory.findFirst({ where:{ code:revision.category, active:true },
          select:{subcategories:{where:{active:true},select:{code:true}}} });
        if (!category || tags.some((tag: string) => !category.subcategories.some((item: {code:string}) => item.code === tag)))
          basicReasons.push('PRODUCT_SUBCATEGORIES_INVALID');
      }
    }
    if (!revision?.productName?.trim()) basicReasons.push('PRODUCT_NAME_MISSING');
    if (!revision?.type) basicReasons.push('PRODUCT_TYPE_MISSING');
    if (!revision?.subType?.trim()) basicReasons.push('PRODUCT_SUBTYPE_MISSING');
    if (!revision?.category?.trim()) basicReasons.push('CATEGORY_MISSING');
    if (!revision?.cityName?.trim() || !revision?.stateName?.trim() || !revision?.countryName?.trim()) basicReasons.push('DESTINATION_MISSING');
    if (!revision?.meetingModel) basicReasons.push('MEETING_MODEL_MISSING');
    // Working submissions need complete content; published bookability is not changed by these new rules.
    if (revision && ['DRAFT', 'UNDER_REVIEW'].includes(revision.status)) {
      const durationProblem = durationReadiness(revision.durationValue, revision.durationUnit);
      if (!strict && durationProblem) basicReasons.push(durationProblem);
      if (this.destinations && destinationIssue({ country: revision.countryName || '', state: revision.stateName || '', city: revision.cityName || '' }, await this.destinations.list(client))) basicReasons.push('DESTINATION_INVALID');
    }

    const experienceReasons: string[] = [];
    if (revision && verificationPending(revision)) experienceReasons.push('AI_REVIEW_REQUIRED');
    if (strict && summaryIssue(revision.shortDescription || '')) experienceReasons.push('SHORT_SUMMARY_LENGTH');
    if (strict && (revision.description || '').trim().length < 100) experienceReasons.push('DESCRIPTION_LENGTH');
    if (strict && !editorV2 && ((revision.sourcePayload as any)?.meetingPinConfirmed !== true || !validMeetingPin(revision.lat, revision.lon)))
      experienceReasons.push('MEETING_PIN_REQUIRED');
    if (!revision?.shortDescription?.trim()) experienceReasons.push('SHORT_SUMMARY_MISSING');
    if (!revision?.description?.trim()) experienceReasons.push('EXPERIENCE_DESCRIPTION_MISSING');
    const highlights = Array.isArray(revision?.highlights) ? revision.highlights.filter((item: unknown) => String(item || '').trim()) : [];
    if (activityHighlightsIssue(highlights, revision?.subType, strict)) experienceReasons.push('HIGHLIGHTS_COUNT_INVALID');
    if (!Array.isArray(revision?.included) || !revision.included.some((item: unknown) => String(item || '').trim())) experienceReasons.push('INCLUDED_MISSING');
    if (!Array.isArray(revision?.notIncluded) || !revision.notIncluded.some((item: unknown) => String(item || '').trim())) experienceReasons.push('NOT_INCLUDED_MISSING');
    if (!editorV2 && revision?.meetingModel === 'FIXED_MEETING_POINT' && !revision.meetingPoint?.trim()) experienceReasons.push('MEETING_POINT_MISSING');
    if (!editorV2 && !revision?.endPoint?.trim()) experienceReasons.push('END_POINT_MISSING');
    const prototype = (revision?.sourcePayload as any)?.prototype;
    const followItinerary = revision?.followItinerary !== false && prototype?.followItinerary !== false;
    if (followItinerary && (revision?.itineraryStops?.length || 0) < (strict ? 2 : 1)) experienceReasons.push('ITINERARY_STOPS_MISSING');
    if (strict && followItinerary && revision?.itineraryStops?.some((stop: any) => !Number.isInteger(stop.stayDurationMinutes) || stop.stayDurationMinutes < 1))
      experienceReasons.push('ITINERARY_STOP_TIMES_REQUIRED');
    if (followItinerary && (revision as any).itineraryStops?.some((stop: any) => !String(stop.stopName || '').trim())) experienceReasons.push('ITINERARY_STOP_NAME_MISSING');

    const policiesReasons: string[] = [];
    if (!revision?.cancellationPreset?.trim() && !prototype?.cancellationPreset) policiesReasons.push('CANCELLATION_POLICY_MISSING');
    const voucherReasons: string[] = [];
    if (!revision?.voucherCodeSource && !prototype?.voucherCodeSource) voucherReasons.push('VOUCHER_CONFIGURATION_MISSING');
    if (!revision?.voucherAcceptedAs && !prototype?.voucherAcceptedAs) voucherReasons.push('VOUCHER_CONFIGURATION_MISSING');
    if (!revision?.voucherInstructions?.trim() && !prototype?.voucherInstructions) voucherReasons.push('VOUCHER_INSTRUCTIONS_MISSING');

    const optionsReasons: string[] = [];
    const variants = (product.variants as any[]).filter((variant: any) => !revision || variant.revisionId === revision.id || (editorV2 && Boolean(product.currentRevisionId) && variant.revisionId === product.currentRevisionId) || (!variant.revisionId && product.currentRevisionId === revision.id));
    if (!variants.length) optionsReasons.push('OPTIONS_MISSING');
    if (strict && variants.some((option: any) => !option.durationMinutes || option.durationMinutes < 1 || !option.name?.trim() || option.name.trim().length > 60))
      optionsReasons.push('OPTION_DETAILS_INVALID');

    if (revision && ['DRAFT', 'UNDER_REVIEW'].includes(revision.status) && variants.some(option => {
      const venue = option.sourcePayload?.editorLogistics;
      if (option.pickupIncluded || (!venue?.pinRequired && !venue?.useBasics)) return false;
      if (typeof venue.venue !== 'string' || !venue.venue.trim() || !validMeetingPin(venue.latitude, venue.longitude)) return true;
      return venue.useBasics === true && (
        revision.sourcePayload?.meetingPinConfirmed !== true || !validMeetingPin(revision.lat, revision.lon) ||
        venue.venue.trim() !== revision.address?.trim() ||
        Number(venue.latitude) !== Number(revision.lat) || Number(venue.longitude) !== Number(revision.lon)
      );
    })) optionsReasons.push('OPTION_VENUE_PIN_REQUIRED');

    const ratesReasons: string[] = [];
    const activePlans = variants.flatMap((variant) => variant.ratePlans || []);
    if (!activePlans.length) ratesReasons.push('RATE_PLAN_MISSING');
    const visitorPricingEnabled = Boolean((revision?.sourcePayload as any)?.hasDifferentialVisitorPricing);
    const visitorIssues: VisitorIssue[] = [];
    if (editorV2 && visitorPricingEnabled) {
      for (const variant of variants) for (const plan of variant.ratePlans || []) {
        for (const { value: version, effectiveFrom, effectiveTo } of bulkRateHistory(plan.commercialVersions || [])) {
          if (version.pricingUnit !== 'PER_PERSON' || (effectiveTo && effectiveTo <= startOfToday())) continue;
          const source = version.sourcePayload;
          for (const issue of visitorCorrections(source?.visitorPrices, version.travellerPrices || [], source?.ticketMrp)) {
            visitorIssues.push({ variantId: variant.id, name: variant.name, code: variant.variantCode, planId: plan.id,
              from: effectiveFrom.toISOString().slice(0, 10), ...issue });
          }
        }
      }
      if (visitorIssues.length) ratesReasons.push('VISITOR_PRICES_MISSING');
    }
    if (!editorV2 && visitorPricingEnabled && activePlans.some((plan: any) => {
      const version = plan.commercialVersions?.[0];
      const visitorPrices = (version?.sourcePayload as any)?.visitorPrices;
      return !Array.isArray(visitorPrices) || visitorPrices.length === 0;
    })) {
      ratesReasons.push('VISITOR_PRICES_MISSING');
    }
    const availabilityReasons: string[] = [];
    const clone = await client.productCloneRequest?.findUnique({
      where: { targetProductId: productId }, select: { availabilityStatus: true },
    });
    if (clone && clone.availabilityStatus !== 'COMPLETE')
      availabilityReasons.push('CLONE_AVAILABILITY_' + clone.availabilityStatus);
    const activeSchedules = variants.flatMap((variant) => variant.schedules || []);
    if (!activeSchedules.length) availabilityReasons.push('SCHEDULE_MISSING');
    const revisionSource = revision?.sourcePayload;
    if (strict && revisionSource?.openDatedLimits !== undefined && activePlans.some(plan =>
      bulkRateHistory(plan.commercialVersions || []).some(({ value, effectiveTo }) =>
        value.sourcePayload?.availabilityBookingType === 'OPEN' && (!effectiveTo || effectiveTo > startOfToday())))) {
      if (openDatedLimit(revisionSource, 'dailyTicketSalesLimit') === null) availabilityReasons.push('OPEN_DATED_DAILY_TICKET_SALES_LIMIT_REQUIRED');
      if (openDatedLimit(revisionSource, 'dailyVisitorLimit') === null) availabilityReasons.push('OPEN_DATED_DAILY_VISITOR_LIMIT_REQUIRED');
    }
    const commercialResults = await Promise.all(activePlans.map(plan => {
      const variant = variants.find(candidate => candidate.ratePlans?.some((item: any) => item.id === plan.id));
      const version = plan.commercialVersions?.[0];
      const dates: Date[] = editorV2 ? (variant?.schedules || [])
        .filter((schedule: any) => schedule.ratePlanMappings?.some((mapping: any) => mapping.ratePlanId === plan.id))
        .flatMap((schedule: any) => (schedule.sessions || []).map((session: any) => session.serviceDate as Date))
        .filter((date: Date) => !version || (date >= version.effectiveFrom && (!version.effectiveTo || date < version.effectiveTo))) : [];
      const firstDate = dates.sort((a, b) => a.getTime() - b.getTime())[0];
      return this.commercial.readiness(commercialActor, plan.id, firstDate || new Date(), undefined, client);
    }));
    const offerChecks = activePlans.map((plan: any, index) => {
      const variant = variants.find((candidate: any) => candidate.ratePlans?.some((item: any) => item.id === plan.id));
      const mappedSchedules = (variant?.schedules || []).filter((schedule: any) => schedule.ratePlanMappings?.some((mapping: any) => mapping.ratePlanId === plan.id));
      const futureAvailability = mappedSchedules.some((schedule: any) => (schedule.sessions || []).some((session: any) => {
        const inventory = session.inventoryState;
        return inventory && inventory.totalCapacity - inventory.blockedCapacity - inventory.heldCapacity - inventory.confirmedCapacity > 0;
      }));
      const version = plan.commercialVersions?.[0];
      const payload = version?.sourcePayload;
      let hasCancellation = Boolean(plan.cancellationRules?.length);
      if (payload?.bookingRules?.refundPolicy) {
        try { normaliseRefundPolicy(payload.bookingRules.refundPolicy); hasCancellation = true; }
        catch { hasCancellation = false; }
      } else if (strict) hasCancellation = false;
      const agreementReady = !strict || payload?.agreementPricing === true;
      return { plan, variantId: variant?.id, commercial: commercialResults[index], hasCancellation, agreementReady, mapped: mappedSchedules.length > 0, futureAvailability };
    });
    const readyOffers = offerChecks.filter((offer) => offer.commercial.ready && offer.hasCancellation && offer.agreementReady && offer.mapped && offer.futureAvailability);
    if (activePlans.length && !readyOffers.length) {
      const codes = offerChecks.flatMap((offer) => offer.commercial.reasonCodes);
      if (codes.length) ratesReasons.push(...codes);
      if (!offerChecks.some((offer) => offer.commercial.ready && offer.hasCancellation)) ratesReasons.push('CANCELLATION_RULES_MISSING');
      if (!offerChecks.some((offer) => offer.mapped)) availabilityReasons.push('RATE_PLAN_NOT_MAPPED');
      if (!offerChecks.some((offer) => offer.futureAvailability)) availabilityReasons.push('FUTURE_AVAILABILITY_MISSING');
    }

    if (strict) {
      if (offerChecks.some(offer => !offer.agreementReady)) ratesReasons.push('VENDOR_AGREEMENT_RATE_REQUIRED');
      if (offerChecks.some(offer => !offer.hasCancellation)) policiesReasons.push('REFUND_POLICY_REQUIRED');
      if (variants.some((variant: any) => !readyOffers.some(offer => offer.variantId === variant.id)))
        ratesReasons.push('EACH_OPTION_NEEDS_BOOKABLE_OFFER');
    }

    const mediaReasons: string[] = [];
    if (!revision?.media?.some((media: any) => media.kind === 'IMAGE' && media.sourceType !== 'AI_GENERATED')) mediaReasons.push('COVER_IMAGE_MISSING');
    if (revision?.media?.some((media: any) => media.kind === 'IMAGE' && (media.externalUrl || media.sourceUrl))) mediaReasons.push('EXTERNAL_IMAGE_QUALITY_UNVERIFIED');
    if (!revision?.fulfilmentPolicy?.mode) mediaReasons.push('FULFILMENT_POLICY_MISSING');
    if (strict && revision.fulfilmentPolicy?.mode) {
      const policy = revision.fulfilmentPolicy;
      const validPhone = (value?: string) => /^(?:91)?[0-9]{10}$/.test((value || '').replace(/[+ ()-]/g, ''));
      if (!policy.operationsContactName?.trim() || !/^\S+@\S+\.\S+$/.test(policy.operationsContactEmail || '') ||
        !validPhone(policy.operationsContactPhone) || !validPhone(policy.emergencyContactPhone))
        mediaReasons.push('FULFILMENT_CONTACT_INVALID');
    }

    if (['SUPPLIER_BARCODE_POOL', 'SUPPLIER_API'].includes(String(revision?.voucherCodeSource || prototype?.voucherCodeSource || ''))) {
      voucherReasons.push('SUPPLIER_VOUCHER_INTEGRATION_MISSING');
    }

    const distribution: ProductDistributionReadiness = this.distributionReadiness
      ? await this.distributionReadiness.evaluate(productId, client)
      : {
        channelCode: 'VOYA_AGENT', ready: false, status: 'PENDING', reasonCodes: ['CHANNEL_PRODUCT_NOT_MAPPED'],
        details: { channelId: null, productMapping: 'MISSING', activeVariantCount: variants.length, mappedVariantCount: 0, activeRatePlanCount: activePlans.length, mappedRatePlanCount: 0, inventoryRuleCount: 0 },
      };

    const sections = {
      basicInfo: section(basicReasons),
      experience: section(experienceReasons),
      policies: section([...new Set(policiesReasons)]),
      voucher: section([...new Set(voucherReasons)]),
      options: section(optionsReasons, { activeVariantCount: variants.length }),
      rates: section([...new Set(ratesReasons)], { activeRatePlanCount: activePlans.length, readyRatePlanCount: readyOffers.length, ...(visitorIssues.length ? { visitorIssues } : {}) }),
      availability: section([...new Set(availabilityReasons)], { activeScheduleCount: activeSchedules.length,
        slotCount: activeSchedules.reduce((sum, schedule) => sum + (schedule.slotTemplates?.length || 0), 0),
        blackoutCount: new Set(activeSchedules.flatMap(schedule => (schedule.exceptions || []).map((e: any) => String(e.serviceDate)))).size }),
      mediaFulfilment: section(mediaReasons),
      distribution: section(distribution.reasonCodes, distribution.details),
    };
    // Distribution is intentionally excluded from `ready`: vendors may submit
    // and Admin may publish before the separate Agent-channel activation step.
    const reasonCodes = [...new Set(Object.entries(sections).filter(([key]) => key !== 'distribution').flatMap(([, item]) => item.reasonCodes))];
    return { productId, revisionId: revision?.id || null, ready: reasonCodes.length === 0, sections, reasonCodes, distributionReady: distribution.ready, distributionReasonCodes: distribution.reasonCodes, evaluatedAt: new Date().toISOString() };
  }
}
