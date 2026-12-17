import { CommercialService } from './commercial.service';
import { CommercialCalculatorService } from './commercial-calculator.service';

describe('Vendor base price estimate', () => {
  const scope = { productId: 'p1', tenantId: 'vendor1', revisionId: null };
  const rule = (kind: string, config: object) => ({
    id: kind, kind, scopeType: 'GLOBAL',
    versions: [{ id: kind + '-v1', priority: 0, stackingMode: 'EXCLUSIVE', config }],
  });
  const service = (withTax = true) => new CommercialService({
    distributionChannel: { findUnique: jest.fn().mockResolvedValue(null) },
    commercialRule: { findMany: jest.fn().mockResolvedValue([
      rule('VOYA_REVENUE', { model: 'MARKUP_PERCENT', percent: '20' }),
      ...(withTax ? [rule('TAX', { mode: 'NONE' })] : []),
    ]) },
  } as any, {} as any, {} as any, new CommercialCalculatorService());

  it.each(['PER_UNIT', 'GROUP'] as const)('caps guest prices at MRP on %s net rates and keeps the payout separate', async pricingUnit => {
    const result = await service().vendorBasePricePreview(scope, { serviceDate: '2027-02-01', pricingUnit,
      rows: [{ ticket: 'GROUP', band: 'indian', amount: '800', mrp: '900' }] },
    { currency: 'INR', supplierModel: 'NET_RATE', supplierCommissionPercent: null });
    expect(result).toEqual({ currency: 'INR', commissionPercent: null,
      rows: [{ ticket: 'GROUP', band: 'indian', guestPays: '900.00', youReceive: '800.00' }] });
  });

  it('uses agreement rounding and quotes each visitor input independently', async () => {
    const result = await service().vendorBasePricePreview(scope, { serviceDate: '2027-02-01', pricingUnit: 'PER_PERSON',
      rows: [
        { ticket: 'ADULT', band: 'indian', amount: '810' },
        { ticket: 'ADULT', band: 'saarc', amount: '1100' },
      ] }, { currency: 'INR', supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: 15 });
    expect(result.rows).toEqual([
      { ticket: 'ADULT', band: 'indian', guestPays: '810.00', youReceive: '688.00', commission: '122.00' },
      { ticket: 'ADULT', band: 'saarc', guestPays: '1100.00', youReceive: '935.00', commission: '165.00' },
    ]);
  });

  it('leaves guest price blank when the quote is incomplete', async () => {
    const result = await service(false).vendorBasePricePreview(scope, { serviceDate: '2027-02-01', pricingUnit: 'PER_PERSON',
      rows: [{ ticket: 'ADULT', band: 'indian', amount: '800', mrp: '1000' }] },
    { currency: 'INR', supplierModel: 'NET_RATE', supplierCommissionPercent: null });
    expect(result.rows[0]).toEqual({ ticket: 'ADULT', band: 'indian', guestPays: null, youReceive: '800.00' });
  });
});

