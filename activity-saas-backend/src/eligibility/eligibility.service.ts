import { ageAssignedTicketBands } from '../common/vendor-editor-rules';
import { groupGuestRule, vendorGroupPricing } from '../common/vendor-group-pricing';
import { findOpenAdmission } from "../bookings/open-dated";
import { guestEligibilityOf } from "../common/guest-eligibility";
import { Injectable } from '@nestjs/common';
import { CapacityUnit, Prisma, ProductRevisionStatus, ProductStatus, RatePlanStatus, SessionStatus, TenantKind, VariantStatus, VendorVerificationStatus } from '@prisma/client';
import { CommercialService } from '../commercial/commercial.service';
import { capacityQuantity, calculatedAvailable } from '../inventory/inventory.types';
import { ResourcesService } from '../resources/resources.service';
import { PrismaService } from '../prisma/prisma.service';
import { CutoffService } from './cutoff.service';
import { normalizeTravellers } from './traveller-normalization';
import { EligibilityInput, EligibilityGate, EligibilityResult, messageFor } from './eligibility.types';
import { validateFulfilmentPolicy } from '../fulfilment/fulfilment.types';
import { DEFAULT_MIN_PLATFORM_MARGIN_PERCENT, DEFAULT_WEBSITE_GATEWAY_FEE_PERCENT, platformNetMarginAmount, platformNetMarginPercent } from '../commercial/commercial-margin';
import { getQaOnlyEligibilityOverride } from '../qa/qa-only-eligibility';

export type EligibilityDbClient = PrismaService | Prisma.TransactionClient;

const productInclude = {
  outlet: true,
  tenant: { include: { vendorProfile: true } },
  currentRevision: { include: { fulfilmentPolicy: true, media: { where: { archivedAt: null }, include: { fileAsset: { select: { id: true, visibility: true, purpose: true } } }, orderBy: { rank: 'asc' as const } } } },
} as const;

@Injectable()
export class EligibilityService {
  constructor(private readonly prisma: PrismaService, private readonly commercial: CommercialService, private readonly resources: ResourcesService, private readonly cutoff: CutoffService) {}

