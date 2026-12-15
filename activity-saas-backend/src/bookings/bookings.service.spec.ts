import { BookingStatus } from '@prisma/client';
import { BookingsService } from './bookings.service';
import { bookingRequestFingerprint } from './booking-fingerprint';

describe('BookingsService idempotency', () => {
  it('uses the full include on fast retry and rejects a changed customer identity', async () => {
    const projection = { forAgent: jest.fn().mockReturnValue({ id: 'b1', snapshot: {}, travellers: [], timeline: [] }) };
    const dto: any = { ratePlanId: 'plan-1', sessionId: 'session-1', travellers: [{ travellerType: 'ADULT', quantity: 1 }], customerName: ' Kiran ', customerEmail: 'A@EXAMPLE.COM', bookingAnswers: {}, travellerDetails: [] };
    const fingerprint = bookingRequestFingerprint({ agentTenantId: 'agent-1', ratePlanId: 'plan-1', sessionId: 'session-1', searchAttemptId: null, travellers: [{ travellerType: 'ADULT', quantity: 1 }], units: null, travellerDetails: [], pickupDetails: null, bookingAnswers: {}, customerName: 'Kiran', customerEmail: 'a@example.com' });
    const prisma: any = { booking: { findFirst: jest.fn().mockResolvedValue({ id: 'b1', requestFingerprint: fingerprint }) }, publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityId: 'b1', publicCode: 'AG-26110012' }]) } };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, projection as any);
    await expect((service as any).create({ role: 'TRAVEL_AGENT', tenantId: 'agent-1', sub: 'user-1' }, dto, 'attempt-1')).resolves.toEqual(expect.objectContaining({ id: 'b1' }));
    expect(prisma.booking.findFirst).toHaveBeenCalledWith(expect.objectContaining({ include: expect.objectContaining({ operationalSnapshot: true, events: expect.anything() }) }));
    expect(projection.forAgent).toHaveBeenCalledWith(expect.objectContaining({ publicCode: 'AG-26110012' }));
    await expect((service as any).create({ role: 'TRAVEL_AGENT', tenantId: 'agent-1', sub: 'user-1' }, { ...dto, customerName: 'Ravi' }, 'attempt-1')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'IDEMPOTENCY_KEY_REUSED' }) });
  });
});

describe('BookingsService Admin API channel filters', () => {
  it('includes partner-specific API channel codes and retains search as an independent filter', async () => {
    const prisma: any = {
      booking: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const projection: any = { forAdmin: jest.fn((row) => row) };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, projection);

    await service.adminList({ channelType: 'PARTNER_API', q: 'APP-0003' } as any);

    const where = prisma.booking.count.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(2);
    expect(where.AND[0]).toEqual({ OR: [
      { distributionChannel: { is: { type: 'PARTNER_API' } }, NOT: { distributionChannel: { is: { code: { in: ['VOYA_AGENT'] } } } } },
      { distributionChannelId: null, channel: 'VOYA_API' },
    ] });
    expect(where.AND[1].OR).toContainEqual({ bookingCode: { contains: 'APP-0003', mode: 'insensitive' } });
    expect(prisma.booking.findMany.mock.calls[0][0].where.AND).toEqual(where.AND);

    await service.adminList({ channelType: 'DIRECT' } as any);
    expect(prisma.booking.count.mock.calls[1][0].where.AND[0].OR).toContainEqual({ distributionChannelId: null, channel: 'VOYA_WEB' });
  });

  it('returns the partner APP public ID in the Admin booking snapshot', async () => {
    const booking = {
      id: 'booking-1', distributionChannelId: 'channel-1', channel: 'TRAVEL_OTA_BLUE',
      operationalSnapshot: { channelSnapshot: { id: 'channel-1', code: 'TRAVEL_OTA_BLUE', name: 'Blue Travel OTA', type: 'PARTNER_API' } },
      product: null, ratePlan: null,
    };
    const prisma: any = {
      booking: { count: jest.fn().mockResolvedValue(1), findMany: jest.fn().mockResolvedValue([booking]) },
      publicIdentifier: { findMany: jest.fn(({ where }: any) => Promise.resolve(where.entityType === 'DISTRIBUTION_CHANNEL' ? [{ entityId: 'channel-1', publicCode: 'APP-0003' }] : [])) },
    };
    const projection: any = { forAdmin: jest.fn((row) => ({ snapshot: row.operationalSnapshot })) };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, projection);

    const result = await service.adminList({ channelType: 'PARTNER_API' } as any);

    expect(result.items[0].snapshot.channelSnapshot).toMatchObject({ publicCode: 'APP-0003', code: 'TRAVEL_OTA_BLUE' });
  });

  it('combines the reporting-source filter with search and projects linked channels for older bookings', async () => {
    const channel = { id: 'linked', code: 'MMT', name: 'MakeMyTrip', type: 'OTA' };
    const booking = { id: 'booking-2', distributionChannelId: channel.id, channel: 'PARTNER_API', distributionChannel: channel };
    const prisma: any = {
      $queryRaw: jest.fn().mockResolvedValue([{ value: channel.id, legacy: false }, { value: ' make_my_trip ', legacy: true }]),
      booking: { count: jest.fn().mockResolvedValue(1), findMany: jest.fn().mockResolvedValue([booking]) },
      publicIdentifier: { findMany: jest.fn(({ where }) => Promise.resolve(where.entityType === 'DISTRIBUTION_CHANNEL'
        ? [{ entityId: channel.id, publicCode: 'APP-0004' }] : [])) },
    };
    const projection: any = { forAdmin: jest.fn(row => row) };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, projection);

    const result = await service.adminList({ bookingSource: 'MMT', q: 'Asha' });
    const [filter, search] = prisma.booking.findMany.mock.calls[0][0].where.AND;
    expect(filter).toEqual({ OR: [
      { distributionChannelId: { in: [channel.id] } },
      { distributionChannelId: null, channel: { in: [' make_my_trip '] } },
    ] });
    expect(search.OR).toContainEqual({ customerName: { contains: 'Asha', mode: 'insensitive' } });
    expect(prisma.booking.count.mock.calls[0][0].where.AND).toEqual([filter, search]);
    expect(result.items[0].sourceChannel).toEqual({ ...channel, publicCode: 'APP-0004' });
  });
});

