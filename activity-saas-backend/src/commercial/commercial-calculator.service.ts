import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppliedRule, QuoteInput, QuoteResult, ReasonCode } from './commercial.types';

const D = (value: Prisma.Decimal | number | string | undefined | null) => new Prisma.Decimal(value ?? 0);
const money = (value: Prisma.Decimal) => roundCurrency(value).toFixed(2);

export type TaxRoundingPolicy = 'HALF_UP' | 'HALF_EVEN' | 'DOWN' | 'UP';
const roundingMode: Record<TaxRoundingPolicy, number> = { HALF_UP: Prisma.Decimal.ROUND_HALF_UP, HALF_EVEN: Prisma.Decimal.ROUND_HALF_EVEN, DOWN: Prisma.Decimal.ROUND_DOWN, UP: Prisma.Decimal.ROUND_UP };
export function roundCurrency(value: Prisma.Decimal, policy: TaxRoundingPolicy = 'HALF_UP') { return value.toDecimalPlaces(2, (roundingMode[policy] ?? roundingMode.HALF_UP) as any); }

type PricingRule = { rule: any; config: any };

function promotionLabel({ rule, config }: PricingRule) {
  // Commercial rule names can contain internal notes. Only vendor campaigns have a public name.
  if (rule.id === 'vendor-promotion:' + config.vendorPromotionId && typeof config.vendorPromotionName === 'string') {
    return config.vendorPromotionName.trim() || 'Vendor promotion';
  }
  return 'Platform promotion';
}

@Injectable()
export class CommercialCalculatorService {
  calculate(input: QuoteInput, version: any, rules: PricingRule[]): QuoteResult {
    const applied = input.channel === 'VOYA_AGENT' ? new Set<string>() : undefined;
    const quote = this.calculateTotals(input, version, rules, applied);
    if (!applied?.size || !quote.ready || !D(quote.promotionAmount).gt(0)) return quote;

    // Compare the same dated selection without promotions. A pre-tax discount can
    // change tax, and the advertised per-ticket MRP may not be the selling price.
    const standard = this.calculateTotals(input, version, rules.filter(item => item.rule.kind !== 'PROMOTION'));
    const original = D(standard.finalAmount);
    const savings = original.minus(quote.finalAmount);
    if (standard.ready && original.gt(0) && savings.gt(0) && savings.lte(original)) {
      quote.promotionDisplay = {
        name: [...applied].join(' + '),
        originalAmount: standard.finalAmount,
        savings: money(savings),
        discountPercent: savings.times(100).div(original).toDecimalPlaces(2).toString(),
      };
    }
    return quote;
  }