describe('CommercialService transaction client seam', () => {
  it('uses date overrides and vendor promotions without reserving promotion inventory', async () => {
    const db = {
      ratePlanCalendarPrice: { findMany: async () => [{slotKey:'noon',prices:{ADULT:'800'}}] },
      promotion: { findFirst: async () => ({id:'promo', discountPercent:10,maxDiscountedBookings:10}) },
      $queryRaw: jest.fn().mockResolvedValue([{count:1}]),
    };
    const calculator = { calculate: jest.fn((input,version,rules) => ({
      ready:true,finalAmount:String(Number(version.travellerPrices[0].amount)*(rules.length ? 0.9 : 1)*input.travellers[0].quantity),
      calculationOutputs:{},promotionAmount:'160' })) };
    const service = Object.assign(Object.create(CommercialService.prototype), { calculator, prisma:db, resolveRules: async () => [] });
    const version = { pricingUnit:'PER_PERSON', supplierModel:'NET_RATE', currency:'INR', travellerPrices:[{ travellerType:'ADULT',amount:'600' }] };
    const result = await service.guestListingPrices({ratePlanId:'plan',serviceDate:new Date('2027-01-01'),slotCode:'noon',scheduleTemplateId:'s'},
      [version],0,{productId:'p',limits:{min:1,max:4,available:3,unit:'PERSON',adults:1,ages:[],rules:[]},extras:[],
      basket:JSON.stringify({counts:{ADULT:2},addOns:[]})});
    expect(result.estimate).toMatchObject({total:'1440',savings:'160'});
    expect(result.prices[0]).not.toHaveProperty('net');
    expect(JSON.stringify(db.$queryRaw.mock.calls)).not.toContain('FOR UPDATE');
  });

  it('returns only public prices and MRPs, with no net fallback for incomplete quotes', async () => {
    const calculator = { calculate: jest.fn(({visitorCategory}) => ({
      ready: visitorCategory === 'INDIAN', finalAmount: '880', supplier: { vendorPayable: '600' },
    })) };
    const service = Object.assign(Object.create(CommercialService.prototype), { calculator, resolveRules: async () => [] });
    const version = { pricingUnit: 'PER_PERSON', currency: 'INR', travellerPrices: [{ travellerType: 'ADULT', amount: '600' }],
      sourcePayload: { visitorPrices: [{ travellerType: 'ADULT', categoryMrp: { indian: '900', saarc: '990' } }] } };
    const result = await service.guestListingPrices({ ratePlanId: 'plan', serviceDate: new Date('2027-04-01') }, [version]);
    expect(result.prices).toEqual([
      { ticket: 'ADULT', band: 'indian', amount: '880', currency: 'INR', mrp: '900' },
      { ticket: 'ADULT', band: 'saarc', amount: null, currency: 'INR', mrp: '990' },
    ]);
    expect(JSON.stringify(result)).not.toContain('600');
  });
  it('persists imported MRP proof metadata on the commercial version', async () => {
    const version = { id: 'cv-import', versionNumber: 1, status: 'DRAFT' };
    const tx: any = { $queryRaw: jest.fn(), ratePlanCommercialVersion: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue(version) } };
    const plan = { id: 'rp1', currency: 'INR' };
    const prisma: any = { ratePlan: { findFirst: jest.fn().mockResolvedValue(plan) }, $transaction: jest.fn(async (callback: any) => callback(tx)) };
    const audit: any = { write: jest.fn().mockResolvedValue(undefined) };
    const outbox: any = { enqueue: jest.fn().mockResolvedValue(undefined) };
    const service = new CommercialService(prisma, audit, outbox, {} as any);

    await service.createVersion({ sub: 'vendor-1', tenantId: 'tenant-1' } as any, 'rp1', {
      effectiveFrom: '2026-11-04T00:00:00.000Z', sourcePayload: { mrpMode: 'YES', mrpAmount: '2200', mrpProof: 'https://supplier.example/rate-board' },
    } as any);

    expect(tx.ratePlanCommercialVersion.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ sourcePayload: { mrpMode: 'YES', mrpAmount: '2200', mrpProof: 'https://supplier.example/rate-board' } }) }));
  });

  it('creates a commercial rule and its initial draft version in one transaction', async () => {
    const rule = { id: 'rule-1', code: 'MARGIN-P1', kind: 'VOYA_REVENUE', scopeType: 'PRODUCT' };
    const version = { id: 'version-1', ruleId: 'rule-1', versionNumber: 1, status: 'DRAFT' };
    const tx: any = { commercialRule: { create: jest.fn().mockResolvedValue(rule) }, commercialRuleVersion: { create: jest.fn().mockResolvedValue(version) } };
    const prisma: any = { product: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) }, $transaction: jest.fn(async (callback: any) => callback(tx)) };
    const audit: any = { write: jest.fn().mockResolvedValue(undefined) };
    const outbox: any = { enqueue: jest.fn().mockResolvedValue(undefined) };
    const service = new CommercialService(prisma, audit, outbox, {} as any);
    await expect(service.createRuleWithInitialVersion({ sub: 'admin-1' } as any, {
      rule: { code: 'MARGIN-P1', name: 'Product margin', kind: 'VOYA_REVENUE' as any, scopeType: 'PRODUCT' as any, productId: 'p1' },
      version: { effectiveFrom: '2026-11-03T00:00:00.000Z', priority: 0, stackingMode: 'EXCLUSIVE' as any, config: { model: 'MARKUP_PERCENT', percent: '12.5' } },
    })).resolves.toEqual({ rule, version });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.commercialRule.create).toHaveBeenCalledTimes(1);
    expect(tx.commercialRuleVersion.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ ruleId: 'rule-1', versionNumber: 1, createdById: 'admin-1' }) }));
    expect(audit.write).toHaveBeenCalledTimes(2);
    expect(outbox.enqueue).toHaveBeenCalledTimes(2);
  });

  it('uses one supplied client for plan, version, rule and agent-group lookups', async () => {
    const activeVersion: any = { id: 'cv1', versionNumber: 1, effectiveFrom: new Date('2026-01-01'), effectiveTo: null, status: 'ACTIVE' };
    const plan: any = { id: 'rp1', variant: { product: { id: 'p1', tenantId: 'vendor1' } } };
    const root: any = { ratePlan: { findUnique: jest.fn(() => { throw new Error('root plan lookup'); }) }, ratePlanCommercialVersion: { findMany: jest.fn(() => { throw new Error('root version lookup'); }) }, commercialRule: { findMany: jest.fn(() => { throw new Error('root rule lookup'); }) }, agentGroupMember: { findMany: jest.fn(() => { throw new Error('root group lookup'); }) } };
    const tx: any = { ratePlan: { findUnique: jest.fn().mockResolvedValue(plan) }, ratePlanCommercialVersion: { findMany: jest.fn().mockResolvedValue([activeVersion]) }, commercialRule: { findMany: jest.fn().mockResolvedValue([]) }, agentGroupMember: { findMany: jest.fn().mockResolvedValue([]) } };
    const calculator: any = { calculate: jest.fn().mockReturnValue({ ready: true, reasonCodes: [], finalAmount: '100.00' }) };
    const service = new CommercialService(root, {} as any, {} as any, calculator);
    const result = await service.evaluateInternal({ ratePlanId: 'rp1', serviceDate: new Date('2026-09-01'), units: 1, travellers: [], agentTenantId: 'agent1' }, tx);
    expect(result.finalAmount).toBe('100.00'); expect(tx.ratePlan.findUnique).toHaveBeenCalled(); expect(tx.ratePlanCommercialVersion.findMany).toHaveBeenCalled(); expect(tx.commercialRule.findMany).toHaveBeenCalled(); expect(tx.agentGroupMember.findMany).toHaveBeenCalled(); expect(calculator.calculate).toHaveBeenCalled();
  });

  it('adds an eligible vendor promotion to the shared quote calculation rules', async () => {
    const service = Object.create(CommercialService.prototype) as any;
    const promotion = { id: 'promo-1', name: 'Early sale', promotionType: 'EARLY_BIRD', discountPercent: 15, conditionValue: 2, startsAt: new Date('2026-11-10T00:00:00Z'), endsAt: new Date('2026-11-10T23:59:59Z'), validWeekdays: [], stackWithPlatform: false, maxDiscountedBookings: null };
    const rules: any[] = [];
    jest.useFakeTimers().setSystemTime(new Date('2026-11-01T00:00:00Z'));
    try {
      await service.appendVendorPromotion(rules, 'p1', { serviceDate: new Date('2026-11-10T00:00:00Z'), travellers: [{ travellerType: 'ADULT', quantity: 2 }] }, { promotion: { findFirst: jest.fn().mockResolvedValue(promotion) } });
    } finally { jest.useRealTimers(); }
    expect(rules).toHaveLength(1);
    expect(rules[0].config).toMatchObject({ discountType: 'PERCENT', value: '15', funder: 'SUPPLIER', vendorPromotionId: 'promo-1' });
  });

  it.each(['EARLY_BIRD', 'GROUP_DISCOUNT'])('skips a legacy %s promotion with no booking condition', async promotionType => {
    const service = Object.create(CommercialService.prototype) as any;
    const rules: any[] = [];
    await service.appendVendorPromotion(rules, 'p1', { serviceDate: new Date(), travellers: [{ quantity: 4 }] }, {
      promotion: { findFirst: jest.fn().mockResolvedValue({ id: 'legacy', promotionType, conditionValue: null, discountPercent: 10 }) },
    });
    expect(rules).toHaveLength(0);
  });

  it('preserves fixed discounts for eligible group offers', async () => {
    const service = Object.create(CommercialService.prototype) as any;
    const promotion = { id: 'group', promotionType: 'GROUP_DISCOUNT', discountPercent: '0', discountAmount: '200',
      conditionValue: 3, validWeekdays: [], startsAt: new Date(), endsAt: new Date() };
    const rules: any[] = [];
    await service.appendVendorPromotion(rules, 'p1', { serviceDate: new Date(), travellers: [{ quantity: 3 }] },
      { promotion: { findFirst: jest.fn().mockResolvedValue(promotion) } });
    expect(rules[0].config).toMatchObject({ discountType: 'FIXED', value: '200' });
  });

  it('does not apply last-minute offers without an activity start timestamp', async () => {
    const service = Object.create(CommercialService.prototype) as any;
    const promotion = { id: 'promo-late', name: 'Last minute', promotionType: 'LAST_MINUTE', discountPercent: 10, conditionValue: 6, startsAt: new Date('2026-11-10T00:00:00Z'), endsAt: new Date('2026-11-10T23:59:59Z'), validWeekdays: [], stackWithPlatform: false, maxDiscountedBookings: null };
    const rules: any[] = [];
    await service.appendVendorPromotion(rules, 'p1', { serviceDate: new Date('2026-11-10T00:00:00Z'), travellers: [{ travellerType: 'ADULT', quantity: 1 }] }, { promotion: { findFirst: jest.fn().mockResolvedValue(promotion) } });
    expect(rules).toHaveLength(0);
  });
});