describe('BookingsService marketplace selection locks', () => {
  const user: any = { role: 'TRAVEL_AGENT', tenantId: 'agent-1', sub: 'user-1' };
  const context: any = { plan: { id: 'plan-1', variant: { product: { id: 'product-1', experienceMasterId: 'master-1' } } } };
  const dto: any = { searchAttemptId: '11111111-1111-4111-8111-111111111111', ratePlanId: 'plan-1', sessionId: 'session-1' };

  it('accepts only the locked product, rate plan, and session for the agent search attempt', async () => {
    const lock = { id: 'lock-1', expiresAt: new Date(Date.now() + 60_000) };
    const service = new BookingsService({ experienceSelectionLock: { findFirst: jest.fn().mockResolvedValue(lock) } } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    await expect((service as any).assertSearchSelection((service as any).prisma, user.tenantId, context, dto)).resolves.toBe(lock);
    expect((service as any).prisma.experienceSelectionLock.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ agentTenantId: 'agent-1', searchAttemptId: dto.searchAttemptId, productId: 'product-1', ratePlanId: 'plan-1', sessionId: 'session-1' }) }));
  });

  it('rejects a missing or expired selection lock', async () => {
    const service = new BookingsService({ experienceSelectionLock: { findFirst: jest.fn().mockResolvedValue(null) } } as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    await expect((service as any).assertSearchSelection((service as any).prisma, user.tenantId, context, dto)).rejects.toMatchObject({ status: 409 });
  });
});

describe('BookingsService canonical traveller rules', () => {
  const service = () => new BookingsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  const normalized = { quantitiesByType: { ADULT: 2 } };

  it('requires exactly one lead traveller', () => {
    expect(() => (service() as any).validateTravellerDetails([
      { travellerType: 'ADULT', quantity: 1, isLead: true },
      { travellerType: 'ADULT', quantity: 1, isLead: false },
    ], normalized)).not.toThrow();
    expect(() => (service() as any).validateTravellerDetails([
      { travellerType: 'ADULT', quantity: 1, isLead: false },
      { travellerType: 'ADULT', quantity: 1, isLead: false },
    ], normalized)).toThrow('LEAD_TRAVELLER_REQUIRED');
    expect(() => (service() as any).validateTravellerDetails([
      { travellerType: 'ADULT', quantity: 1, isLead: true },
      { travellerType: 'ADULT', quantity: 1, isLead: true },
    ], normalized)).toThrow('MULTIPLE_LEAD_TRAVELLERS');
  });
});

