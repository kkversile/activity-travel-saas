import { PricingUnit, UserRole } from '@prisma/client';
import { buildActivityEditorSourcePayload, CatalogueService } from './catalogue.service';
import { attachCatalogueTestOutletAccess } from './catalogue-test-outlet-access';

const vendor = { sub: 'u1', email: 'vendor@test', role: UserRole.VENDOR, tenantId: 't1' } as any;

function makeService() {
  const prisma: any = {
    product: { findFirst: jest.fn() },
    productVariant: { findMany: jest.fn() },
    ratePlan: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return { service: attachCatalogueTestOutletAccess(new CatalogueService(prisma, {} as any, {} as any, {} as any)), prisma };
}

describe('simplified prices and availability editor', () => {
  it('keeps manual ends and rejects sessions crossing a break in the pricing preview', async () => {
    const { service, prisma } = makeService();
    prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', name: 'Standard' }]);
    const slot = { slotCode: 'early', startTime: '10:30', endTime: '12:00', defaultCapacity: 7 };
    const preview = () => service.previewActivityPricesAvailability(vendor, 'p1', { options: [{
      variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '100' }],
      availability: {
        operatingModel: 'MULTIPLE_SLOTS', operatingStart: '09:00', operatingEnd: '18:00', defaultCapacity: 10,
        slotGeneration: { interval: 30, breaks: [{ from: '12:00', to: '13:00' }] }, slots: [slot],
      },
    }] } as any);
    expect((await preview()).errors).toEqual([]);
    expect(slot.endTime).toBe('12:00');
    slot.endTime = '12:01';
    expect((await preview()).errors).toContain('This slot overlaps a break.');
  });

  it.each([false, true])('validates an adult-only patch against every inherited MRP and visitor pair (%s)', async invalid => {
    const { service, prisma } = makeService();
    prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', name: 'Standard' }]);
    prisma.ratePlan.findMany.mockResolvedValue([{ variantId: 'v1', ratePlanCode: 'ACTIVITY-STD', sourcePayload: { createdFromActivityEditor: true }, cancellationRules: [], commercialVersions: [
      { versionNumber: 2, status: 'DRAFT', pricingUnit: 'PER_PERSON', currency: 'INR', effectiveFrom: '2026-12-01', effectiveTo: '2027-01-01', travellerPrices: [{ travellerType: 'ADULT', amount: '100' }, { travellerType: 'INFANT', amount: '0' }], sourcePayload: { mrpMode: 'YES', mrpAmount: '150', visitorPrices: [{ travellerType: 'ADULT', indian: '100', foreign: '140' }] } },
      { versionNumber: 3, status: 'DRAFT', pricingUnit: 'PER_PERSON', currency: 'INR', effectiveFrom: '2027-01-01', effectiveTo: '2027-03-01', travellerPrices: [{ travellerType: 'ADULT', amount: '200' }, { travellerType: 'INFANT', amount: '10' }], sourcePayload: { mrpMode: 'YES', mrpAmount: '250', visitorPrices: [{ travellerType: 'ADULT', indian: '200', foreign: '240' }] } },
    ] }]);
    const result = await service.previewActivityPricesAvailability(vendor, 'p1', { hasDifferentialVisitorPricing: true, options: [{ updateMode: 'PATCH', variantId: 'v1', expectedVersion: 3, effectiveFrom: '2026-12-10', effectiveTo: '2027-02-01', travellerPrices: [{ travellerType: 'ADULT', amount: invalid ? '175' : '125' }] } as any] });
    expect(result.valid).toBe(!invalid);
    expect(result.proposedRates).toHaveLength(2);
    expect(result.proposedRates[0].travellerPrices).toContainEqual({ travellerType: 'INFANT', amount: '0' });
    expect(result.proposedRates[1].travellerPrices).toContainEqual({ travellerType: 'INFANT', amount: '10' });
    if (invalid) expect(result.errors).toContain('Standard: selling prices cannot be above the MRP / gate price');
  });
  it('requires a version and valid dates for field patches', async () => {
    const { service, prisma } = makeService();
    prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', name: 'Standard' }]);
    const result = await service.previewActivityPricesAvailability(vendor, 'p1', { options: [{ updateMode: 'PATCH', variantId: 'v1' } as any] });
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([expect.stringContaining('valid selling start'), expect.stringContaining('reload saved pricing')]));
  });
  it('rejects intersecting cancellation windows and accepts adjacent whole-day windows', async () => {
    const { service, prisma } = makeService();
    prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', name: 'Standard' }]);
    const preview = (secondMinimum: number) => service.previewActivityPricesAvailability(vendor, 'p1', {
      options: [{
        variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '100' }],
        cancellationRules: [
          { minDaysBefore: 0, maxDaysBefore: 1, chargeType: 'PERCENTAGE', chargeValue: '100' },
          { minDaysBefore: secondMinimum, chargeType: 'PERCENTAGE', chargeValue: '0' },
        ],
      }],
    } as any);
    for (const minimum of [0, 1]) {
      const result = await preview(minimum);
      expect(result.valid).toBe(false);
      expect(result.errors).toContainEqual(expect.stringContaining('cancellation day ranges overlap'));
    }
    expect((await preview(2)).valid).toBe(true);
  });

  it.each([PricingUnit.GROUP, PricingUnit.PER_BOOKING, PricingUnit.PER_UNIT])('accepts mixed traveller and %s options without requiring unrendered foreign prices', async (unit) => {
    const { service, prisma } = makeService();
    prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', name: 'Admission' }, { id: 'v2', name: 'Private group' }]);
    const result = await service.previewActivityPricesAvailability(vendor, 'p1', {
      hasDifferentialVisitorPricing: true,
      options: [
        { variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '100' }], visitorPrices: [{ travellerType: 'ADULT', indian: '100', foreign: '150' }] },
        { variantId: 'v2', pricingUnit: unit, supplierBaseAmount: '500', ...(unit === PricingUnit.PER_UNIT ? { maxPassengersPerResource: 6 } : {}) },
      ],
    } as any);
    expect(result).toMatchObject({ valid: true, errors: [] });
    const missingForeign = await service.previewActivityPricesAvailability(vendor, 'p1', { hasDifferentialVisitorPricing: true, options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '100' }] }] } as any);
    expect(missingForeign.valid).toBe(false);
    expect(missingForeign.errors).toContainEqual(expect.stringContaining('foreign adult price'));
  });

  it.each(['traveller','base','mrp','visitor'])('rejects an overflowing %s amount in canonical previews before any writes',async kind=>{
    const {service,prisma}=makeService();prisma.product.findFirst.mockResolvedValue({id:'p1',tenantId:'t1'});prisma.productVariant.findMany.mockResolvedValue([{id:'v1',name:'Standard'}]);
    const option:any={variantId:'v1',pricingUnit:PricingUnit.PER_PERSON,travellerPrices:[{travellerType:'ADULT',amount:'100'}]};
    if(kind==='traveller')option.travellerPrices[0].amount='100000000000000';
    if(kind==='base')option.supplierBaseAmount='100000000000000';
    if(kind==='mrp'){option.mrpMode='YES';option.mrpAmount='100000000000000';}
    if(kind==='visitor')option.visitorPrices=[{travellerType:'ADULT',indian:'100',foreign:'100000000000000'}];
    const result=await service.previewActivityPricesAvailability(vendor,'p1',{options:[option]});
    expect(result.valid).toBe(false);expect(result.errors).toContainEqual(expect.stringContaining('99999999999999.9999'));
  });
  it('clears stale visitor pricing when the feature is disabled', () => {
    const payload = buildActivityEditorSourcePayload({
      createdFromActivityEditor: true,
      visitorPrices: [{ travellerType: 'ADULT', indian: '100', foreign: '150' }],
      visitorEligibilityBasis: 'RESIDENCY',
      visitorVerificationMode: 'DOCUMENT_AT_BOOKING',
    }, false, { timezone: 'Asia/Kolkata', pricingDays: ['MON'] });
    expect(payload).not.toHaveProperty('visitorPrices');
    expect(payload).not.toHaveProperty('visitorEligibilityBasis');
    expect(payload).not.toHaveProperty('visitorVerificationMode');
  });

  it('preserves hidden visitor eligibility and verification when a price-only editor save omits them', () => {
    const payload = buildActivityEditorSourcePayload({ visitorEligibilityBasis: 'NATIONALITY', visitorVerificationMode: 'DOCUMENT_AT_BOOKING', visitorPrices: [{ travellerType: 'ADULT', indian: '100', foreign: '150' }] }, true, { visitorPrices: [{ travellerType: 'ADULT', indian: '120', foreign: '150' }] });
    expect(payload).toMatchObject({ visitorEligibilityBasis: 'NATIONALITY', visitorVerificationMode: 'DOCUMENT_AT_BOOKING', visitorPrices: [{ travellerType: 'ADULT', indian: '120', foreign: '150' }] });
  });

  it('honors explicit visitor policy changes while retaining sensible defaults for a new setup', () => {
    expect(buildActivityEditorSourcePayload({ visitorEligibilityBasis: 'NATIONALITY', visitorVerificationMode: 'DOCUMENT_AT_BOOKING' }, true, { visitorPrices: [{ travellerType: 'ADULT', indian: '100', foreign: '150' }], visitorEligibilityBasis: 'RESIDENCY', visitorVerificationMode: 'NONE' })).toMatchObject({ visitorEligibilityBasis: 'RESIDENCY', visitorVerificationMode: 'NONE' });
    expect(buildActivityEditorSourcePayload({}, true, { visitorPrices: [{ travellerType: 'ADULT', indian: '100', foreign: '150' }] })).toMatchObject({ visitorEligibilityBasis: 'RESIDENCY', visitorVerificationMode: 'NONE' });
  });

  it('rejects duplicate options before any apply write can be attempted', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'STD', name: 'Standard' }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      options: [
        { variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '100' }] },
        { variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '110' }] },
      ],
    } as any);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('options[1]: each option can be included only once');
  });

  it('accepts per-booking prices without inventing traveller prices', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'PRIVATE', name: 'Private group' }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_BOOKING, supplierBaseAmount: '2500' }],
    } as any);
    expect(result).toMatchObject({ valid: true, options: [{ pricingUnit: PricingUnit.PER_BOOKING, travellerPrices: 0 }] });
  });

  it('rejects sell prices above the configured MRP / gate price', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'STD', name: 'Standard' }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, mrpMode: 'YES', mrpAmount: '100', travellerPrices: [{ travellerType: 'ADULT', amount: '125' }] }],
    } as any);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Standard: selling prices cannot be above the MRP / gate price');
  });

  it('persists MRP metadata in the activity editor source payload', () => {
    const payload = buildActivityEditorSourcePayload({}, true, { mrpMode: 'YES', mrpAmount: '250', mrpProof: 'counter board' });
    expect(payload).toMatchObject({ mrpMode: 'YES', mrpAmount: '250', mrpProof: 'counter board' });
  });

  it('persists availability status states alongside blackout dates', () => {
    const payload = buildActivityEditorSourcePayload({}, true, {
      availabilityBlackouts: ['2026-11-02'],
      availabilityStates: { '2026-11-01': 'LOW', '2026-11-02': 'BLACKOUT' },
    });
    expect(payload).toMatchObject({
      availabilityBlackouts: ['2026-11-02'],
      availabilityStates: { '2026-11-01': 'LOW', '2026-11-02': 'BLACKOUT' },
    });
  });

  it('requires visitor prices when differential visitor pricing is enabled', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'STD', name: 'Standard' }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      hasDifferentialVisitorPricing: true,
      options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '100' }] }],
    } as any);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Standard: enter the foreign adult price or turn off visitor pricing (the Indian price comes from the option price)');
  });

  it('requires resource passenger limits and a response SLA for non-instant booking', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'JEEP', name: 'Private jeep' }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_UNIT, supplierBaseAmount: '3500', bookingMode: 'MANUAL_ON_REQUEST' }],
    } as any);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      'options[0]: add maximum passengers per resource for per-resource pricing',
      'options[0]: add a confirmation SLA for non-instant booking',
    ]));
  });

  it('rejects an empty half-open date range', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'STD', name: 'Standard' }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, effectiveFrom: '2026-11-01', effectiveTo: '2026-11-01', travellerPrices: [{ travellerType: 'ADULT', amount: '100' }] }],
    } as any);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('options[0]: selling end must be after selling start (the end date is exclusive)');
  });

  it('requires both Indian and foreign adult prices for differential visitor pricing', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'STD', name: 'Standard' }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      hasDifferentialVisitorPricing: true,
      options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '100' }], visitorPrices: [{ travellerType: 'ADULT', indian: '100', foreign: '' }] }],
    } as any);
    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Standard: enter the foreign adult price or turn off visitor pricing (the Indian price comes from the option price)');
  });

  it('counts only selected pricing weekdays in the preview', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'STD', name: 'Standard' }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, effectiveFrom: '2026-11-02', effectiveTo: '2026-11-09', pricingDays: ['MON', 'WED'], travellerPrices: [{ travellerType: 'ADULT', amount: '100' }] }],
    } as any);
    expect(result.summary.affectedDates).toBe(2);
    expect(result.options[0].pricingDays).toEqual(['MON', 'WED']);
  });

  it('keeps existing cancellation rules in the preview so edits are explainable', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'STD', name: 'Standard' }]);
    s.prisma.ratePlan.findMany.mockResolvedValue([{
      variantId: 'v1',
      ratePlanCode: 'ACTIVITY-STD',
      name: 'Activity price · Standard',
      cancellationRules: [{ minDaysBefore: 7, maxDaysBefore: null, chargeValue: 0, chargeType: 'PERCENTAGE' }],
      commercialVersions: [{ id: 'cv1', status: 'ACTIVE', effectiveFrom: new Date('2026-11-01'), effectiveTo: new Date('2026-12-01'), pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [], sourcePayload: {} }],
    }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '100' }] }],
    } as any);
    expect(result.previousRates[0].cancellationRules).toEqual([{ minDaysBefore: 7, maxDaysBefore: null, chargeValue: 0, chargeType: 'PERCENTAGE' }]);
  });

  it('reports editor-history overlap resolution before apply', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{ id: 'v1', variantCode: 'STD', name: 'Standard' }]);
    s.prisma.ratePlan.findMany.mockResolvedValue([{
      variantId: 'v1',
      ratePlanCode: 'ACTIVITY-STD',
      name: 'Activity price · Standard',
      sourcePayload: { createdFromActivityEditor: true },
      cancellationRules: [],
      commercialVersions: [{ id: 'cv1', versionNumber: 4, status: 'ACTIVE', effectiveFrom: new Date('2026-11-01'), effectiveTo: new Date('2026-12-01'), pricingUnit: PricingUnit.PER_PERSON, travellerPrices: [{ travellerType: 'ADULT', amount: '100' }], sourcePayload: { createdFromActivityEditor: true } }],
    }]);
    const result = await s.service.previewActivityPricesAvailability(vendor, 'p1', {
      options: [{ variantId: 'v1', pricingUnit: PricingUnit.PER_PERSON, effectiveFrom: '2026-11-15', effectiveTo: '2026-11-20', travellerPrices: [{ travellerType: 'ADULT', amount: '125' }] }],
    } as any);
    expect(result.valid).toBe(true);
    expect(result.conflicts).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'EFFECTIVE_HISTORY_OVERLAP', resolution: 'SPLIT_EXISTING_HISTORY', existingVersionId: 'cv1' })]));
  });

  it('returns cancellation rules and marks protected legacy plans as non-editable', async () => {
    const s = makeService();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.prisma.productVariant.findMany.mockResolvedValue([{
      id: 'v1',
      variantCode: 'PRIVATE-JEEP',
      name: 'Private Jeep',
      ratePlans: [{
        id: 'rp1',
        ratePlanCode: 'SPECIAL-JEEP',
        name: 'Preferred agent contract',
        sourcePayload: { specialContract: true },
        channelMappings: [{ status: 'ACTIVE', enabled: true }],
        cancellationRules: [{ minDaysBefore: 7, chargeValue: 0, chargeType: 'PERCENTAGE' }],
        commercialVersions: [{ id: 'cv1', status: 'ACTIVE', versionNumber: 1, pricingUnit: PricingUnit.PER_UNIT, sourcePayload: { maxPassengersPerResource: 7 }, travellerPrices: [] }],
        scheduleMappings: [],
      }],
    }]);
    const result = await s.service.activityPricesAvailability(vendor, 'p1');
    expect(result.options[0].ratePlans[0]).toMatchObject({ editable: false, advanced: true, protected: true, cancellationRules: [{ minDaysBefore: 7 }] });
  });
});
