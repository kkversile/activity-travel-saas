import { UserRole } from '@prisma/client';
import { ProductReadinessService } from './product-readiness.service';

const vendor = { sub: 'u1', email: 'vendor@test', role: UserRole.VENDOR, tenantId: 't1' } as any;

function fixture() {
  const prisma: any = { product: { findFirst: jest.fn() } };
  const commercial: any = { readiness: jest.fn() };
  return { service: new ProductReadinessService(prisma, commercial), prisma, commercial };
}

describe('ProductReadinessService', () => {
  it.each([
    ['ATTRACTION', ['Admission with access to the garden'], false],
    ['TICKET_ONLY', ['Admission with access to the garden'], false],
    ['ATTRACTION', [], true],
    ['GUIDED_TOUR', ['Small group'], true],
  ])('evaluates minimum highlights for %s and still requires a cover at review', async (subType, highlights, blocked) => {
    const s = fixture();
    s.prisma.product.findFirst.mockResolvedValue({
      id: 'p1', tenantId: 't1', currentRevisionId: 'r1',
      revisions: [{ id: 'r1', subType, highlights, status: 'DRAFT', media: [], sourcePayload: { editorVersion: 2, singleProductSpec: true } }],
      variants: [],
    });
    const result = await s.service.evaluate(vendor, 'p1');
    expect(result.sections.experience.reasonCodes.includes('HIGHLIGHTS_COUNT_INVALID')).toBe(blocked);
    expect(result.sections.mediaFulfilment.reasonCodes).toContain('COVER_IMAGE_MISSING');
  });

  it.each([
    [{ pinRequired: true }, true],
    [{ useBasics: true, venue: 'Old gate', latitude: '10', longitude: '77' }, true],
    [{ useBasics: true, venue: 'New gate', latitude: '10.1', longitude: '77' }, false],
    [{ pinRequired: true, venue: 'Side gate', latitude: '10.2', longitude: '77' }, false],
  ])('checks the saved option venue against its pin and source', async (editorLogistics, blocked) => {
    const s = fixture();
    s.prisma.product.findFirst.mockResolvedValue({
      id: 'p1', tenantId: 't1', currentRevisionId: 'r1',
      revisions: [{ id: 'r1', status: 'DRAFT', address: 'New gate', lat: 10.1, lon: 77, sourcePayload: { meetingPinConfirmed: true } }],
      variants: [{ revisionId: 'r1', pickupIncluded: false, sourcePayload: { editorLogistics } }],
    });
    const result = await s.service.evaluate(vendor, 'p1');
    expect(result.sections.options.reasonCodes.includes('OPTION_VENUE_PIN_REQUIRED')).toBe(blocked);
  });

  it('identifies the precise saved plan, visitor, ticket and field and protects an unreviewed draft', async () => {
    const s = fixture();
    const sourcePayload = { editorVersion: 2, hasDifferentialVisitorPricing: true, listingReview: { fields: ['description'] } };
    const version = { status: 'DRAFT', versionNumber: 1, pricingUnit: 'PER_PERSON', effectiveFrom: new Date('2026-01-01'),
      travellerPrices: [{ travellerType: 'CHILD', amount: 400 }], sourcePayload: { ticketMrp: { CHILD: '500' },
        visitorPrices: [{ travellerType: 'CHILD', indian: '400', saarc: '800', categoryMrp: { indian: '500', saarc: '' } }] } };
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1',
      revisions: [{ id: 'r1', status: 'DRAFT', sourcePayload, media: [] }],
      variants: [{ id: 'v2', revisionId: 'r1', variantCode: 'RP-02', name: 'Noon', schedules: [],
        ratePlans: [{ id: 'rp', commercialVersions: [version], cancellationRules: [] }] }] });
    s.commercial.readiness.mockResolvedValue({ ready: true, reasonCodes: [] });
    const review = await s.service.evaluate(vendor, 'p1');
    expect(review.ready).toBe(false);
    expect(review.reasonCodes).toEqual(expect.arrayContaining(['AI_REVIEW_REQUIRED','VISITOR_PRICES_MISSING']));
    expect(review.sections.rates.details?.visitorIssues).toEqual([expect.objectContaining({
      variantId: 'v2', code: 'RP-02', band: 'saarc', ticket: 'CHILD', field: 'mrp',
    })]);
  });
  it('returns actionable reasons for an incomplete draft', async () => {
    const s = fixture();
    s.prisma.product.findFirst.mockResolvedValue({
      id: 'p1',
      tenantId: 't1',
      currentRevisionId: null,
      revisions: [{ id: 'r1', status: 'DRAFT', productName: '', type: null, subType: '', subCategory: '', cityName: '', stateName: '', countryName: '', description: '', media: [], fulfilmentPolicy: null }],
      variants: [],
    });

    const result = await s.service.evaluate(vendor, 'p1');

    expect(result.ready).toBe(false);
    expect(result.reasonCodes).toEqual(expect.arrayContaining(['PRODUCT_NAME_MISSING', 'OPTIONS_MISSING', 'RATE_PLAN_MISSING', 'SCHEDULE_MISSING', 'COVER_IMAGE_MISSING']));
    expect(result.sections.basicInfo.ready).toBe(false);
  });

  it.each([
    [undefined, []],
    [{}, ['OPEN_DATED_DAILY_TICKET_SALES_LIMIT_REQUIRED', 'OPEN_DATED_DAILY_VISITOR_LIMIT_REQUIRED']],
    [{ dailyTicketSalesLimit: '200', dailyVisitorLimit: -5 }, ['OPEN_DATED_DAILY_TICKET_SALES_LIMIT_REQUIRED', 'OPEN_DATED_DAILY_VISITOR_LIMIT_REQUIRED']],
    [{ dailyTicketSalesLimit: 200 }, ['OPEN_DATED_DAILY_VISITOR_LIMIT_REQUIRED']],
    [{ dailyTicketSalesLimit: 200, dailyVisitorLimit: 300 }, []],
  ])('checks both activity limits when an open-dated draft has configured settings (%j)', async (openDatedLimits, expected) => {
    const s = fixture();
    s.commercial.readiness.mockResolvedValue({ ready: true, reasonCodes: [] });
    s.prisma.product.findFirst.mockResolvedValue({
      id: 'p1', tenantId: 't1', currentRevisionId: 'r1',
      revisions: [{ id: 'r1', status: 'DRAFT', sourcePayload: { editorVersion: 2, singleProductSpec: true, openDatedLimits } }],
      variants: [{ id: 'v1', revisionId: 'r1', schedules: [], ratePlans: [{
        id: 'rp1', commercialVersions: [
          { versionNumber: 2, effectiveFrom: new Date(Date.now() + 86_400_000), sourcePayload: { availabilityBookingType: 'DATE' } },
          { versionNumber: 1, effectiveFrom: new Date(0), sourcePayload: { availabilityBookingType: 'OPEN' } },
        ],
      }] }],
    });
    const result = await s.service.evaluate(vendor, 'p1');
    expect(result.sections.availability.reasonCodes.filter(code => code.startsWith('OPEN_DATED_DAILY_'))).toEqual(expected);
  });

  it('evaluates admin product readiness with the vendor tenant and admin access', async () => {
    const s = fixture();
    s.prisma.product.findFirst.mockResolvedValue({
      id: 'p1', tenantId: 'vendor-1', currentRevisionId: 'r1',
      revisions: [{ id: 'r1', status: 'DRAFT', productName: 'Tea walk', type: 'ACTIVITY', subType: 'EXPERIENCE', subCategory: '', cityName: '', stateName: '', countryName: '', description: '', media: [], fulfilmentPolicy: null }],
      variants: [{ id: 'v1', revisionId: 'r1', status: 'ACTIVE', ratePlans: [{ id: 'rp1', status: 'ACTIVE', cancellationRules: [], commercialVersions: [] }], schedules: [] }],
    });
    s.commercial.readiness.mockResolvedValue({ ready: false, reasonCodes: ['NO_ACTIVE_COMMERCIAL_VERSION'] });

    await s.service.evaluate({ sub: 'admin-1', role: UserRole.ADMIN } as any, 'p1');

    expect(s.prisma.product.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', tenant: { kind: 'VENDOR' } } }));
    expect(s.commercial.readiness).toHaveBeenCalledWith(expect.objectContaining({ role: UserRole.ADMIN, tenantId: 'vendor-1' }), 'rp1', expect.any(Date), undefined, s.prisma);
  });

  it('returns ready only when the canonical hierarchy is commercially and operationally complete', async () => {
    const s = fixture();
    s.commercial.readiness.mockResolvedValue({ ratePlanId: 'rp1', ready: true, reasonCodes: [] });
    s.prisma.product.findFirst.mockResolvedValue({
      id: 'p1',
      tenantId: 't1',
      currentRevisionId: 'r1',
      revisions: [{ id: 'r1', status: 'DRAFT', productName: 'Tea walk', type: 'ACTIVITY', subType: 'EXPERIENCE', durationUnit: 'HOURS', durationValue: '2', category: 'DAY_TOURS_SIGHTSEEING', subCategory: 'Nature', cityName: 'Munnar', stateName: 'Kerala', countryName: 'India', meetingModel: 'FIXED_MEETING_POINT', meetingPoint: 'Tea Museum gate', endPoint: 'Tea Museum gate', shortDescription: 'A short tea walk.', description: 'A guided walk.', highlights: ['Tea', 'Views', 'Guide'], included: ['Guide'], notIncluded: ['Meals'], cancellationPreset: 'MODERATE', voucherCodeSource: 'PLATFORM', voucherAcceptedAs: 'MOBILE_VOUCHER', voucherInstructions: 'Show the voucher.', sourcePayload: { prototype: { followItinerary: false } }, media: [{ kind: 'IMAGE' }], fulfilmentPolicy: { mode: 'AUTO' } }],
      variants: [{
        id: 'v1',
        status: 'ACTIVE',
        ratePlans: [{ id: 'rp1', status: 'ACTIVE', cancellationRules: [{ id: 'cr1' }] }],
        schedules: [{ status: 'ACTIVE', ratePlanMappings: [{ ratePlanId: 'rp1', active: true }], sessions: [{ status: 'OPEN', inventoryState: { totalCapacity: 10, blockedCapacity: 0, heldCapacity: 0, confirmedCapacity: 0 } }] }],
      }],
    });

    const result = await s.service.evaluate(vendor, 'p1');

    expect(result.ready).toBe(true);
    expect(result.reasonCodes).toEqual([]);
    expect(s.commercial.readiness).toHaveBeenCalledWith(vendor, 'rp1', expect.any(Date), undefined, s.prisma);
  });

  it('does not combine commercial readiness from one plan with cancellation from another', async () => {
    const s = fixture();
    s.commercial.readiness.mockImplementation(async (_user: unknown, id: string) => ({ ratePlanId: id, ready: id === 'rp-commercial', reasonCodes: id === 'rp-commercial' ? [] : ['NO_ACTIVE_COMMERCIAL_VERSION'] }));
    s.prisma.product.findFirst.mockResolvedValue({
      id: 'p1', tenantId: 't1', currentRevisionId: 'r1',
      revisions: [{ id: 'r1', status: 'DRAFT', productName: 'Tea walk', type: 'ACTIVITY', subType: 'EXPERIENCE', durationUnit: 'HOURS', durationValue: '2', category: 'DAY_TOURS_SIGHTSEEING', subCategory: 'Nature', cityName: 'Munnar', stateName: 'Kerala', countryName: 'India', meetingModel: 'FIXED_MEETING_POINT', meetingPoint: 'Gate', endPoint: 'Gate', shortDescription: 'A short tea walk.', description: 'A guided walk.', highlights: ['Tea', 'Views', 'Guide'], included: ['Guide'], notIncluded: ['Meals'], cancellationPreset: 'MODERATE', voucherCodeSource: 'PLATFORM', voucherAcceptedAs: 'MOBILE_VOUCHER', voucherInstructions: 'Show the voucher.', sourcePayload: { prototype: { followItinerary: false } }, media: [{ kind: 'IMAGE' }], fulfilmentPolicy: { mode: 'AUTO' } }],
      variants: [{ id: 'v1', status: 'ACTIVE', ratePlans: [
        { id: 'rp-commercial', status: 'ACTIVE', cancellationRules: [] },
        { id: 'rp-cancellation', status: 'ACTIVE', cancellationRules: [{ id: 'cr1' }] },
      ], schedules: [{ status: 'ACTIVE', ratePlanMappings: [{ ratePlanId: 'rp-commercial', active: true }], sessions: [{ status: 'OPEN', inventoryState: { totalCapacity: 10, blockedCapacity: 0, heldCapacity: 0, confirmedCapacity: 0 } }] }] }],
    });

    const result = await s.service.evaluate(vendor, 'p1');

    expect(result.ready).toBe(false);
    expect(result.reasonCodes).toEqual(expect.arrayContaining(['CANCELLATION_RULES_MISSING']));
  });
});