  async evaluate(input: EligibilityInput, options: { client?: EligibilityDbClient; includeSelectionVendorCost?: boolean } = {}): Promise<EligibilityResult> {
    const db = options.client ?? this.prisma;
    const now = input.now ?? new Date();
    const travellers = normalizeTravellers(input.travellers);
    const gates: EligibilityGate[] = [];
    const add = (gate: string, status: EligibilityGate['status'], code?: string, details?: Record<string, unknown>) => gates.push({ gate, status, code, message: code ? messageFor(code) : 'Gate passed.', details });
    const notEvaluated = (gate: string) => add(gate, 'NOT_EVALUATED');

    const plan: any = await db.ratePlan.findUnique({ where: { id: input.ratePlanId }, include: { travellerRules: true, scheduleMappings: { where: { active: true } }, channelMappings: { include: { channel: true } }, variant: { include: { ticketTypes: true, unitRows: { orderBy: { rank: 'asc' }, take: 1 }, product: { include: productInclude } } } } } as any);
    const session: any = input.openDated ? await findOpenAdmission(db, input.ratePlanId, now) : input.sessionId && await db.serviceSession.findUnique({ where: { id: input.sessionId }, include: { inventoryState: true, slotTemplate: true, scheduleTemplate: { include: { variant: { include: { product: { include: productInclude } } } } } } } as any);
    const agent: any = input.skipAgentGovernance || !input.agentTenantId ? null : await db.tenant.findUnique({ where: { id: input.agentTenantId }, include: { agentProfile: true } });

    if (input.skipAgentGovernance) notEvaluated('AGENT_GOVERNANCE');
    else if (!agent) add('AGENT_GOVERNANCE', 'FAIL', 'AGENT_PROFILE_MISSING');
    else if (agent.kind !== TenantKind.TRAVEL_AGENT) add('AGENT_GOVERNANCE', 'FAIL', 'AGENT_NOT_APPROVED', { tenantKind: agent.kind });
    else if (!agent.agentProfile) add('AGENT_GOVERNANCE', 'FAIL', 'AGENT_PROFILE_MISSING');
    else if (agent.agentProfile.verificationStatus === 'SUSPENDED') add('AGENT_GOVERNANCE', 'FAIL', 'AGENT_SUSPENDED');
    else if (agent.agentProfile.verificationStatus !== 'APPROVED') add('AGENT_GOVERNANCE', 'FAIL', 'AGENT_NOT_APPROVED');
    else add('AGENT_GOVERNANCE', 'PASS', undefined, { tenantId: agent.id });

    if (!plan) {
      notEvaluated('VENDOR'); notEvaluated('PRODUCT'); notEvaluated('VARIANT'); add('RATE_PLAN', 'FAIL', 'RATEPLAN_NOT_ACTIVE'); notEvaluated('CHANNEL'); notEvaluated('SCHEDULE'); notEvaluated('SESSION'); notEvaluated('CUTOFF'); notEvaluated('TRAVELLER'); notEvaluated('CAPACITY'); notEvaluated('COMMERCIAL'); notEvaluated('INVENTORY'); notEvaluated('RESOURCES');
      return { eligible: false, evaluatedAt: now.toISOString(), gates, ratePlanId: input.ratePlanId, sessionId: input.sessionId };
    }

    const product = plan.variant.product; const vendor = product.tenant; const revision = product.currentRevision; const date = session?.serviceDate ? new Date(session.serviceDate) : now;
    const qaOverride = await getQaOnlyEligibilityOverride(db, product.id, input.agentTenantId, now, plan.id);
    if (!vendor?.vendorProfile) add('VENDOR', 'FAIL', 'VENDOR_NOT_VERIFIED'); else if (vendor.kind !== TenantKind.VENDOR || vendor.vendorProfile.verificationStatus === VendorVerificationStatus.SUSPENDED) add('VENDOR', 'FAIL', 'VENDOR_SUSPENDED'); else if (vendor.vendorProfile.verificationStatus !== VendorVerificationStatus.VERIFIED) add('VENDOR', 'FAIL', 'VENDOR_NOT_VERIFIED'); else add('VENDOR', 'PASS', undefined, { tenantId: vendor.id });
    if (product.outlet === null || product.outlet?.status === 'INACTIVE') add('OUTLET', 'FAIL', 'PRODUCT_OUTLET_INACTIVE');
    if (product.isTestData && !qaOverride) add('TEST_DATA', 'FAIL', 'CHANNEL_PRODUCT_TEST_DATA');
    if (product.status !== ProductStatus.LIVE && qaOverride && product.status === ProductStatus.SUSPENDED && revision?.status === ProductRevisionStatus.PUBLISHED) add('PRODUCT', 'PASS', undefined, { revisionId: revision.id, qaOnlyTestFixture: true, insuranceDocumentStatus: qaOverride.documentStatus }); else if (product.status !== ProductStatus.LIVE) add('PRODUCT', 'FAIL', 'PRODUCT_NOT_LIVE'); else if (!revision || product.currentRevisionId !== revision.id || revision.status !== ProductRevisionStatus.PUBLISHED) add('PRODUCT', 'FAIL', 'PRODUCT_PUBLISHED_REVISION_MISSING'); else add('PRODUCT', 'PASS', undefined, { revisionId: revision.id });
    if (!revision || product.currentRevisionId !== revision.id || revision.status !== ProductRevisionStatus.PUBLISHED || !revision.fulfilmentPolicy) add('FULFILMENT_POLICY', 'FAIL', 'FULFILMENT_POLICY_MISSING'); else { const policy = validateFulfilmentPolicy(revision.fulfilmentPolicy); add('FULFILMENT_POLICY', policy.valid ? 'PASS' : 'FAIL', policy.valid ? undefined : policy.reason, { policyId: revision.fulfilmentPolicy.id, mode: revision.fulfilmentPolicy.mode }); }
    if (plan.variant.status !== VariantStatus.ACTIVE || plan.variant.archivedAt) add('VARIANT', 'FAIL', 'VARIANT_NOT_ACTIVE'); else add('VARIANT', 'PASS', undefined, { variantId: plan.variantId });
    if (plan.status !== RatePlanStatus.ACTIVE) add('RATE_PLAN', 'FAIL', 'RATEPLAN_NOT_ACTIVE'); else if (date < new Date(plan.validFrom) || date >= new Date(plan.validTo)) add('RATE_PLAN', 'FAIL', 'RATEPLAN_OUTSIDE_EFFECTIVE_RANGE'); else add('RATE_PLAN', 'PASS', undefined);
    if (input.skipChannelGovernance) notEvaluated('CHANNEL');
    else { const channelMapping = plan.channelMappings.find((item: any) => item.channel.code === (input.channelCode ?? 'VOYA_AGENT')); if (qaOverride && (input.channelCode ?? 'VOYA_AGENT') === 'VOYA_AGENT' && (!channelMapping || channelMapping.status !== 'ACTIVE' || !channelMapping.enabled)) add('CHANNEL', 'PASS', undefined, { channelCode: 'VOYA_AGENT', qaOnlyTestFixture: true }); else if (!channelMapping) add('CHANNEL', 'FAIL', 'MARKETPLACE_CHANNEL_NOT_CONFIGURED'); else if ((channelMapping.status && channelMapping.status !== 'ACTIVE') || !channelMapping.enabled || !channelMapping.channel.active) add('CHANNEL', 'FAIL', 'MARKETPLACE_CHANNEL_DISABLED'); else add('CHANNEL', 'PASS', undefined, { channelCode: channelMapping.channel.code }); }
    const mapped = session && plan.scheduleMappings?.some((item: any) => item.scheduleTemplateId === session.scheduleTemplateId && item.active);
    if (!session || !mapped || session.scheduleTemplate.variantId !== plan.variantId) add('SCHEDULE', 'FAIL', 'RATEPLAN_SCHEDULE_NOT_ELIGIBLE'); else if (session.scheduleTemplate.status !== 'ACTIVE' || session.scheduleTemplate.archivedAt) add('SCHEDULE', 'FAIL', 'SCHEDULE_NOT_ACTIVE'); else if (date < new Date(session.scheduleTemplate.effectiveFrom) || (session.scheduleTemplate.effectiveTo && (session.openDated ? date > new Date(session.scheduleTemplate.effectiveTo) : date >= new Date(session.scheduleTemplate.effectiveTo)))) add('SCHEDULE', 'FAIL', 'SCHEDULE_OUTSIDE_EFFECTIVE_RANGE'); else if (session.scheduleTemplate.capacityUnitReviewRequired) add('SCHEDULE', 'FAIL', 'CAPACITY_UNIT_REVIEW_REQUIRED'); else add('SCHEDULE', 'PASS', undefined, { scheduleId: session.scheduleTemplateId });
    if (!session) add('SESSION', 'FAIL', 'SESSION_NOT_FOUND'); else if (session.openDated) notEvaluated("SESSION"); else if (session.slotTemplate && (!session.slotTemplate.active || session.slotTemplate.archivedAt)) add('SESSION', 'FAIL', 'SESSION_ARCHIVED'); else if (session.archivedAt || session.status === SessionStatus.ARCHIVED) add('SESSION', 'FAIL', 'SESSION_ARCHIVED'); else if (session.status === SessionStatus.BLACKOUT) add('SESSION', 'FAIL', 'SESSION_BLACKOUT'); else if (session.status !== SessionStatus.OPEN) add('SESSION', 'FAIL', 'SESSION_CLOSED'); else add('SESSION', 'PASS', undefined, { sessionId: session.id });

    let bookingMode: any; let capacityConsumption: number | undefined; let travellerPass = false;
    if (session) {
      if (session.openDated) notEvaluated('CUTOFF');
      else {
        const cut = this.cutoff.evaluate(session, plan.cutOffMinutes, plan.dateLevelCutoffTime, now);
        add('CUTOFF', cut.eligible ? 'PASS' : 'FAIL', cut.code, { cutoffAt: cut.cutoffAt?.toISOString() ?? null });
      }
      const group = vendorGroupPricing(plan);
      const unitInventory = session.scheduleTemplate.capacityUnit === CapacityUnit.UNIT;
      const bookedUnits = group?.perUnit && unitInventory ? (input.units ?? 1) : 1;
      const minPax = (group?.minPax ?? plan.minPax) * bookedUnits;
      const maxPax = (group?.maxPax ?? plan.maxPax) * bookedUnits;
      const rules = group && !plan.travellerRules.length ? [groupGuestRule] : plan.travellerRules;
      const ruleMap = new Map<string, any>(rules.map((rule: any) => [rule.type, rule]));
      const ageAssignedPlan = ageAssignedTicketBands(plan).length > 0;
      let travellerCode: string | undefined;
      if (travellers.totalPax < minPax) travellerCode = 'PAX_BELOW_MINIMUM'; else if (travellers.totalPax > maxPax) travellerCode = 'PAX_ABOVE_MAXIMUM'; else if (!ageAssignedPlan && plan.adultRequired && travellers.adultCount < 1) travellerCode = 'ADULT_REQUIRED'; else if (!ageAssignedPlan && travellers.adultCount < plan.minAdultRequired) travellerCode = 'MINIMUM_ADULTS_NOT_MET';
      for (const rule of rules) { const quantity = (travellers.quantitiesByType as any)[rule.type] ?? 0; if (quantity < (ageAssignedPlan && rule.type === 'ADULT' ? 0 : rule.minCount) || quantity > rule.maxCount) travellerCode ??= 'TRAVELLER_COUNT_INVALID'; }
      for (const item of travellers.normalizedTravellers) if (!ruleMap.has(item.travellerType)) travellerCode ??= 'TRAVELLER_COUNT_INVALID';
      if (travellers.quantitiesByType.INFANT && (guestEligibilityOf(revision?.sourcePayload)?.minAge ?? 0) >= 3)
        travellerCode = 'INFANT_NOT_ELIGIBLE';
      travellerPass = !travellerCode;
      add('TRAVELLER', travellerPass ? 'PASS' : 'FAIL', travellerCode, { pax: travellers.totalPax, minPax, maxPax, adultCount: travellers.adultCount, quantitiesByType: travellers.quantitiesByType, normalizedTravellers: travellers.normalizedTravellers });
      try {
        const requested = session.scheduleTemplate.capacityUnit === CapacityUnit.PERSON ? travellers.totalPax : session.scheduleTemplate.capacityUnit === CapacityUnit.BOOKING ? 1 : input.units;
        if (unitInventory && input.units == null) add('CAPACITY', 'FAIL', 'UNIT_QUANTITY_REQUIRED'); else if (requested == null || requested < 1 || (group && !unitInventory && (input.units ?? 1) !== 1)) add('CAPACITY', 'FAIL', 'CAPACITY_CONSUMPTION_INVALID'); else { capacityConsumption = capacityQuantity(session.scheduleTemplate.capacityUnit, requested); add('CAPACITY', 'PASS', undefined, { requiredCapacity: capacityConsumption, capacityUnit: session.scheduleTemplate.capacityUnit }); }
      } catch { add('CAPACITY', 'FAIL', 'CAPACITY_CONSUMPTION_INVALID'); }
    } else { notEvaluated('CUTOFF'); notEvaluated('TRAVELLER'); notEvaluated('CAPACITY'); notEvaluated('INVENTORY'); }

    let commercial: any = null;
    let selectionMetrics: EligibilityResult['selectionMetrics'];
    if (session && capacityConsumption != null && travellerPass) {
      try {
        commercial = await this.commercial.evaluateInternal({ ratePlanId: plan.id, serviceDate: date, activityStartsAt: session.startsAt, slotCode: session.slotTemplate?.slotCode ?? session.sessionKey, scheduleTemplateId: session.scheduleTemplateId, addOns: input.addOns, includeProductAddOns: input.includeProductAddOns, openDated: input.openDated, units: input.units ?? 1, travellers: travellers.normalizedTravellers, agentTenantId: input.agentTenantId, channel: input.channelCode ?? 'VOYA_AGENT', agentFacingRequired: !input.skipAgentGovernance, visitorCategory: input.visitorCategory, visitorEligibilityVerified: input.visitorEligibilityVerified }, db);
        bookingMode = commercial.bookingMode;
        const amount = Number(commercial.finalAmount); let code: string | undefined;
        if (!Number.isFinite(amount)) code = 'PRICE_NOT_CALCULABLE'; else if (!commercial.ready || (commercial.commercialEligibility !== 'ALLOWED' && !(input.skipAgentGovernance && commercial.commercialEligibility === 'NOT_APPLICABLE'))) code = commercial.reasonCodes?.find((item: string) => ['AGENT_COMMERCIAL_DENIED', 'AGENT_ELIGIBILITY_UNCONFIGURED', 'AGENT_COMMERCIAL_UNCONFIGURED', 'VOYA_REVENUE_RULE_MISSING', 'TAX_CONFIGURATION_MISSING'].includes(item)) ?? 'COMMERCIAL_NOT_READY';
        add('COMMERCIAL', code ? 'FAIL' : 'PASS', code, { reasonCodes: commercial.reasonCodes, commercialVersionId: commercial.ratePlanCommercialVersionId });
        if (!input.vendorWebsite && commercial.ready && Number.isFinite(amount)) {
          const guardrail = await db.commercialGuardrailConfiguration?.findUnique?.({ where: { id: 'default' } });
          const minimumMarginPercent = Number(guardrail?.minimumNetMarginPercent ?? DEFAULT_MIN_PLATFORM_MARGIN_PERCENT);
          const websiteGatewayFeePercent = Number(guardrail?.websiteGatewayFeePercent ?? DEFAULT_WEBSITE_GATEWAY_FEE_PERCENT);
          const netMarginPercent = platformNetMarginPercent({
            finalAmount: commercial.finalAmount,
            voyaRevenue: commercial.voya?.revenue,
            agentCommission: commercial.agent?.commission,
            voyaPromotionFunding: commercial.promotionFundingBreakdown?.VOYA,
            channelCode: input.channelCode ?? 'VOYA_AGENT',
          }, websiteGatewayFeePercent);
          const netMarginAmount = platformNetMarginAmount({
            finalAmount: commercial.finalAmount,
            voyaRevenue: commercial.voya?.revenue,
            agentCommission: commercial.agent?.commission,
            voyaPromotionFunding: commercial.promotionFundingBreakdown?.VOYA,
            channelCode: input.channelCode ?? 'VOYA_AGENT',
          }, websiteGatewayFeePercent);
          if (netMarginAmount != null && netMarginPercent != null) {
            selectionMetrics = { netMarginAmount, netMarginPercent,
              ...(options.includeSelectionVendorCost && { vendorPayable: commercial.supplier?.vendorPayable }) };
          }
          if (netMarginPercent == null) add('MARGIN_FLOOR', 'FAIL', 'PLATFORM_MARGIN_UNAVAILABLE', { minimumPercent: minimumMarginPercent });
          else if (netMarginPercent < minimumMarginPercent) add('MARGIN_FLOOR', 'FAIL', 'NET_MARGIN_BELOW_FLOOR', { minimumPercent: minimumMarginPercent, channelCode: input.channelCode ?? 'VOYA_AGENT' });
          else add('MARGIN_FLOOR', 'PASS', undefined, { minimumPercent: minimumMarginPercent });
        } else notEvaluated('MARGIN_FLOOR');
      } catch (error: any) { add('COMMERCIAL', 'FAIL', error?.response?.code ?? 'COMMERCIAL_NOT_READY'); }
    } else notEvaluated('COMMERCIAL');
    if (session && !session.openDated && capacityConsumption != null && travellerPass) {
      const state = session.inventoryState; const available = calculatedAvailable(state?.totalCapacity ?? 0, state?.blockedCapacity ?? 0, state?.heldCapacity ?? 0, state?.confirmedCapacity ?? 0, session.status);
      if (!state) add('INVENTORY', 'FAIL', 'INVENTORY_STATE_MISSING'); else if (available < capacityConsumption) add('INVENTORY', 'FAIL', 'INSUFFICIENT_INVENTORY', { availableCapacity: available, requiredCapacity: capacityConsumption }); else add('INVENTORY', 'PASS', undefined, { availableCapacity: available, requiredCapacity: capacityConsumption, capacityUnit: session.scheduleTemplate.capacityUnit, inventoryVersion: state.version, sessionVersion: session.version });
    } else if (session) notEvaluated('INVENTORY');
    if (session && !session.openDated) { const readiness = await this.resources.resourceReadiness(session.id, db); add('RESOURCES', readiness.ready ? 'PASS' : 'FAIL', readiness.ready ? undefined : 'RESOURCE_NOT_READY', { reasonCodes: readiness.reasonCodes }); } else notEvaluated('RESOURCES');
    const failed = gates.filter((gate) => gate.status === 'FAIL');
    return { eligible: failed.length === 0, bookingMode, evaluatedAt: now.toISOString(), capacityConsumption, gates, commercial: commercial ? { ...this.commercial.projectForAgent(commercial), ...(qaOverride ? { qaOnlyTestFixture: true, insuranceDocumentStatus: qaOverride.documentStatus } : {}) } : undefined, selectionMetrics, commissionBoostPoints: commercial?.commissionBoostPoints, inventory: gates.find((g) => g.gate === 'INVENTORY')?.details, resource: gates.find((g) => g.gate === 'RESOURCES')?.details, productId: product.id, variantId: plan.variantId, ratePlanId: plan.id, sessionId: input.sessionId, ...(qaOverride ? { qaOnlyTestFixture: true } : {}) };
  }
}