  private calculateTotals(input: QuoteInput, version: any, rules: PricingRule[], applied?: Set<string>): QuoteResult {
    const reasons: ReasonCode[] = [];
    const add = (reason: ReasonCode) => { if (!reasons.includes(reason)) reasons.push(reason); };
    if (!version) add('NO_ACTIVE_COMMERCIAL_VERSION');
    if (!version?.supplierModel) add('SUPPLIER_MODEL_MISSING');
    if (version?.supplierModel && !['NET_RATE', 'COMMISSIONABLE'].includes(version.supplierModel)) add('SUPPLIER_MODEL_UNSUPPORTED');
    if (!version?.pricingUnit) add('PRICING_UNIT_MISSING');
    if (!version?.bookingMode) add('BOOKING_MODE_MISSING');
    if (version?.supplierBaseAmount === null || version?.supplierBaseAmount === undefined) add('SUPPLIER_BASE_AMOUNT_MISSING');

    const unit = version?.pricingUnit;
    const travellers = input.travellers || [];
    const visitorPayload = (version?.sourcePayload || {}) as { visitorPrices?: import('../common/visitor-rates').VisitorRow[]; visitorEligibilityBasis?: string; visitorVerificationMode?: string };
    const maxPassengersPerResource = Number((version?.sourcePayload as any)?.maxPassengersPerResource);
    if (unit === 'PER_UNIT' && Number.isFinite(maxPassengersPerResource) && maxPassengersPerResource > 0) {
      const requestedPassengers = travellers.reduce((total, traveller) => total + Number(traveller.quantity || 0), 0);
      const requestedUnits = Math.max(1, Number(input.units || 0));
      if (requestedPassengers > maxPassengersPerResource * requestedUnits) add('RESOURCE_PASSENGER_LIMIT_EXCEEDED');
    }
    const visitorPrices = Array.isArray(visitorPayload.visitorPrices) ? visitorPayload.visitorPrices : [];
    if (input.visitorCategory && !visitorPrices.length) add('VISITOR_CATEGORY_NOT_CONFIGURED');
    if (input.visitorCategory && visitorPrices.length && visitorPayload.visitorVerificationMode && visitorPayload.visitorVerificationMode !== 'NONE' && input.visitorEligibilityVerified !== true) add('VISITOR_ELIGIBILITY_VERIFICATION_REQUIRED');
    const category = input.visitorCategory?.toLowerCase() as import('../common/visitor-rates').VisitorBand | undefined;
    const categoryRates = category && visitorPrices.some(row => row.categoryMrp);
    if (categoryRates && travellers.some(t => visitorPrices.find(row => row.travellerType === t.travellerType)?.categoryMrp?.[category] == null))
      add('VISITOR_CATEGORY_NOT_CONFIGURED');
    const priceFor = (type: string) => {
      const ordinary = version?.travellerPrices?.find((p: any) => p.travellerType === type)?.amount;
      if (!input.visitorCategory || !visitorPrices.length) return ordinary;
      const visitor = visitorPrices.find((p) => p.travellerType === type);
      return visitor?.[input.visitorCategory === 'INDIAN' ? 'indian' : input.visitorCategory === 'SAARC' ? 'saarc' : 'foreign'] ?? ordinary;
    };
    let supplierBasis = D(0);
    if (unit === 'PER_PERSON') {
      for (const traveller of travellers) {
        const price = priceFor(traveller.travellerType);
        if (price === undefined) add('TRAVELLER_PRICE_MISSING');
        supplierBasis = supplierBasis.plus(D(price).times(traveller.quantity));
      }
      if (!travellers.length) add('TRAVELLER_PRICE_MISSING');
    } else if (unit === 'PER_BOOKING' || unit === 'PER_UNIT' || unit === 'GROUP') supplierBasis = D(version?.supplierBaseAmount).times(input.units);

    // Activity-builder rate periods are persisted in the commercial version payload.
    // Apply the matching seasonal adjustment before commission/tax rules are evaluated.
    const ratePeriods = Array.isArray((version?.sourcePayload as any)?.ratePeriods) ? (version.sourcePayload as any).ratePeriods : [];
    const serviceDate = new Date(input.serviceDate);
    const day = serviceDate.getUTCDay();
    const matchingPeriod = ratePeriods.find((period: any) => {
      const from = period?.from ? new Date(`${String(period.from).slice(0, 10)}T00:00:00Z`) : null;
      const to = period?.to ? new Date(`${String(period.to).slice(0, 10)}T23:59:59.999Z`) : null;
      if (!from || !to || Number.isNaN(from.valueOf()) || Number.isNaN(to.valueOf()) || serviceDate < from || serviceDate > to) return false;
      const days = String(period.days || 'ALL').toUpperCase();
      return days === 'ALL' || (days === 'WEEKDAYS' && day >= 1 && day <= 5) || (days === 'WEEKENDS' && (day === 0 || day === 6));
    });
    if (matchingPeriod) {
      const adjustment = D(matchingPeriod.adjustmentValue);
      supplierBasis = String(matchingPeriod.adjustmentType || 'PERCENT').toUpperCase() === 'FLAT'
        ? supplierBasis.plus(adjustment)
        : supplierBasis.plus(supplierBasis.times(adjustment).div(100));
      if (supplierBasis.lessThan(0)) supplierBasis = D(0);
    }

    const focRule = rules.find((r) => r.rule.kind === 'FOC');
    let focApplied = false; let freeChargeableQuantity = 0; let focDiscount = D(0); let focFunder: string | undefined;
    if (focRule) {
      const c: any = focRule.config; focFunder = c.funder;
      if (unit !== 'PER_PERSON') add('FOC_UNSUPPORTED_PRICING_UNIT');
      else if (c.funder !== 'SUPPLIER') add('FOC_FUNDING_MODEL_NOT_LOCKED');
      else if (c.enabled) {
        const chargeable = travellers.find((t) => t.travellerType === c.appliesTo)?.quantity || 0;
        freeChargeableQuantity = Math.min(chargeable, Math.floor(chargeable / c.qualifyingQuantity) * c.freeQuantity);
        focApplied = freeChargeableQuantity > 0;
        const calculatedFoc = D(priceFor(c.appliesTo)).times(freeChargeableQuantity);
        focDiscount = calculatedFoc.greaterThan(supplierBasis) ? supplierBasis : calculatedFoc;
        const discountedBasis = supplierBasis.minus(focDiscount);
        supplierBasis = discountedBasis.lessThan(0) ? D(0) : discountedBasis;
      }
    }

    const agreementCommission = version?.sourcePayload?.agreementPricing === true && version.supplierModel === 'COMMISSIONABLE';
    if (agreementCommission && version.supplierCommissionPercent == null) add('SUPPLIER_MODEL_MISSING');
    const supplierCommission = version?.supplierModel === 'COMMISSIONABLE' ? supplierBasis.times(D(version.supplierCommissionPercent)).div(100) : D(0);
    const commissionPrecision = version?.currency === 'INR' ? 0 : 2;
    const commissionFor = (amount: Prisma.Decimal) => amount.times(D(version.supplierCommissionPercent))
      .div(100).toDecimalPlaces(commissionPrecision, Prisma.Decimal.ROUND_HALF_UP);
    let commission = supplierCommission;
    if (agreementCommission) {
      if (matchingPeriod || focApplied) commission = commissionFor(supplierBasis);
      else if (unit === 'PER_PERSON') commission = travellers.reduce((sum, traveller) =>
        sum.plus(commissionFor(D(priceFor(traveller.travellerType))).times(traveller.quantity)), D(0));
      else commission = commissionFor(D(version.supplierBaseAmount)).times(input.units);
    }
    let vendorPayable = supplierBasis.minus(commission);
    const voyaRules = rules.filter((r) => r.rule.kind === 'VOYA_REVENUE');
    if (!voyaRules.length) add('VOYA_REVENUE_RULE_MISSING');
    const voyaConfig: any = voyaRules[0]?.config; let voyaRevenue = D(0); let voyaModel: any;
    if (voyaConfig) {
      voyaModel = voyaConfig.model;
      if (voyaConfig.model === 'MARKUP_FIXED') voyaRevenue = D(voyaConfig.fixedAmount);
      else if (voyaConfig.model === 'MARKUP_PERCENT' || voyaConfig.model === 'COMMISSION_PERCENT') voyaRevenue = vendorPayable.times(D(voyaConfig.percent)).div(100);
    }
    if (agreementCommission) voyaRevenue = commission;
    let platformCommercialBase = vendorPayable.plus(voyaRevenue);

    const agentRule = rules.find((r) => r.rule.kind === 'AGENT_COMMERCIAL');
    let agentMarkup = D(0); let agentCommission = D(0); let agentFacingPreTax = platformCommercialBase; let agentModel: any;
    if (input.agentTenantId && !agentRule) add('AGENT_COMMERCIAL_UNCONFIGURED');
    if (!input.agentTenantId && input.agentFacingRequired !== false) add('AGENT_FACING_QUOTE_INCOMPLETE');
    if (agentRule) {
      const c: any = agentRule.config; agentModel = c.model;
      if (c.model === 'NET_PLUS_MARKUP') { agentMarkup = D(c.markupAmount); agentFacingPreTax = platformCommercialBase.plus(agentMarkup); }
      else if (c.model === 'SELLING_PRICE_COMMISSION') { agentCommission = platformCommercialBase.times(D(c.commissionPercent)).div(100); agentFacingPreTax = platformCommercialBase; }
      else if (c.model === 'AGENT_SPECIFIC_PRICE') agentFacingPreTax = D(c.price);
    }

    const markupRule = rules.find(r => r.rule.kind === 'CHANNEL_MARKUP');
    const requestedChannelMarkup = markupRule
      ? roundCurrency(Prisma.Decimal.max(0, agentFacingPreTax).times(D(markupRule.config.percent)).div(100)) : D(0);
    let channelMarkup = requestedChannelMarkup;
    if (channelMarkup.gt(0)) {
      voyaRevenue = voyaRevenue.plus(channelMarkup);
      platformCommercialBase = platformCommercialBase.plus(channelMarkup);
      agentFacingPreTax = agentFacingPreTax.plus(channelMarkup);
      if (agentModel === 'SELLING_PRICE_COMMISSION') {
        agentCommission = platformCommercialBase.times(D(agentRule?.config.commissionPercent)).div(100);
      }
    }

    const eligibilityRule = rules.find((r) => r.rule.kind === 'ELIGIBILITY');
    let commercialEligibility: QuoteResult['commercialEligibility'] = 'NOT_APPLICABLE';
    if (input.agentTenantId) {
      if (!eligibilityRule) { commercialEligibility = 'UNCONFIGURED'; add('AGENT_ELIGIBILITY_UNCONFIGURED'); }
      else if ((eligibilityRule.config as any).decision === 'DENY') { commercialEligibility = 'DENIED'; add('AGENT_COMMERCIAL_DENIED'); }
      else commercialEligibility = 'ALLOWED';
    }

    const taxRule = rules.find((r) => r.rule.kind === 'TAX');
    if (!taxRule) add('TAX_CONFIGURATION_MISSING');
    const tax: any = taxRule?.config; const taxMode = agreementCommission && tax?.mode === 'EXCLUSIVE' ? 'INCLUSIVE' : tax?.mode || 'NONE'; const roundingPolicy: TaxRoundingPolicy = tax?.roundingPolicy || 'HALF_UP'; let taxableBase = agentFacingPreTax;
    if (tax) {
      if (tax.taxableBase === 'SUPPLIER_BASIS') taxableBase = supplierBasis;
      else if (tax.taxableBase === 'VENDOR_PAYABLE') taxableBase = vendorPayable;
      else if (tax.taxableBase === 'EXPLICIT_BASE') taxableBase = D(tax.explicitBase);
    }

    const editorV2 = version?.sourcePayload?.editorV2 === true;
    const ticketMrp = categoryRates
      ? Object.fromEntries(visitorPrices.map(row => [row.travellerType, row.categoryMrp?.[category]]))
      : version?.sourcePayload?.ticketMrp;
    if (editorV2 && version.supplierModel === 'NET_RATE') {
      const items = unit === 'PER_PERSON' ? travellers : [{ travellerType: 'GROUP', quantity: input.units }];
      if (items.some(item => ticketMrp?.[item.travellerType] == null)) add('TICKET_MRP_REQUIRED');
      else {
        const ceiling = items.reduce((sum, item) => sum.plus(D(ticketMrp[item.travellerType]).times(item.quantity)), D(0));
        const taxFactor = D(1).plus(D(tax?.rate).div(100));
        const fixedTaxBase = ['SUPPLIER_BASIS', 'VENDOR_PAYABLE', 'EXPLICIT_BASE'].includes(tax?.taxableBase);
        const maxBeforeTax = taxMode !== 'EXCLUSIVE' ? ceiling : fixedTaxBase
          ? ceiling.minus(roundCurrency(taxableBase.times(D(tax.rate)).div(100), roundingPolicy))
          : ceiling.div(taxFactor).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
        if (agentFacingPreTax.greaterThan(maxBeforeTax)) {
          const excess = agentFacingPreTax.minus(maxBeforeTax);
          const absorbByAgent = Prisma.Decimal.min(agentMarkup, excess);
          agentMarkup = agentMarkup.minus(absorbByAgent);
          const absorbedByVoya = excess.minus(absorbByAgent);
          channelMarkup = Prisma.Decimal.max(0, channelMarkup.minus(absorbedByVoya));
          voyaRevenue = voyaRevenue.minus(absorbedByVoya);
          if (voyaRevenue.lessThan(0)) add('TICKET_MRP_BELOW_COST');
          platformCommercialBase = vendorPayable.plus(voyaRevenue);
          agentFacingPreTax = maxBeforeTax;
          if (agentModel === 'SELLING_PRICE_COMMISSION') agentCommission = platformCommercialBase.times(D((agentRule?.config as any)?.commissionPercent)).div(100);
          if (!fixedTaxBase) taxableBase = agentFacingPreTax;
        }
      }
    }
    let comparisonMrp: Prisma.Decimal | undefined;
    if (editorV2 && agreementCommission) {
      const ticket = (type: string, price: Prisma.Decimal, quantity: number) => ({
        price: price.times(quantity),
        cap: D(ticketMrp?.[type] ?? price).times(quantity),
        hasAdvertisedMrp: ticketMrp?.[type] != null,
      });
      const tickets = unit === 'PER_PERSON'
        ? travellers.map(item => ticket(item.travellerType, D(priceFor(item.travellerType)), item.quantity))
        : [ticket('GROUP', D(version.supplierBaseAmount), input.units)];
      const base = tickets.reduce((sum, item) => sum.plus(item.price), D(0));
      if (base.gt(0)) {
        // Attribute markups to individual tickets so one ticket cannot use another ticket's MRP headroom.
        const excess = tickets.reduce((sum, item) => {
          const share = agentFacingPreTax.times(item.price).div(base);
          return sum.plus(Prisma.Decimal.max(0, share.minus(item.cap)));
        }, D(0));
        if (excess.gt(0)) {
          const retained = agentFacingPreTax.minus(excess).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
          const reduction = agentFacingPreTax.minus(retained);
          const absorbByAgent = Prisma.Decimal.min(agentMarkup, reduction);
          agentMarkup = agentMarkup.minus(absorbByAgent);
          const trimChannelMarkup = Prisma.Decimal.min(channelMarkup, reduction.minus(absorbByAgent));
          if (trimChannelMarkup.gt(0)) {
            channelMarkup = channelMarkup.minus(trimChannelMarkup);
            voyaRevenue = voyaRevenue.minus(trimChannelMarkup);
            platformCommercialBase = platformCommercialBase.minus(trimChannelMarkup);
            if (agentModel === 'SELLING_PRICE_COMMISSION') {
              agentCommission = platformCommercialBase.times(D(agentRule?.config.commissionPercent)).div(100);
            }
          }
          agentFacingPreTax = retained;
          if (!['SUPPLIER_BASIS', 'VENDOR_PAYABLE', 'EXPLICIT_BASE'].includes(tax?.taxableBase)) taxableBase = retained;
        }
      }
      if (tickets.length && tickets.every(item => item.hasAdvertisedMrp)) {
        comparisonMrp = tickets.reduce((sum, item) => sum.plus(item.cap), D(0));
      }
    }
    const promotions = rules.filter((r) => r.rule.kind === 'PROMOTION');
    let promotionPreTax = D(0); let promotionPostTax = D(0); let totalPromotionDiscount = D(0); const funding: Record<string, Prisma.Decimal> = { SUPPLIER: D(0), VOYA: D(0), AGENT: D(0) }; let promotionFunder: string | null = null; let promotionStage: string | null = null;
    for (const promotion of promotions) {
      const c: any = promotion.config;
      const channelDiscount = c.discountType === 'PERCENT' ? agentFacingPreTax.times(D(c.value)).div(100) : D(c.value);
      const supplierShare = c.funder === 'SUPPLIER' ? D(1) : c.funder === 'SHARED' ? D(c.funding.vendorPercent).div(100) : D(0);
      if (editorV2 && agreementCommission && supplierShare.gt(0)) {
        // A vendor funds the promotion against its ticket rate. Channel markups and coupon stacking
        // never change that commitment or the commission on the resulting vendor sale.
        const vendorDiscount = c.discountType === 'PERCENT' ? supplierBasis.times(D(c.value)).div(100) : D(c.value);
        const commitment = Prisma.Decimal.min(Prisma.Decimal.max(0, supplierBasis.minus(funding.SUPPLIER)), vendorDiscount.times(supplierShare)).toDecimalPlaces(2);
        const room = Prisma.Decimal.max(0, agentFacingPreTax.minus(totalPromotionDiscount));
        if (commitment.gt(room)) add('SELLING_PRICE_FLOOR');
        const supplier = Prisma.Decimal.min(commitment, room).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
        const channelShare = c.funder === 'SHARED' ? channelDiscount.times(D(1).minus(supplierShare)) : D(0);
        const other = Prisma.Decimal.min(room.minus(supplier), channelShare).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
        const discount = supplier.plus(other);
        if (!discount.gt(0)) continue;
        applied?.add(promotionLabel(promotion));
        funding.SUPPLIER = funding.SUPPLIER.plus(supplier);
        if (channelShare.gt(0)) {
          const voyaShare = other.times(D(c.funding.voyaPercent)).div(D(100).minus(supplierShare.times(100))).toDecimalPlaces(2);
          funding.VOYA = funding.VOYA.plus(voyaShare);
          funding.AGENT = funding.AGENT.plus(other.minus(voyaShare));
        }
        totalPromotionDiscount = totalPromotionDiscount.plus(discount);
        if (c.applicationStage === 'PRE_TAX') promotionPreTax = promotionPreTax.plus(discount); else promotionPostTax = promotionPostTax.plus(discount);
        promotionFunder = promotionFunder && promotionFunder !== c.funder ? 'MULTIPLE' : c.funder;
        promotionStage = promotionStage && promotionStage !== c.applicationStage ? 'MIXED' : c.applicationStage;
        continue;
      }
      const amount = Prisma.Decimal.min(channelDiscount, agentFacingPreTax.minus(totalPromotionDiscount));
      if (!amount.greaterThan(0)) continue;
      applied?.add(promotionLabel(promotion));
      totalPromotionDiscount = totalPromotionDiscount.plus(amount);
      if (c.applicationStage === 'PRE_TAX') promotionPreTax = promotionPreTax.plus(amount); else promotionPostTax = promotionPostTax.plus(amount);
      promotionFunder = promotionFunder && promotionFunder !== c.funder ? 'MULTIPLE' : c.funder; promotionStage = promotionStage && promotionStage !== c.applicationStage ? 'MIXED' : c.applicationStage;
      if (c.funder === 'SHARED') { const split = c.funding; funding.SUPPLIER = funding.SUPPLIER.plus(amount.times(D(split.vendorPercent)).div(100)); funding.VOYA = funding.VOYA.plus(amount.times(D(split.voyaPercent)).div(100)); funding.AGENT = funding.AGENT.plus(amount.times(D(split.agentPercent)).div(100)); }
      else if (c.funder === 'SUPPLIER') funding.SUPPLIER = funding.SUPPLIER.plus(amount); else if (c.funder === 'VOYA') funding.VOYA = funding.VOYA.plus(amount); else if (c.funder === 'AGENT') funding.AGENT = funding.AGENT.plus(amount);
    }
    if (editorV2 && agreementCommission && funding.SUPPLIER.gt(0)) {
      const discountedBasis = Prisma.Decimal.max(0, supplierBasis.minus(funding.SUPPLIER));
      const reduction = commission.minus(commissionFor(discountedBasis));
      commission = commission.minus(reduction);
      vendorPayable = discountedBasis.minus(commission);
      voyaRevenue = voyaRevenue.minus(reduction);
      platformCommercialBase = discountedBasis.plus(channelMarkup);
    }
    const rawPromotionTaxableBase = taxableBase.minus(promotionPreTax);
    const promotionTaxableBase = rawPromotionTaxableBase.lessThan(0) ? D(0) : rawPromotionTaxableBase;
    let preTaxTax = taxMode === 'EXCLUSIVE' ? roundCurrency(promotionTaxableBase.times(D(tax?.rate)).div(100), roundingPolicy) : taxMode === 'INCLUSIVE' ? roundCurrency(promotionTaxableBase.minus(promotionTaxableBase.div(D(1).plus(D(tax?.rate || 0).div(100)))), roundingPolicy) : D(0);
    let finalAmount = (taxMode === 'INCLUSIVE' ? agentFacingPreTax.minus(promotionPreTax) : agentFacingPreTax.minus(promotionPreTax).plus(preTaxTax)).minus(promotionPostTax).toDecimalPlaces(2);
    const standardPercent = version?.agreementCommissionBeforeBoost;
    const boostPoints = agreementCommission && Number.isFinite(standardPercent) ? Number(version.supplierCommissionPercent) - standardPercent : 0;
    let agentBoostDiscount = D(0);
    if (input.channel === 'VOYA_AGENT' && boostPoints > 0) {
      const basisAfterPromotion = Prisma.Decimal.max(0, supplierBasis.minus(funding.SUPPLIER));
      const standardCommission = basisAfterPromotion.times(D(standardPercent)).div(100).toDecimalPlaces(commissionPrecision);
      const roomAboveFloor = finalAmount.minus(vendorPayable.times('1.05').toDecimalPlaces(2, Prisma.Decimal.ROUND_UP));
      const availableRevenue = voyaRevenue.minus(agentCommission).minus(funding.VOYA);
      agentBoostDiscount = Prisma.Decimal.max(0, Prisma.Decimal.min(commission.minus(standardCommission), roomAboveFloor, availableRevenue));
      finalAmount = finalAmount.minus(agentBoostDiscount);
      agentFacingPreTax = agentFacingPreTax.minus(agentBoostDiscount);
      voyaRevenue = voyaRevenue.minus(agentBoostDiscount);
    }
    const minimumSellingPrice = version?.supplierModel === 'NET_RATE'
      ? vendorPayable : vendorPayable.times(1.05).toDecimalPlaces(2, Prisma.Decimal.ROUND_UP);
    if (editorV2 && finalAmount.lessThan(minimumSellingPrice)) add('SELLING_PRICE_FLOOR');
    const ticketAmount = finalAmount;
    const addOnLines = (input.pricedAddOns || []).map(item => {
      const gross = D(item.price).times(item.quantity);
      const taxFactor = D(1).plus(D(tax?.rate).div(100));
      const taxPart = taxMode === 'NONE' ? D(0) : roundCurrency(gross.minus(gross.div(taxFactor)), roundingPolicy);
      const supplierNet = gross.minus(taxPart);
      const cut = version?.supplierModel === 'COMMISSIONABLE' ? roundCurrency(supplierNet.times(D(version.supplierCommissionPercent)).div(100)) : D(0);
      supplierBasis = supplierBasis.plus(supplierNet);
      commission = commission.plus(cut);
      vendorPayable = vendorPayable.plus(supplierNet.minus(cut));
      voyaRevenue = voyaRevenue.plus(cut);
      platformCommercialBase = platformCommercialBase.plus(supplierNet);
      agentFacingPreTax = agentFacingPreTax.plus(taxMode === 'INCLUSIVE' ? gross : supplierNet);
      preTaxTax = preTaxTax.plus(taxPart);
      finalAmount = finalAmount.plus(gross);
      return { ...item, amount: money(gross), taxAmount: money(taxPart), supplierCommission: money(cut), vendorPayable: money(supplierNet.minus(cut)) };
    });
    const appliedRules: AppliedRule[] = rules.map((r) => { const v = r.rule.versions?.[0] || r.rule; return { ruleId: r.rule.id, ruleVersionId: v.id, kind: r.rule.kind, scope: r.rule.scopeType, priority: v.priority, stackingMode: v.stackingMode, effectiveFrom: v.effectiveFrom, effectiveTo: v.effectiveTo, config: r.config }; });
    const ready = reasons.length === 0 && commercialEligibility !== 'DENIED' && commercialEligibility !== 'UNCONFIGURED';
    const markup = markupRule ? {
      channelMarkup: { percent: markupRule.config.percent, amount: money(channelMarkup), capped: channelMarkup.lt(requestedChannelMarkup) },
    } : {};
    return {
      ...markup, ready, reasonCodes: reasons, ratePlanCommercialVersionId: version?.id, commercialVersionNumber: version?.versionNumber,
      currency: version?.currency || 'INR', pricingUnit: version?.pricingUnit, bookingMode: version?.bookingMode,
      supplier: { model: version?.supplierModel, grossBasis: money(supplierBasis), commission: money(commission), vendorPayable: money(vendorPayable) },
      voya: { model: voyaModel, revenue: money(voyaRevenue),
        revenueSource: agreementCommission ? 'VENDOR_AGREEMENT' : voyaConfig ? 'PRICING_RULE' : undefined },
      agent: { model: agentModel, markup: money(agentMarkup), commission: money(agentCommission), facingAmount: money(agentFacingPreTax) },
      tax: { mode: taxMode, amount: money(preTaxTax), context: tax ? {
        rate: tax.rate, taxableBase: tax.taxableBase, accountableParty: tax.accountableParty, roundingPolicy,
      } : undefined },
      promotionAmount: money(promotionPreTax.plus(promotionPostTax)), promotionFunder, promotionApplicationStage: promotionStage,
      promotionFundingBreakdown: Object.fromEntries(Object.entries(funding).map(([key, value]) => [key, money(value)])),
      foc: { applied: focApplied, freeChargeableQuantity, discountAmount: money(focDiscount), funder: focFunder },
      commercialEligibility, agentFacingAmount: money(agentFacingPreTax), focAmount: money(focDiscount),
      commissionBoostPoints: boostPoints, agentBoostDiscount: money(agentBoostDiscount), finalAmount: money(finalAmount),
      appliedRules, calculationInputs: input,
      calculationOutputs: {
        ...markup, ...(comparisonMrp?.gt(ticketAmount) ? { ticketMrp: money(comparisonMrp) } : {}),
        ...(addOnLines.length ? { addOns: addOnLines, ticketAmount: money(ticketAmount) } : {}),
        supplierBasis: money(supplierBasis), supplierCommission: money(commission), vendorPayable: money(vendorPayable),
        voyaRevenue: money(voyaRevenue), platformCommercialBase: money(platformCommercialBase), agentMarkup: money(agentMarkup),
        agentCommission: money(agentCommission), agentFacingPreTax: money(agentFacingPreTax), agentBoostDiscount: money(agentBoostDiscount),
        promotionPreTax: money(promotionPreTax), taxableBase: money(promotionTaxableBase), taxAmount: money(preTaxTax),
        promotionPostTax: money(promotionPostTax), finalAmount: money(finalAmount), visitorCategory: input.visitorCategory ?? null,
        visitorEligibilityBasis: visitorPayload.visitorEligibilityBasis ?? null, visitorVerificationMode: visitorPayload.visitorVerificationMode ?? null,
      },
    };
  }
}
