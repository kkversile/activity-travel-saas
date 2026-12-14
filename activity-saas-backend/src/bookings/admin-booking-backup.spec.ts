import { BookingsService } from './bookings.service';

const start = new Date('2030-06-02T05:00Z');
const end = new Date('2030-06-02T06:00Z');
const actor = { sub: 'operations-reviewer', role: 'ADMIN' } as any;

function setup() {
  const booking = {
    id: 'booking-1', version: 2, recordType: 'CANONICAL', status: 'PENDING_VENDOR_CONFIRMATION', currency: 'INR', amount: 100,
    confirmationDueAt: new Date('2030-06-01'), serviceDate: new Date('2030-06-02'), vendorTenantId: 'vendor-1', productId: 'product-1',
    variantId: 'variant-1', sessionId: 'session-1', channel: 'VOYA_AGENT', units: 1, agentTenantId: 'agency',
    travellers: [{ travellerType: 'ADULT', quantity: 1 }], events: [],
    inventoryHolds: [{ status: 'ACTIVE' }], economicsSnapshot: {},
    operationalSnapshot: { cancellationPolicyFingerprint: 'unchanged', questionsSnapshot: [],
      sessionSnapshot: { startsAt: start.toISOString(), endsAt: end.toISOString() },
      confirmationPolicySnapshot: { selectionRule: { autoFailover: true } } },
  };
  const session = { id: 'session-2', serviceDate: booking.serviceDate, startsAt: start, endsAt: end };
  const plan = {
    id: 'plan-2',
    variant: { product: { id: 'product-2', tenantId: 'vendor-2', tenant: { name: 'Backup vendor' },
      currentRevision: { productName: 'Backup tour', bookingQuestions: [] } } },
    channelMappings: [{ enabled: true, channel: { code: 'VOYA_AGENT', active: true } }],
    scheduleMappings: [{ scheduleTemplate: { timezone: 'Asia/Kolkata', sessions: [session] } }],
  };
  const tx = {
    $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: booking.id }]),
    financialEvent: { findFirst: jest.fn().mockResolvedValue(null) },
    booking: { findUnique: jest.fn().mockResolvedValue(booking), findUniqueOrThrow: jest.fn().mockResolvedValue(booking) },
    product: { findUnique: jest.fn().mockResolvedValue({ experienceMasterId: 'master' }) },
    experienceMasterOptionPlacement: { findUnique: jest.fn().mockResolvedValue({ masterOptionId: 'option', masterOption: { active: true } }) },
    ratePlan: { findMany: jest.fn().mockResolvedValue([plan]) },
  };
  const eligibility = { evaluate: jest.fn().mockResolvedValue({ eligible: true, capacityConsumption: 1 }) };
  const commercial = { evaluateInternal: jest.fn().mockResolvedValue({ ready: true, finalAmount: '100.00', currency: 'INR',
    bookingMode: 'VENDOR_CONFIRMATION', ratePlanCommercialVersionId: 'v2' }) };
  const policy = { load: jest.fn().mockResolvedValue({ fingerprint: 'unchanged' }) };
  const projection = { forAdmin: jest.fn(row => row) };
  const prisma = { ...tx, $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => fn(tx)) };
  const service = new BookingsService(prisma as any, {} as any, {} as any, {} as any, eligibility as any, commercial as any,
    {} as any, policy as any, {} as any, projection as any);
  return { booking, session, tx, service, commercial, policy };
}

describe('Admin backup vendor reassignment', () => {
  it('previews and sends the same eligible offer through transactional supplier failover', async () => {
    const { booking, service, tx } = setup();
    const move = jest.spyOn(service as any, 'applyAutoFailover').mockResolvedValue(booking);
    const preview = await service.previewBackup(booking.id);
    expect(preview).toMatchObject({ expectedVersion: 2, candidate: { vendorName: 'Backup vendor', sessionId: 'session-2' } });
    expect(tx.ratePlan.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      variant: expect.objectContaining({ masterOptionPlacement: { masterOptionId: 'option' } }),
    }) }));
    await service.reassignBackup(actor, booking.id, { expectedVersion: 2, ratePlanId: 'plan-2', sessionId: 'session-2', reason: 'Supplier unavailable' });
    expect(move).toHaveBeenCalledWith(tx, booking, expect.objectContaining({ session: expect.objectContaining({
      scheduleTemplate: expect.objectContaining({ timezone: 'Asia/Kolkata' }),
    }) }), actor, 'Supplier unavailable', expect.any(Date), 'ADMIN_REASSIGNMENT');
  });

  it('leaves the original booking untouched after an intervening update', async () => {
    const { booking, service } = setup();
    const move = jest.spyOn(service as any, 'applyAutoFailover');
    await expect(service.reassignBackup(actor, booking.id, {
      expectedVersion: 1, ratePlanId: 'plan-2', sessionId: 'session-2', reason: 'Supplier unavailable',
    })).rejects.toThrow('booking changed');
    expect(move).not.toHaveBeenCalled();
  });

  it('rejects a later slot or changed price, policy or financial attribution', async () => {
    const { booking, session, service, commercial, policy, tx } = setup();
    session.startsAt = new Date(start.getTime() + 3600000);
    expect((await service.previewBackup(booking.id)).candidate).toBeNull();
    session.startsAt = start;
    commercial.evaluateInternal.mockResolvedValueOnce({ ready: true, finalAmount: '99.90', currency: 'INR', bookingMode: 'VENDOR_CONFIRMATION' });
    expect((await service.previewBackup(booking.id)).candidate).toBeNull();
    policy.load.mockResolvedValueOnce({ fingerprint: 'different' });
    expect((await service.previewBackup(booking.id)).candidate).toBeNull();
    tx.financialEvent.findFirst.mockResolvedValueOnce({ id: 'posted-entry' });
    expect((await service.previewBackup(booking.id)).candidate).toBeNull();
  });
});