describe('BookingsService supplier failover selection', () => {
  it('selects an eligible linked vendor and enforces the configured price-gap allowance', async () => {
    const eligibility: any = { evaluate: jest.fn().mockResolvedValue({ eligible: true, capacityConsumption: 1 }) };
    const commercial: any = { evaluateInternal: jest.fn().mockResolvedValue({ ready: true, bookingMode: 'VENDOR_CONFIRMATION', finalAmount: '103', currency: 'INR', ratePlanCommercialVersionId: 'cv-2' }) };
    const policy: any = { load: jest.fn().mockResolvedValue({ policy: [], fingerprint: 'policy-2' }) };
    const plan: any = { id: 'plan-2', variant: { id: 'variant-2', product: { id: 'product-2', tenantId: 'vendor-2', experienceMasterId: 'master-1', currentRevision: { id: 'revision-2', bookingQuestions: [], fulfilmentPolicy: { mode: 'AUTO' } } } }, channelMappings: [{ enabled: true, channel: { code: 'VOYA_AGENT', active: true, id: 'channel-1' } }], scheduleMappings: [{ scheduleTemplate: { sessions: [{ id: 'session-2', serviceDate: new Date('2026-11-10'), scheduleTemplate: {} }] } }] };
    const tx: any = { product: { findUnique: jest.fn().mockResolvedValue({ experienceMasterId: 'master-1' }) }, ratePlan: { findMany: jest.fn().mockResolvedValue([plan]) } };
    const service = new BookingsService({} as any, {} as any, {} as any, {} as any, eligibility, commercial, {} as any, policy, {} as any, {} as any);
    const candidate = await (service as any).findAutoFailoverCandidate(tx, { productId: 'product-1', vendorTenantId: 'vendor-1', agentTenantId: 'agent-1', channel: 'VOYA_AGENT', serviceDate: new Date('2026-11-10'), amount: 100, units: 1, travellers: [{ travellerType: 'ADULT', quantity: 1 }], operationalSnapshot: { confirmationPolicySnapshot: { selectionRule: { autoFailover: true, absorbPriceGap: 'LOWER_OF_50_OR_5_PERCENT' } } } });
    expect(candidate.plan.id).toBe('plan-2');
    expect(commercial.evaluateInternal).toHaveBeenCalledWith(expect.objectContaining({ ratePlanId: 'plan-2' }), tx);
  });

  it('does not select a fallback when the configured gap cannot be absorbed', async () => {
    const eligibility: any = { evaluate: jest.fn().mockResolvedValue({ eligible: true, capacityConsumption: 1 }) };
    const commercial: any = { evaluateInternal: jest.fn().mockResolvedValue({ ready: true, bookingMode: 'VENDOR_CONFIRMATION', finalAmount: '151', currency: 'INR', ratePlanCommercialVersionId: 'cv-2' }) };
    const tx: any = { product: { findUnique: jest.fn().mockResolvedValue({ experienceMasterId: 'master-1' }) }, ratePlan: { findMany: jest.fn().mockResolvedValue([{ id: 'plan-2', variant: { product: { id: 'product-2', tenantId: 'vendor-2' } }, channelMappings: [{ enabled: true, channel: { code: 'VOYA_AGENT', active: true } }], scheduleMappings: [{ scheduleTemplate: { sessions: [{ id: 'session-2', serviceDate: new Date('2026-11-10') }] } }] }]) } };
    const service = new BookingsService({} as any, {} as any, {} as any, {} as any, eligibility, commercial, {} as any, { load: jest.fn() } as any, {} as any, {} as any);
    const candidate = await (service as any).findAutoFailoverCandidate(tx, { productId: 'product-1', vendorTenantId: 'vendor-1', agentTenantId: 'agent-1', channel: 'VOYA_AGENT', serviceDate: new Date('2026-11-10'), amount: 100, units: 1, travellers: [{ travellerType: 'ADULT', quantity: 1 }], operationalSnapshot: { confirmationPolicySnapshot: { selectionRule: { autoFailover: true, absorbPriceGap: 'LOWER_OF_50_OR_5_PERCENT' } } } });
    expect(candidate).toBeNull();
  });

  it('exposes supplier API failures through the same transactional failover path', async () => {
    const service = new BookingsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    const process = jest.spyOn(service as any, 'processVendorFailure').mockResolvedValue({ outcome: 'FAILOVERED' });
    await expect(service.vendorApiFailure({ role: 'VENDOR', tenantId: 'vendor-1', sub: 'user-1' } as any, 'booking-1', { reason: 'supplier timeout' })).resolves.toEqual({ outcome: 'FAILOVERED' });
    expect(process).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'vendor-1' }), 'booking-1', { reason: 'supplier timeout' }, 'VENDOR_API_FAILURE', undefined);
  });
});

