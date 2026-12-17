import { CommercialService } from './commercial.service';
import { CommercialCalculatorService } from './commercial-calculator.service';

const tax = (mode = 'NONE', rate = '0') => ({ rule: { id: 'tax', kind: 'TAX', scopeType: 'GLOBAL', versions: [{ id: 'tax-v1', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { mode, rate, taxableBase: 'AGENT_PRE_TAX', accountableParty: 'NONE', roundingPolicy: 'HALF_UP' } });
const voya = (config: any = { model: 'MARKUP_FIXED', fixedAmount: '0' }) => ({ rule: { id: 'voya', kind: 'VOYA_REVENUE', scopeType: 'GLOBAL', versions: [{ id: 'voya-v1', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config });
const version = (overrides: any = {}) => ({ id: 'v1', versionNumber: 1, currency: 'INR', supplierModel: 'NET_RATE', pricingUnit: 'PER_PERSON', supplierBaseAmount: '100', bookingMode: 'INSTANT', travellerPrices: [{ travellerType: 'ADULT', amount: '100' }], ...overrides });
const input = (overrides: any = {}) => ({ ratePlanId: 'rp', serviceDate: new Date('2026-09-11'), units: 1, travellers: [{ travellerType: 'ADULT', quantity: 2 }], ...overrides });

describe('CommercialCalculatorService Phase 3.1 correctness', () => {
  const calculator = new CommercialCalculatorService();
  const channel = { rule: { kind: 'CHANNEL_MARKUP', id: 'mmt', scopeType: 'GLOBAL', versions: [{ id: 'mmt-v1' }] },
    config: { percent: '8' } };

  it('adds a selected channel premium on top of the base selling price before tax', () => {
    const plan = version({ supplierBaseAmount: '1000', travellerPrices: [{ travellerType: 'ADULT', amount: '1000' }] });
    const rules = [voya({ model: 'MARKUP_PERCENT', percent: '12' }), tax('EXCLUSIVE', '5')];
    const terms = input({ agentFacingRequired: false, travellers: [{ travellerType: 'ADULT', quantity: 1 }] });
    const base = calculator.calculate({ ...terms, channel: 'VOYA_WEB' }, plan, rules);
    const mmt = calculator.calculate({ ...terms, channel: 'MMT' }, plan, [...rules, channel]);
    expect(base).toMatchObject({ finalAmount: '1176.00', voya: { revenue: '120.00', revenueSource: 'PRICING_RULE' } });
    expect(base).not.toHaveProperty('channelMarkup');
    expect(mmt).toMatchObject({
      finalAmount: '1270.08', tax: { amount: '60.48' }, supplier: { vendorPayable: '1000.00' },
      voya: { revenue: '209.60' }, channelMarkup: { percent: '8', amount: '89.60', capped: false },
    });
  });

  it('shows the markup actually retained when a commissionable ticket is capped', () => {
    const plan = version({ supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '15',
      supplierBaseAmount: '1500', travellerPrices: [{ travellerType: 'ADULT', amount: '1500' }],
      sourcePayload: { agreementPricing: true, editorV2: true, ticketMrp: { ADULT: '1550' } },
    });
    const quote = calculator.calculate(input({ channel: 'MMT', agentFacingRequired: false,
      travellers: [{ travellerType: 'ADULT', quantity: 1 }],
    }), plan, [voya(), channel, tax()]);
    expect(quote).toMatchObject({
      ready: true, finalAmount: '1550.00', supplier: { commission: '225.00', vendorPayable: '1275.00' },
      voya: { revenue: '275.00', revenueSource: 'VENDOR_AGREEMENT' }, channelMarkup: { percent: '8', amount: '50.00', capped: true },
    });
  });

  it('caps markup with the chosen category MRP and rejects an unselected category', () => {
    const terms = version({ sourcePayload: { editorV2: true, ticketMrp: { ADULT: '110' }, visitorPrices: [
      { travellerType: 'ADULT', indian: '100', foreign: '200', categoryMrp: { indian: '110', foreign: '205' } },
    ] } });
    const rules = [voya({ model: 'MARKUP_FIXED', fixedAmount: '50' }), tax()];
    const price = (visitorCategory: string) => calculator.calculate(input({ visitorCategory, agentFacingRequired: false, channel: 'VOYA_WEB' }), terms, rules);
    expect(price('INDIAN').finalAmount).toBe('220.00');
    expect(price('FOREIGN').finalAmount).toBe('410.00');
    expect(price('FOREIGN').ready).toBe(true);
    expect(price('SAARC').reasonCodes).toContain('VISITOR_CATEGORY_NOT_CONFIGURED');
  });

  it('accepts net-rate MRP equality and keeps the vendor payable whole when capping markup', () => {
    const terms = version({ sourcePayload: { editorV2: true, ticketMrp: { ADULT: '100' } } });
    const rules = [voya({ model: 'MARKUP_FIXED', fixedAmount: '20' }), tax()];
    const webInput = input({ agentFacingRequired: false, channel: 'VOYA_WEB' });
    const quote = calculator.calculate(webInput, terms, rules);
    expect(quote.ready).toBe(true);
    expect(quote.finalAmount).toBe('200.00');
    expect(quote.supplier?.vendorPayable).toBe('200.00');
    expect(quote.voya?.revenue).toBe('0.00');
    const belowNet = calculator.calculate(webInput, {
      ...terms, sourcePayload: { ...terms.sourcePayload, ticketMrp: { ADULT: '99.99' } },
    }, rules);
    expect(belowNet.ready).toBe(false);
    expect(belowNet.reasonCodes).toContain('SELLING_PRICE_FLOOR');
  });

  it('calculates per-person net basis', () => expect(calculator.calculate(input(), version(), []).supplier).toMatchObject({ grossBasis: '200.00', vendorPayable: '200.00' }));
  it('uses the configured visitor category price and requires configured verification', () => {
    const configured = version({ travellerPrices: [{ travellerType: 'ADULT', amount: '100' }], sourcePayload: { visitorPrices: [{ travellerType: 'ADULT', indian: '80', foreign: '150' }], visitorEligibilityBasis: 'RESIDENCY', visitorVerificationMode: 'DOCUMENT_AT_BOOKING' } });
    const unverified = calculator.calculate(input({ visitorCategory: 'FOREIGN' }), configured, [voya(), tax()]);
    expect(unverified.supplier?.grossBasis).toBe('300.00');
    expect(unverified.reasonCodes).toContain('VISITOR_ELIGIBILITY_VERIFICATION_REQUIRED');
    const verified = calculator.calculate(input({ visitorCategory: 'INDIAN', visitorEligibilityVerified: true }), configured, [voya(), tax()]);
    expect(verified.supplier?.grossBasis).toBe('160.00');
    expect(verified.reasonCodes).not.toContain('VISITOR_ELIGIBILITY_VERIFICATION_REQUIRED');
  });
  it('calculates per-booking units', () => expect(calculator.calculate(input({ units: 3 }), version({ pricingUnit: 'PER_BOOKING', supplierBaseAmount: '125' }), []).supplier?.grossBasis).toBe('375.00'));
  it('applies the matching activity rate-period adjustment', () => {
    const result = calculator.calculate(input({ serviceDate: new Date('2026-12-20') }), version({ sourcePayload: { ratePeriods: [{ name: 'Peak', from: '2026-12-01', to: '2026-12-31', days: 'WEEKENDS', adjustmentType: 'PERCENT', adjustmentValue: '10' }] } }), []);
    expect(result.supplier?.grossBasis).toBe('220.00');
  });
  it('enforces maximum passengers per resource for vehicle pricing', () => {
    const result = calculator.calculate(input({ units: 1, travellers: [{ travellerType: 'ADULT', quantity: 8 }] }), version({ pricingUnit: 'PER_UNIT', supplierBaseAmount: '3500', sourcePayload: { maxPassengersPerResource: 7 } }), []);
    expect(result.reasonCodes).toContain('RESOURCE_PASSENGER_LIMIT_EXCEEDED');
    expect(result.ready).toBe(false);
  });
  it('calculates commissionable supplier terms', () => expect(calculator.calculate(input(), version({ supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '10' }), []).supplier).toMatchObject({ commission: '20.00', vendorPayable: '180.00' }));
  it('rounds commission per whole-rupee ticket and keeps the GST-inclusive guest price', () => {
    const result = calculator.calculate(input(), version({
      supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '10',
      travellerPrices:[{ travellerType:'ADULT', amount:'855' }], sourcePayload:{agreementPricing:true},
    }), [voya({model:'MARKUP_FIXED',fixedAmount:'120'}),tax('EXCLUSIVE','10')]);
    expect(result.supplier).toMatchObject({grossBasis:'1710.00',commission:'172.00',vendorPayable:'1538.00'});
    expect(result.voya?.revenue).toBe('172.00');
    expect(result.finalAmount).toBe('1710.00');
  });

  it('caps the marked-up commission ticket without reducing the vendor payout', () => {
    const commissioned = version({
      supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '12',
      travellerPrices: [{ travellerType: 'ADULT', amount: '920' }],
      sourcePayload: { editorV2: true, agreementPricing: true, ticketMrp: { ADULT: '1000' } },
    });
    const result = calculator.calculate(input({ travellers: [{ travellerType: 'ADULT', quantity: 1 }] }), commissioned,
      [voya(), tax('EXCLUSIVE', '5'), { rule: { kind: 'AGENT_COMMERCIAL', versions: [{ id: 'agent-v1' }] }, config: { model: 'NET_PLUS_MARKUP', markupAmount: '250' } }]);
    expect(result.finalAmount).toBe('1000.00');
    expect(result.supplier?.vendorPayable).toBe('810.00');
    expect(result.agent?.markup).toBe('80.00');
  });

  it('uses the selected visitor selling price as a commission ticket cap when MRP is blank', () => {
    const commissioned = version({
      supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '10',
      sourcePayload: { editorV2: true, agreementPricing: true,
        visitorPrices: [{ travellerType: 'ADULT', indian: '100', foreign: '150', saarc: '125' }] },
    });
    const agent = { rule: { kind: 'AGENT_COMMERCIAL', versions: [{ id: 'agent-v1' }] },
      config: { model: 'NET_PLUS_MARKUP', markupAmount: '200' } };
    const result = calculator.calculate(input({
      visitorCategory: 'FOREIGN', visitorEligibilityVerified: true,
      travellers: [{ travellerType: 'ADULT', quantity: 1 }],
    }), commissioned, [voya(), tax(), agent]);
    expect(result.finalAmount).toBe('150.00');
    expect(result.supplier?.vendorPayable).toBe('135.00');
    expect(result.agent?.markup).toBe('0.00');
    expect(result.calculationOutputs).not.toHaveProperty('ticketMrp');
  });

  it('recalculates commission on the supplier-funded discount and retains the comparison price', () => {
    const commissioned = version({
      supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '15',
      travellerPrices: [{ travellerType: 'ADULT', amount: '920' }],
      sourcePayload: { editorV2: true, agreementPricing: true, ticketMrp: { ADULT: '1200' } },
    });
    const rules = [voya(), tax(), { rule: { kind: 'PROMOTION', versions: [{ id: 'offer-v1' }] },
      config: { discountType: 'PERCENT', value: '10', funder: 'SUPPLIER', applicationStage: 'POST_TAX' } }];
    const result = calculator.calculate(input({ travellers: [{ travellerType: 'ADULT', quantity: 1 }] }), commissioned, rules);
    expect(result.finalAmount).toBe('828.00');
    expect(result.supplier).toMatchObject({ commission: '124.00', vendorPayable: '704.00' });
    expect(result.calculationOutputs).toMatchObject({ ticketMrp: '1200.00' });
    expect(result.voya?.revenue).toBe('124.00');
    const agent = { rule: { kind: 'AGENT_COMMERCIAL', versions: [{ id: 'agent-v1' }] }, config: { model: 'NET_PLUS_MARKUP', markupAmount: '200' } };
    const agentQuote = calculator.calculate(input({ travellers: [{ travellerType: 'ADULT', quantity: 1 }] }), commissioned, [...rules, agent]);
    expect(agentQuote.finalAmount).toBe('1028.00');
    expect(agentQuote.supplier).toMatchObject({ commission: '124.00', vendorPayable: '704.00' });
    expect(agentQuote.promotionAmount).toBe('92.00');

    rules[2].config.funder = 'VOYA';
    const platformDiscount = calculator.calculate(input({ travellers: [{ travellerType: 'ADULT', quantity: 1 }] }), commissioned, rules);
    expect(platformDiscount.supplier).toMatchObject({ commission: '138.00', vendorPayable: '782.00' });
    const fullPlatformCoupon = { ...rules[2], config: { ...rules[2].config, value: '100' } };
    const vendorCoupon = { ...rules[2], config: { ...rules[2].config, funder: 'SUPPLIER' } };
    const exhausted = calculator.calculate(input({ travellers: [{ travellerType: 'ADULT', quantity: 1 }] }), commissioned, [voya(), tax(), fullPlatformCoupon, vendorCoupon]);
    expect(exhausted.finalAmount).toBe('0.00');
    expect(exhausted.reasonCodes).toContain('SELLING_PRICE_FLOOR');

  });

  it('rejects unsupported supplier models at calculation', () => expect(calculator.calculate(input(), version({ supplierModel: 'HYBRID' }), []).reasonCodes).toContain('SUPPLIER_MODEL_UNSUPPORTED'));
  it('keeps Voya revenue when applying NET_PLUS_MARKUP', () => { const result = calculator.calculate(input({ agentTenantId: 'a1', travellers: [{ travellerType: 'ADULT', quantity: 1 }] }), version({ supplierBaseAmount: '1000', travellerPrices: [{ travellerType: 'ADULT', amount: '1000' }] }), [voya({ model: 'MARKUP_FIXED', fixedAmount: '150' }), { rule: { id: 'agent', kind: 'AGENT_COMMERCIAL', scopeType: 'AGENT', versions: [{ id: 'av1', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { model: 'NET_PLUS_MARKUP', markupAmount: '100' } }, tax()]); expect(result.voya?.revenue).toBe('150.00'); expect(result.agent).toMatchObject({ markup: '100.00', facingAmount: '1250.00' }); });
  it('does not add selling-price commission twice', () => { const result = calculator.calculate(input({ agentTenantId: 'a1' }), version(), [voya(), { rule: { id: 'agent', kind: 'AGENT_COMMERCIAL', scopeType: 'AGENT', versions: [{ id: 'av1', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { model: 'SELLING_PRICE_COMMISSION', commissionPercent: '10' } }, tax()]); expect(result.agent).toMatchObject({ commission: '20.00', facingAmount: '200.00' }); expect(result.finalAmount).toBe('200.00'); });
  it('extracts inclusive tax without adding it again', () => { const result = calculator.calculate(input(), version(), [voya(), tax('INCLUSIVE', '10')]); expect(result.tax?.amount).toBe('18.18'); expect(result.finalAmount).toBe('200.00'); });
  it('adds exclusive tax', () => { const result = calculator.calculate(input(), version(), [voya(), tax('EXCLUSIVE', '10')]); expect(result.tax?.amount).toBe('20.00'); expect(result.finalAmount).toBe('220.00'); });
  it('requires an applicable tax rule', () => expect(calculator.calculate(input(), version(), [voya()]).reasonCodes).toContain('TAX_CONFIGURATION_MISSING'));
  it('accepts explicit NONE tax configuration', () => { const result = calculator.calculate(input({ agentTenantId: 'a1' }), version(), [voya(), tax() , { rule: { id: 'agent', kind: 'AGENT_COMMERCIAL', scopeType: 'AGENT', versions: [{ id: 'av1', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { model: 'NET_PLUS_MARKUP', markupAmount: '0' } }, { rule: { id: 'elig', kind: 'ELIGIBILITY', scopeType: 'AGENT', versions: [{ id: 'ev1', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { decision: 'ALLOW' } }]); expect(result.reasonCodes).not.toContain('TAX_CONFIGURATION_MISSING'); });
  it('applies PRE_TAX promotion before tax', () => { const result = calculator.calculate(input(), version(), [voya(), tax('EXCLUSIVE', '10'), { rule: { id: 'p', kind: 'PROMOTION', scopeType: 'GLOBAL', versions: [{ id: 'pv', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { discountType: 'FIXED', value: '50', funder: 'VOYA', applicationStage: 'PRE_TAX' } }]); expect(result.calculationOutputs).toMatchObject({ promotionPreTax: '50.00', taxAmount: '15.00' }); expect(result.finalAmount).toBe('165.00'); });
  it('applies POST_TAX promotion after tax', () => { const result = calculator.calculate(input(), version(), [voya(), tax('EXCLUSIVE', '10'), { rule: { id: 'p', kind: 'PROMOTION', scopeType: 'GLOBAL', versions: [{ id: 'pv', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { discountType: 'FIXED', value: '50', funder: 'VOYA', applicationStage: 'POST_TAX' } }]); expect(result.calculationOutputs).toMatchObject({ taxAmount: '20.00', promotionPostTax: '50.00' }); expect(result.finalAmount).toBe('170.00'); });
  it('caps stacked discounts at the amount due so a quote cannot go negative', () => { const result = calculator.calculate(input(), version(), [voya(), tax(), ...[1, 2].map((id) => ({ rule: { id: `p${id}`, kind: 'PROMOTION', scopeType: 'PRODUCT', versions: [{ id: `pv${id}`, priority: 0, stackingMode: 'STACK', effectiveFrom: '2026-09-01' }] }, config: { discountType: 'FIXED', value: '500', funder: 'SUPPLIER', applicationStage: 'POST_TAX' } }))]); expect(result.finalAmount).toBe('0.00'); expect(result.promotionAmount).toBe('200.00'); });
  it('returns promotion funder and breakdown', () => { const result = calculator.calculate(input(), version(), [voya(), tax(), { rule: { id: 'p', kind: 'PROMOTION', scopeType: 'GLOBAL', versions: [{ id: 'pv', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { discountType: 'FIXED', value: '20', funder: 'VOYA', applicationStage: 'POST_TAX' } }]); expect(result.promotionFunder).toBe('VOYA'); expect(result.promotionFundingBreakdown.VOYA).toBe('20.00'); });
  it('handles shared promotion funding', () => { const result = calculator.calculate(input(), version(), [voya(), tax(), { rule: { id: 'p', kind: 'PROMOTION', scopeType: 'GLOBAL', versions: [{ id: 'pv', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { discountType: 'FIXED', value: '20', funder: 'SHARED', applicationStage: 'POST_TAX', funding: { vendorPercent: '50', voyaPercent: '50', agentPercent: '0' } } }]); expect(result.promotionFundingBreakdown).toMatchObject({ SUPPLIER: '10.00', VOYA: '10.00' }); });
  it('applies FOC only after threshold', () => { const rule = { rule: { id: 'f', kind: 'FOC', scopeType: 'GLOBAL', versions: [{ id: 'fv', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { enabled: true, qualifyingQuantity: 10, freeQuantity: 1, appliesTo: 'ADULT', funder: 'SUPPLIER' } }; expect(calculator.calculate(input({ travellers: [{ travellerType: 'ADULT', quantity: 9 }] }), version(), [voya(), tax(), rule]).foc).toMatchObject({ applied: false, freeChargeableQuantity: 0 }); expect(calculator.calculate(input({ travellers: [{ travellerType: 'ADULT', quantity: 10 }] }), version(), [voya(), tax(), rule]).foc).toMatchObject({ applied: true, freeChargeableQuantity: 1, discountAmount: '100.00' }); });
  it('does not make an FOC booking zero', () => { const rule = { rule: { id: 'f', kind: 'FOC', scopeType: 'GLOBAL', versions: [{ id: 'fv', priority: 1, stackingMode: 'EXCLUSIVE', effectiveFrom: '2026-09-01' }] }, config: { enabled: true, qualifyingQuantity: 10, freeQuantity: 1, appliesTo: 'ADULT', funder: 'SUPPLIER' } }; expect(calculator.calculate(input({ travellers: [{ travellerType: 'ADULT', quantity: 10 }] }), version(), [voya(), tax(), rule]).finalAmount).toBe('900.00'); });
  it('reports unsupported FOC pricing unit', () => { const rule = { rule: { id: 'f', kind: 'FOC', scopeType: 'GLOBAL', versions: [{ id: 'fv' }] }, config: { enabled: true, qualifyingQuantity: 2, freeQuantity: 1, appliesTo: 'ADULT', funder: 'SUPPLIER' } }; expect(calculator.calculate(input(), version({ pricingUnit: 'PER_BOOKING' }), [voya(), tax(), rule]).reasonCodes).toContain('FOC_UNSUPPORTED_PRICING_UNIT'); });
  it('resolves eligibility ALLOW/DENY/UNCONFIGURED result states', () => { const allow = { rule: { id: 'e', kind: 'ELIGIBILITY', scopeType: 'AGENT', versions: [{ id: 'ev' }] }, config: { decision: 'ALLOW' } }; const deny = { ...allow, config: { decision: 'DENY' } }; expect(calculator.calculate(input({ agentTenantId: 'a' }), version(), [voya(), tax(), allow]).commercialEligibility).toBe('ALLOWED'); expect(calculator.calculate(input({ agentTenantId: 'a' }), version(), [voya(), tax(), deny]).commercialEligibility).toBe('DENIED'); expect(calculator.calculate(input({ agentTenantId: 'a' }), version(), [voya(), tax()]).commercialEligibility).toBe('UNCONFIGURED'); });
  it('supports all canonical booking modes as values', () => { for (const mode of ['INSTANT', 'VENDOR_CONFIRMATION', 'MANUAL_ON_REQUEST']) expect(calculator.calculate(input(), version({ bookingMode: mode }), [voya(), tax()]).bookingMode).toBe(mode); });
  it('reports absent Voya revenue explicitly', () => expect(calculator.calculate(input(), version(), [tax()]).reasonCodes).toContain('VOYA_REVENUE_RULE_MISSING'));
});

describe('Agent promotion breakdown', () => {
  const calculator = new CommercialCalculatorService();
  const party = input({ channel: 'VOYA_AGENT', agentFacingRequired: false });
  const promotion = {
    rule: { id: 'vendor-promotion:promo', kind: 'PROMOTION', versions: [{ id: 'promo-v1' }] },
    config: { vendorPromotionId: 'promo', vendorPromotionName: 'Diwali discount', discountType: 'PERCENT',
      value: '90', funder: 'SUPPLIER', applicationStage: 'POST_TAX' },
  };

  it('quotes the standard and discounted totals for the same two adults and exposes only public display fields', () => {
    const terms = version({ supplierBaseAmount: '850', travellerPrices: [{ travellerType: 'ADULT', amount: '850' }] });
    const quote = calculator.calculate(party, terms, [voya({ model: 'MARKUP_PERCENT', percent: '10' }), tax(), promotion]);
    expect(quote.finalAmount).toBe('187.00');
    expect(CommercialService.prototype.projectForAgent(quote).promotion).toEqual({
      name: 'Diwali discount', originalAmount: '1870.00', savings: '1683.00', discountPercent: '90',
      amount: '1683.00', funder: 'SUPPLIER',
    });
  });

  it('includes the tax change in savings and protects internal rule names', () => {
    const quote = calculator.calculate(party, version(), [voya(), tax('EXCLUSIVE', '10'), {
      rule: { id: 'platform', kind: 'PROMOTION', name: 'Internal note', versions: [{ id: 'fixed-v1' }] },
      config: { discountType: 'FIXED', value: '20', funder: 'VOYA', applicationStage: 'PRE_TAX' },
    }]);
    expect(quote.promotionAmount).toBe('20.00');
    expect(quote.finalAmount).toBe('198.00');
    expect(quote.promotionDisplay).toEqual({
      name: 'Platform promotion', originalAmount: '220.00', savings: '22.00', discountPercent: '10',
    });
  });

  it('uses each traveller rate and omits the comparison on standard offers and other channels', () => {
    const terms = version({ travellerPrices: [{ travellerType: 'ADULT', amount: '100' }, { travellerType: 'CHILD', amount: '40' }] });
    const mixed = { ...party, travellers: [...party.travellers, { travellerType: 'CHILD', quantity: 1 }] };
    const quote = calculator.calculate(mixed, terms, [voya(), tax(), promotion]);
    expect(quote.promotionDisplay).toMatchObject({ originalAmount: '240.00', savings: '216.00' });
    expect(calculator.calculate(mixed, terms, [voya(), tax()]).promotionDisplay).toBeUndefined();
    expect(calculator.calculate({ ...mixed, channel: 'VOYA_WEB' }, terms, [voya(), tax(), promotion]).promotionDisplay).toBeUndefined();
  });
});