describe('BookingsService supplier allocation enforcement', () => {
  const eligibility: any = { evaluate: jest.fn().mockResolvedValue({ eligible: true }) };
  const service = () => new BookingsService({} as any, {} as any, {} as any, {} as any, eligibility, {} as any, {} as any, {} as any, {} as any, {} as any);
  const input = { experienceMasterId: 'master-1', productId: 'product-b', vendorTenantId: 'vendor-b', serviceDate: new Date('2026-11-10'), channelCode: 'VOYA_AGENT', agentTenantId: 'agent-1', travellers: [{ travellerType: 'ADULT', quantity: 1 }] };
  const tx = (counts: any[]) => ({
    $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'master-1' }]),
    experienceOfferPlacement: { findMany: jest.fn().mockResolvedValue([{ productId: 'product-a', priority: 10 }, { productId: 'product-b', priority: 0 }]) },
    product: { findMany: jest.fn().mockResolvedValue([{ id: 'product-a', tenantId: 'vendor-a' }, { id: 'product-b', tenantId: 'vendor-b' }]) },
    ratePlan: { findMany: jest.fn().mockResolvedValue(['product-a', 'product-b'].map((productId) => ({ id: `plan-${productId}`, currency: 'INR', variant: { id: `variant-${productId}`, productId }, scheduleMappings: [{ scheduleTemplate: { sessions: [{ id: `session-${productId}` }] } }] }))) },
    booking: { groupBy: jest.fn().mockResolvedValue(counts) },
  });

  it('accepts the least-allocated supplier and serializes on the master row', async () => {
    const client = tx([{ vendorTenantId: 'vendor-a', _count: { _all: 4 } }, { vendorTenantId: 'vendor-b', _count: { _all: 3 } }]);
    await expect((service() as any).enforceSupplierAllocation(client, { ...input, allocation: 'ROUND_ROBIN' })).resolves.toBeUndefined();
    expect(client.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), 'master-1');
  });

  it('rejects a stale supplier choice after another booking advanced the round robin', async () => {
    const client = tx([{ vendorTenantId: 'vendor-a', _count: { _all: 4 } }, { vendorTenantId: 'vendor-b', _count: { _all: 3 } }]);
    await expect((service() as any).enforceSupplierAllocation(client, { ...input, vendorTenantId: 'vendor-a', productId: 'product-a', allocation: 'ROUND_ROBIN' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'SUPPLIER_ALLOCATION_CHANGED' }) });
  });

  it('assigns the 30% split slot to the next supplier in admin placement order', async () => {
    const client = tx([{ vendorTenantId: 'vendor-a', _count: { _all: 7 } }]);
    await expect((service() as any).enforceSupplierAllocation(client, { ...input, allocation: 'SPLIT_70_30' })).resolves.toBeUndefined();
    await expect((service() as any).enforceSupplierAllocation(tx([{ vendorTenantId: 'vendor-a', _count: { _all: 7 } }]), { ...input, vendorTenantId: 'vendor-a', productId: 'product-a', allocation: 'SPLIT_70_30' })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'SUPPLIER_ALLOCATION_CHANGED' }) });
  });
});

describe('BookingsService vendor booking search parity', () => {
  const withOutletAccess = (service: BookingsService) => {
    (service as any).outletAccess = { resolve: jest.fn().mockResolvedValue({ tenantId: 'vendor-1', outletIds: ['outlet-1'], aggregate: false }) };
    return service;
  };
  it('rejects stale vendor and manual confirmation even with an open SLA', async () => {
    const prisma: any = { $transaction: (fn: any) => fn({}) };
    const service = withOutletAccess(new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any));
    const stale = { vendorTenantId: 'vendor-1', outletId: 'outlet-1', recordType: 'CANONICAL',
      serviceDate: new Date('2000-01-01'), confirmationDueAt: new Date(Date.now() + 3600000) };
    const user = { role: 'VENDOR', tenantId: 'vendor-1' } as any;
    jest.spyOn(service as any, 'lockBooking')
      .mockResolvedValueOnce({ ...stale, status: 'PENDING_VENDOR_CONFIRMATION' })
      .mockResolvedValueOnce({ ...stale, status: 'PENDING_MANUAL_REVIEW' });
    await expect(service.vendorConfirm(user, 'b', 'outlet-1')).rejects.toThrow('service date has passed');
    await expect(service.manualConfirm({ role: 'ADMIN' } as any, 'b')).rejects.toThrow('service date has passed');
  });

  it('returns paginated vendor bookings with server-side queue filters and a total count', async () => {
    const row = { id: 'booking-2', bookingCode: 'BK-2', vendorTenantId: 'vendor-1' };
    const prisma: any = {
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
      booking: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(61), findMany: jest.fn().mockResolvedValue([row]) },
    };
    const service = withOutletAccess(new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { forVendor: (booking: any) => booking } as any));

    const result = await service.vendorPage({ role: 'VENDOR', tenantId: 'vendor-1' } as any, { status: BookingStatus.CONFIRMED, page: 3, limit: 25 } as any);

    expect(prisma.booking.count).toHaveBeenCalledWith({ where: { vendorTenantId: 'vendor-1', outletId: { in: ['outlet-1'] }, status: BookingStatus.CONFIRMED } });
    expect(prisma.booking.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 50, take: 25, where: { vendorTenantId: 'vendor-1', outletId: { in: ['outlet-1'] }, status: BookingStatus.CONFIRMED } }));
    expect(result).toEqual({ items: [row], pagination: { page: 3, limit: 25, total: 61, totalPages: 3 } });
  });

  it('labels draft QA products from outlet bookings and keeps current titles and stable product IDs', async () => {
    const prisma: any = {
      booking: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: jest.fn().mockResolvedValue([
        { id: 'meal', productCode: 'SEED-TRADITIONAL-MEAL-OF-KERALA', currentRevision: null,
          revisions: [{ productName: 'Traditional Meal of Kerala' }] },
        { id: 'photo', productCode: 'SEED-PHOTOSHOOT-AT-TATA-TEA-MUSEUM', currentRevision: null,
          revisions: [{ productName: 'Photoshoot at Tata Tea Museum' }] },
        { id: 'walk', productCode: 'P-1', currentRevision: { productName: 'Garden walk' },
          revisions: [{ productName: 'Historical name' }] },
        { id: 'other', productCode: 'Z-12', currentRevision: null, revisions: [] },
      ]) },
    };
    const service = withOutletAccess(new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any));
    const result = await service.vendorPage({ role: 'VENDOR', tenantId: 'vendor-1' } as any, {
      queue: 'PAST', productId: 'meal', filterOptions: '1',
    });
    const scope = { vendorTenantId: 'vendor-1', outletId: { in: ['outlet-1'] } };
    expect(prisma.product.findMany.mock.calls[0][0]).toMatchObject({
      where: { tenantId: 'vendor-1', bookings: { some: scope } },
      select: { revisions: { where: { bookings: { some: scope } }, orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    expect(result.products).toEqual([
      { id: 'walk', name: 'Garden walk' },
      { id: 'photo', name: 'Photoshoot at Tata Tea Museum' },
      { id: 'meal', name: 'Traditional Meal of Kerala' },
      { id: 'other', name: 'Z-12' },
    ]);
  });

  it('counts all six vendor queues across pages while keeping the outlet and product scope', async () => {
    const counts = [7, 5, 42, 9, 4, 55, 12];
    const prisma: any = {
      booking: { groupBy: jest.fn().mockResolvedValue([]), count: jest.fn(async () => counts.shift()), findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: jest.fn().mockResolvedValue([{ id: 'p', currentRevision: { productName: 'Tea walk' } }]) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = withOutletAccess(new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any));
    const response = await service.vendorPage({ role: 'VENDOR', tenantId: 'vendor-1' } as any, {
      page: 2, queue: 'UPCOMING', counts: '1', filterOptions: '1', q: 'Tea', productId: 'p', from: '2026-12-14',
    });
    expect(response).toMatchObject({
      outletActions: 12, pagination: { total: 42, totalPages: 2 }, counts: { ACTION: 7, TODAY: 5, UPCOMING: 42, PAST: 9, CANCELLED: 4, ALL: 55 },
      products: [{ id: 'p', name: 'Tea walk' }],
    });
    const scope = { vendorTenantId: 'vendor-1', outletId: { in: ['outlet-1'] } };
    expect(prisma.product.findMany.mock.calls[0][0].where.bookings.some).toEqual(scope);
    expect(prisma.booking.count.mock.calls[6][0].where).toMatchObject({
      ...scope, status: 'PENDING_VENDOR_CONFIRMATION', recordType: 'CANONICAL', OR: expect.any(Array),
    });
    for (const [{ where }] of prisma.booking.count.mock.calls.slice(0,6)) {
      const base = where.vendorTenantId ? where : where.AND[0];
      expect(base).toMatchObject({ ...scope, productId: 'p' });
      expect(base.AND[0].OR[0].serviceDate).toEqual({ gte: new Date('2026-12-14') });
      expect(base.AND[0].OR[1].openValidTo).toMatchObject({ gte: new Date('2026-12-14') });
    }
    const query = prisma.booking.findMany.mock.calls[0][0];
    expect(query.skip).toBe(25);
    expect(query.where).toEqual(prisma.booking.count.mock.calls[2][0].where);
    expect(query.where.AND[0].OR).toEqual(expect.arrayContaining([
      { agentTenant: { name: { contains: 'Tea', mode: 'insensitive' } } },
      { channel: { contains: 'Tea', mode: 'insensitive' } },
      { productRevision: { productName: { contains: 'Tea', mode: 'insensitive' } } },
    ]));
  });

  it('exports every matching page instead of stopping at the first hundred bookings', async () => {
    const service = new BookingsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    const row = (id: number) => ({ bookingCode: `BK-${id}`, snapshot: { productSnapshot: { productName: 'Trek' } }, serviceDate: '2026-11-04', agent: { name: 'Agent' }, status: 'CONFIRMED', travellers: [], amount: 100, currency: 'INR' });
    const vendorPage = jest.spyOn(service, 'vendorPage').mockImplementation(async (_user, query) => (query.page === 1
      ? { items: Array.from({ length: 100 }, (_, index) => row(index + 1)), pagination: { page: 1, limit: 100, total: 101, totalPages: 2 } }
      : { items: [row(101)], pagination: { page: 2, limit: 100, total: 101, totalPages: 2 } }) as any);

    const result = await service.vendorCsv({ role: 'VENDOR', tenantId: 'vendor-1' } as any, { q: 'Trek' } as any);

    expect(vendorPage).toHaveBeenCalledTimes(2);
    expect(vendorPage).toHaveBeenNthCalledWith(2, expect.anything(), expect.objectContaining({ q: 'Trek', page: 2, limit: 100 }));
    expect(result.trim().split('\r\n')).toHaveLength(102);
    expect(result).toContain('BK-101');
  });

  it('includes the full selected end date in vendor service-date filters', async () => {
    const prisma: any = {
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
      booking: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = withOutletAccess(new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { forVendor: (row: any) => row } as any));

    await service.vendorList({ role: 'VENDOR', tenantId: 'vendor-1' } as any, { from: '2026-11-04', to: '2026-11-04' } as any);

    const windows = prisma.booking.findMany.mock.calls[0][0].where.AND[0].OR;
    const day = new Date('2026-11-04');
    expect(windows[0].serviceDate).toEqual({ gte: day, lte: day });
    expect(windows[1]).toMatchObject({ sessionId: null, openValidFrom: { lte: day }, openValidTo: { gte: day } });
  });

  it('scopes by vendor, applies channel filters, searches public ids, and projects public ids', async () => {
    const booking = { id: 'booking-1', bookingCode: 'VY-INTERNAL', vendorTenantId: 'vendor-1' };
    const prisma: any = {
      publicIdentifier: { findMany: jest.fn().mockResolvedValueOnce([{ entityId: 'booking-1' }]).mockResolvedValueOnce([{ entityId: 'booking-1', publicCode: 'VB-26-0042' }]) },
      booking: { findMany: jest.fn().mockResolvedValue([booking]) },
    };
    const projection: any = { forVendor: jest.fn((row) => ({ id: row.id, bookingCode: row.bookingCode, publicCode: row.publicCode })) };
    const service = withOutletAccess(new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, projection));

    const result = await service.vendorList({ role: 'VENDOR', tenantId: 'vendor-1' } as any, { q: 'VB-26-0042', channel: 'VOYA_AGENT' } as any);

    expect(prisma.booking.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        vendorTenantId: 'vendor-1',
        outletId: { in: ['outlet-1'] },
        channel: 'VOYA_AGENT',
        OR: expect.arrayContaining([{ id: { in: ['booking-1'] } }]),
      }),
    }));
    expect(result).toEqual([{ id: 'booking-1', bookingCode: 'VY-INTERNAL', publicCode: 'VB-26-0042' }]);
  });
});

describe('BookingsService admin booking search parity', () => {
  it('searches activity names and vendor names shown in the Admin booking table', async () => {
    const prisma: any = {
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
      booking: { count: jest.fn().mockResolvedValue(321), findMany: jest.fn().mockResolvedValue([]) },
    };
    const projection: any = { forAdmin: jest.fn((row) => row) };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, projection);

    const result = await service.adminList({ q: 'Munnar Tea Walk', channel: 'VOYA_AGENT', page: 3, limit: 50 } as any);

    expect(prisma.booking.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        channel: 'VOYA_AGENT',
        OR: expect.arrayContaining([
          { travellers: { some: { phone: { contains: 'Munnar Tea Walk', mode: 'insensitive' } } } },
          { vendorTenant: { name: { contains: 'Munnar Tea Walk', mode: 'insensitive' } } },
          { product: { productCode: { contains: 'Munnar Tea Walk', mode: 'insensitive' } } },
          { product: { currentRevision: { productName: { contains: 'Munnar Tea Walk', mode: 'insensitive' } } } },
          { productRevision: { productName: { contains: 'Munnar Tea Walk', mode: 'insensitive' } } },
        ]),
      }),
      skip: 100,
      take: 50,
    }));
    expect(result.pagination).toEqual({ page: 3, limit: 50, total: 321, totalPages: 7 });
  });

  it('counts views across the filtered dataset and paginates the selected view', async () => {
    const prisma: any = {
      booking: { count: jest.fn().mockResolvedValue(7), findMany: jest.fn().mockResolvedValue([]) },
      $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { forAdmin: jest.fn() } as any);
    const result = await service.adminList({ vendorTenantId: 'vendor', view: 'ATTENTION', page: 2, limit: 5, counts: '1' });
    expect(prisma.booking.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { AND: [{ vendorTenantId: 'vendor' }, { adminAttention: { isNot: null } }] }, skip: 5, take: 5,
    }));
    expect(result.counts).toEqual({ ATTENTION: 7, TODAY: 7, UPCOMING: 7, PAST: 7, ALL: 7 });
    const today = prisma.booking.count.mock.calls[1][0].where.AND[1].serviceDate;
    expect(prisma.booking.count.mock.calls[2][0].where.AND[1]).toEqual({ serviceDate: { gt: today } });
    expect(prisma.booking.count.mock.calls[3][0].where.AND[1]).toEqual({ serviceDate: { lt: today } });
    expect(prisma.booking.count.mock.calls[4][0].where).toEqual({ vendorTenantId: 'vendor' });
  });

  it('distinguishes open guest disputes from other booking states in the Admin register', async () => {
    const prisma: any = {
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
      booking: {
        findMany: jest.fn().mockResolvedValue([{ id: 'disputed', status: 'CONFIRMED' }, { id: 'other', status: 'CONFIRMED' }]),
        count: jest.fn().mockResolvedValue(2),
      },
      vendorSupportTicket: { findMany: jest.fn().mockResolvedValue([{ bookingId: 'disputed' }]) },
      $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
    };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
      { forAdmin: (row: any) => row } as any);
    const result = await service.adminList({ view: 'ALL' });
    expect(prisma.vendorSupportTicket.findMany).toHaveBeenCalledWith({
      where: { bookingId: { in: ['disputed', 'other'] }, source: 'DISPUTE', status: { not: 'RESOLVED' } },
      distinct: ['bookingId'], select: { bookingId: true },
    });
    expect(result.items).toMatchObject([
      { id: 'disputed', status: 'CONFIRMED', hasOpenDispute: true },
      { id: 'other', status: 'CONFIRMED', hasOpenDispute: false },
    ]);
  });

  it('only exposes the open dispute case within the actor’s Support scope', async () => {
    const booking = { id: 'disputed', status: 'CONFIRMED' };
    const dispute = { id: 'case-1', code: 'T-2055' };
    const prisma: any = {
      booking: { findUnique: jest.fn().mockResolvedValue(booking) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { findMany: jest.fn().mockResolvedValue([]) },
      vendorSupportTicket: {
        findMany: jest.fn().mockResolvedValue([{ bookingId: booking.id }]),
        findFirst: jest.fn().mockResolvedValueOnce(dispute).mockResolvedValue(null),
      },
    };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any,
      {} as any, {} as any, {} as any, { forAdmin: (row: any) => row } as any);
    const actor = { sub: 'reviewer', role: 'ADMIN' as const, email: 'reviewer@example.test', tenantId: null };
    const filters = { bookingId: booking.id, source: 'DISPUTE', status: { not: 'RESOLVED' } };

    await expect(service.adminDetail(booking.id, { ...actor, staffRole: 'OPERATIONS' })).resolves.toMatchObject({
      hasOpenDispute: true, openDispute: dispute,
    });
    expect(prisma.vendorSupportTicket.findFirst).toHaveBeenNthCalledWith(1, {
      where: { AND: [{}, filters] }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], select: { id: true, code: true },
    });

    await expect(service.adminDetail(booking.id, { ...actor, staffRole: 'FINANCE' })).resolves.toMatchObject({
      hasOpenDispute: true, openDispute: null,
    });
    expect(prisma.vendorSupportTicket.findFirst).toHaveBeenNthCalledWith(2,
      expect.objectContaining({ where: { AND: [{ topic: 'PAYMENT' }, filters] } }));

    await expect(service.adminDetail(booking.id, actor)).resolves.toMatchObject({
      hasOpenDispute: true, openDispute: null,
    });
    expect(prisma.vendorSupportTicket.findFirst).toHaveBeenCalledTimes(2);
  });

  it('includes manual and vendor rejections in the combined rejected queue', async () => {
    const prisma: any = {
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
      booking: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { forAdmin: (row: any) => row } as any);
    await service.adminList({ statusGroup: 'REJECTED' } as any);
    expect(prisma.booking.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { status: { in: [BookingStatus.VENDOR_REJECTED, BookingStatus.MANUAL_REJECTED] } },
    }));
  });
});


describe('Booking staff notes', () => {
  it('stores one staff audit entry across retries and rejects changed text for the same request', async () => {
    const tx = { $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'b' }]),
      booking: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'b' }) },
      auditLog: { findFirst: jest.fn() } };
    const db = { $transaction: (action: (db: typeof tx) => unknown) => action(tx) };
    const saved = { id: 'note', createdAt: new Date(), reason: 'Called supplier' };
    const audit = { write: jest.fn().mockResolvedValue(saved) };
    const service = new BookingsService(db as any, {} as any, audit as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    const actor = { sub: 'staff', role: 'ADMIN' } as any;
    const draft = { requestId: 'r', note: ' Called supplier ' };
    tx.auditLog.findFirst.mockResolvedValueOnce(null).mockResolvedValue(saved);
    await expect(service.addAdminNote(actor, 'b', draft)).resolves.toEqual(saved);
    await expect(service.addAdminNote(actor, 'b', draft)).resolves.toEqual(saved);
    await expect(service.addAdminNote(actor, 'b', { ...draft, note: 'Different' })).rejects.toThrow('already saved');
    await expect(service.addAdminNote(actor, 'b', { ...draft, note: ' ' })).rejects.toThrow('Enter a booking note');
    expect(audit.write).toHaveBeenCalledTimes(1);
    expect(audit.write).toHaveBeenCalledWith(tx, expect.objectContaining({ action: 'ADMIN_BOOKING_NOTE', entityType: 'Booking', entityId: 'b', reason: 'Called supplier' }));
  });
});

describe('Agent public booking references', () => {
  it('searches public references while retaining agent and canonical-record scope', async () => {
    const prisma: any = {
      publicIdentifier: { findMany: jest.fn().mockResolvedValueOnce([{ entityId: 'booking-1' }]).mockResolvedValueOnce([{ entityId: 'booking-1', publicCode: 'AG-26110012' }]) },
      booking: { findMany: jest.fn().mockResolvedValue([{ id: 'booking-1', bookingCode: 'VY-INTERNAL' }]) },
    };
    const projection: any = { forAgent: jest.fn((row) => row) };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, projection);
    const rows = await service.agentList({ role: 'TRAVEL_AGENT', tenantId: 'agent-1', sub: 'user-1' } as any, { q: ' AG-26110012 ' } as any);
    expect(prisma.booking.findMany.mock.calls[0][0].where).toMatchObject({ agentTenantId: 'agent-1', recordType: 'CANONICAL', OR: expect.arrayContaining([{ id: { in: ['booking-1'] } }]) });
    expect(rows[0].publicCode).toBe('AG-26110012');
  });
  it('returns a public reference from the tenant-scoped detail lookup', async () => {
    const prisma: any = { booking: { findFirst: jest.fn().mockResolvedValue({ id: 'booking-1', bookingCode: 'VY-INTERNAL' }) }, publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityId: 'booking-1', publicCode: 'AG-26110012' }]) } };
    const service = new BookingsService(prisma, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, { forAgent: (row: any) => row } as any);
    expect(await service.agentDetail({ role: 'TRAVEL_AGENT', tenantId: 'agent-1', sub: 'user-1' } as any, 'booking-1')).toMatchObject({ publicCode: 'AG-26110012' });
    expect(prisma.booking.findFirst.mock.calls[0][0].where).toEqual({ id: 'booking-1', recordType: 'CANONICAL', agentTenantId: 'agent-1' });
  });
});

it('exports supplier amounts with zero, original and missing amounts distinct, and no guest charge fallback', async () => {
  const service = new BookingsService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  const row = { bookingCode: 'BK', productName: 'Tea, tour', serviceDate: new Date('2026-12-16'),
    travellers: [], pax: 4, customerName: 'Guest', amount: 99999, currency: 'INR', status: 'COMPLETED' };
  jest.spyOn(service, 'vendorPage').mockResolvedValue({ pagination: { totalPages: 1 }, items: [
    { ...row, economics: { vendorPayable: '120', netVendorPayable: '110.75' } },
    { ...row, status: 'NO_SHOW', bookingStatus: 'CANCELLED', finalVendorPayable: 0, economics: { vendorPayable: 40 } },
    { ...row, status: 'CANCELLED', bookingStatus: 'CANCELLED', economics: { vendorPayable: 90 } },
    { ...row, channel: 'Demo offline archive', archiveSettlement: { code: 'SET-1', status: 'READY_FOR_PAYOUT', amount: '1764' } },
    { ...row, serviceDate: null, openValidFrom: new Date('2026-12-18'), openValidTo: new Date('2026-12-21') },
  ] } as any);
  const csv = await service.vendorCsv({ role: 'VENDOR' } as any, {});
  expect(csv).toContain('"Tea, tour",2026-12-16,,COMPLETED,4,110.75,INR,,Guest,Vendor payable');
  expect(csv).toContain('NO_SHOW,4,0,INR,,Guest,Final vendor payout');
  expect(csv).toContain('CANCELLED,4,90,INR,,Guest,Original vendor amount');
  expect(csv).toContain('2026-12-18 to 2026-12-21,,COMPLETED,4,N/A,INR,,Guest,Vendor amount unavailable');
  expect(csv).toContain('COMPLETED,4,1764,INR,,Guest,Settlement line,Demo offline archive,SET-1,READY_FOR_PAYOUT');
  expect(csv).not.toContain('99999');
});
