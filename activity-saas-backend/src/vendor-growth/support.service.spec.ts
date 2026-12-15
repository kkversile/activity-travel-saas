import { SupportService } from './support.service';
import type { AuthUser } from '../common/auth.types';

const staff: AuthUser = { sub: 'staff', email: 'staff@example.test', tenantId: null, role: 'ADMIN', staffRole: 'SUPPLY' };

describe('Admin support case updates', () => {
  it('checks the reviewed timestamp under lock before saving status or a note', async () => {
    const updatedAt = new Date();
    const row = { source: 'VENDOR', code: 'T-100', topic: 'BOOKING', tenantId: 'tenant', status: 'OPEN',
      priority: 'HIGH', updatedAt, firstResponseRequestedAt: updatedAt, _count: { messages: 1 } };
    const tx = { $queryRaw: jest.fn(), vendorSupportTicket: { findFirst: jest.fn().mockResolvedValue(row), update: jest.fn() } };
    const db = { $transaction: jest.fn(async callback => callback(tx)) };
    const audit = { write: jest.fn() };
    const service = new SupportService(db as never, audit as never, {} as never);
    jest.spyOn(service, 'detail').mockResolvedValue({ id: 'request' } as never);
    await expect(service.update(staff, true, 'request', {
      expectedUpdatedAt: new Date(+updatedAt - 1000).toISOString(), status: 'RESOLVED', body: 'Resolution draft',
    })).rejects.toMatchObject({ status: 409, response: { code: 'SUPPORT_TICKET_CHANGED' } });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.vendorSupportTicket.update).not.toHaveBeenCalled();
    expect(audit.write).not.toHaveBeenCalled();
    await service.update(staff, true, 'request', { expectedUpdatedAt: updatedAt.toISOString(), status: 'INVESTIGATING' });
    expect(tx.vendorSupportTicket.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      status: 'INVESTIGATING', updatedAt: expect.any(Date),
    }) }));
    expect(tx.vendorSupportTicket.update.mock.calls[0][0].data.updatedAt.getTime()).toBeGreaterThan(updatedAt.getTime());
    expect(audit.write).toHaveBeenCalledTimes(1);
  });
});

describe('Admin support inbox search', () => {
  it('resolves public booking references for the visible staff rows and keeps the partner list unchanged', async () => {
    const dispute = { id: 'dispute', bookingId: 'public-booking', source: 'DISPUTE' };
    const request = { id: 'request', bookingId: 'legacy-booking', source: 'VENDOR' };
    const db = {
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityId: 'public-booking', publicCode: 'VY-1001' }]) },
      booking: { findMany: jest.fn().mockResolvedValue([
        { id: 'public-booking', bookingCode: 'hidden-legacy-code', channel: 'MAKE_MY_TRIP' },
        { id: 'legacy-booking', bookingCode: 'LEG-20', channel: 'VOYA_WEB' },
      ]) },
      vendorSupportTicket: { findMany: jest.fn().mockResolvedValueOnce([dispute, request])
        .mockResolvedValueOnce([{ id: 'request', source: 'VENDOR' }]) },
    };
    const service = new SupportService(db as never, {} as never, {} as never);
    await expect(service.list({ ...staff, staffRole: 'OPERATIONS' }, true)).resolves.toEqual([
      { ...dispute, bookingReference: 'VY-1001', bookingChannel: 'MAKE_MY_TRIP' },
      { ...request, bookingReference: 'LEG-20' },
    ]);
    expect(db.publicIdentifier.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { entityType: 'BOOKING', entityId: { in: ['public-booking', 'legacy-booking'] } },
    }));
    await expect(service.list({ ...staff, role: 'VENDOR', tenantId: 'tenant' }, false))
      .resolves.toEqual([{ id: 'request', source: 'VENDOR' }]);
    expect(db.booking.findMany).toHaveBeenCalledTimes(1);
    expect(db.publicIdentifier.findMany).toHaveBeenCalledTimes(1);
  });

  it('combines a booking reference match with the role, status, and history cursor', async () => {
    const before = new Date('2026-12-14T10:00:00Z');
    const db = {
      publicIdentifier: { findFirst: jest.fn().mockResolvedValue({ entityId: 'matching-booking' }) },
      booking: { findMany: jest.fn().mockResolvedValue([{ id: 'matching-booking' }]) },
      vendorSupportTicket: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new SupportService(db as never, {} as never, {} as never);
    await service.list(staff, true, 'OPEN', before.toISOString(), 'earlier-ticket', 'scoped-booking', ' vy-1001 ');
    expect(db.publicIdentifier.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { entityType: 'BOOKING', publicCode: 'VY-1001' },
    }));
    expect(db.vendorSupportTicket.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        source: 'VENDOR', status: 'OPEN', bookingId: 'scoped-booking',
        AND: [
          { OR: [{ updatedAt: { lt: before } }, { updatedAt: before, id: { gt: 'earlier-ticket' } }] },
          { OR: [
            { code: { contains: 'vy-1001', mode: 'insensitive' } },
            { subject: { contains: 'vy-1001', mode: 'insensitive' } },
            { bookingId: { in: ['matching-booking'] } },
          ] },
        ],
      },
    }));
  });

  it('applies the canonical-booking restriction when a dispute uses a public reference', async () => {
    const tx = { booking: { findFirst: jest.fn().mockResolvedValue(null) } };
    const db = {
      publicIdentifier: { findFirst: jest.fn().mockResolvedValue({ entityId: 'legacy-booking' }) },
      $transaction: jest.fn(async callback => callback(tx)),
    };
    const service = new SupportService(db as never, {} as never, {} as never);
    await expect(service.logDispute({ ...staff, staffRole: 'OPERATIONS' }, {
      bookingCode: 'VY-1001', subject: 'Guest dispute', body: 'The guide did not arrive.',
    })).rejects.toThrow('Booking not found.');
    expect(tx.booking.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { recordType: 'CANONICAL', OR: [{ bookingCode: { equals: 'VY-1001', mode: 'insensitive' } }, { id: 'legacy-booking' }] },
    }));
  });

  it('uses the same role-scoped first-response cutoff for the overdue count and inbox filter', async () => {
    const now = new Date('2026-12-15T10:00:00Z');
    const overdue = {
      status: { not: 'RESOLVED' }, firstResponseAt: null, firstResponseRequestedAt: { lte: new Date('2026-12-15T08:00:00Z') },
    };
    const db = {
      globalSetting: { findUnique: jest.fn().mockResolvedValue({ value: { sla: { supportFirstResponseHours: 2 } } }) },
      vendorSupportTicket: { findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(7) },
    };
    const service = new SupportService(db as never, {} as never, {} as never);

    jest.useFakeTimers({ now });
    try {
      await expect(service.summary(staff, now)).resolves.toMatchObject({ firstResponseOverdue: 7, firstResponseTargetMinutes: 120 });
      await service.list(staff, true, 'INVESTIGATING', undefined, undefined, 'linked-booking', undefined, true);
      expect(db.vendorSupportTicket.count).toHaveBeenCalledWith({ where: { AND: [{ source: 'VENDOR' }, overdue] } });
      expect(db.vendorSupportTicket.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
        where: { source: 'VENDOR', status: 'INVESTIGATING', bookingId: 'linked-booking', AND: [overdue] },
        take: 50,
      }));
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('Support case refund links', () => {
  const operations: AuthUser = { ...staff, staffRole: 'OPERATIONS' };
  const pending = { id: 'refund', status: 'PENDING', reviewDecision: null, autoReason: null };
  const cases = [
    { name: 'a new manual refund', refund: pending, channel: 'VOYA_AGENT', tab: 'pending', review: 'AWAITING_REVIEW', open: true },
    { name: 'an approved refund', refund: { ...pending, reviewDecision: 'APPROVED' }, channel: 'VOYA_AGENT', tab: 'pending', review: 'APPROVED', open: false },
    { name: 'a rejected refund review', refund: { ...pending, reviewDecision: 'REJECTED' }, channel: 'VOYA_AGENT', tab: 'rejected', review: 'REJECTED', open: true },
    { name: 'an automatic refund', refund: { ...pending, autoReason: 'CONFIRMATION_EXPIRED' }, channel: 'VOYA_AGENT', tab: 'pending', review: 'AUTOMATIC', open: false },
    { name: 'a vendor website refund', refund: pending, channel: 'VENDOR_WEBSITE', tab: 'pending', review: 'CHANNEL_MANAGED', open: false },
  ];

  it.each(cases)('routes $name to the matching Finance lane', async ({ refund, channel, tab, review, open }) => {
    const db = {
      vendorSupportTicket: { findFirst: jest.fn().mockResolvedValue({ bookingId: 'booking' }) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      booking: { findUnique: jest.fn().mockResolvedValue({
        id: 'booking', channel, bookingCode: 'VY-1001',
        cancellation: { id: 'cancellation', financialState: 'REFUND_PENDING', refund },
      }) },
    };
    const service = new SupportService(db as never, {} as never, {} as never);
    await expect(service.detail(operations, true, 'ticket')).resolves.toMatchObject({
      booking: { refundId: 'refund', refundTab: tab, refundReviewState: review, openRefundApproval: open },
    });
    expect(db.booking.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({
        cancellation: { select: { id: true, financialState: true,
          refund: { select: { id: true, status: true, reviewDecision: true, autoReason: true } } } },
      }),
    }));
    await expect(service.detail(staff, true, 'ticket')).resolves.toMatchObject({
      booking: { refundId: null, refundTab: null, refundReviewState: null, openRefundApproval: false },
    });
  });
});

describe('Vendor help', () => {
  const actor: AuthUser = { ...staff, role: 'VENDOR', organizationRole: 'OWNER', tenantId: 'tenant-a' };
  const manager = { id: 'alice', role: 'ADMIN', active: true, staffRole: 'SUPPLY', fullName: 'Alice Clark' };
  function setup(assigned: typeof manager | null) {
    const db = {
      vendorProfile: { findUnique: jest.fn().mockResolvedValue({ accountManager: assigned }) },
      vendorSettlementPolicy: { findUnique: jest.fn().mockResolvedValue({ active: true, cycleMode: 'WEEKLY', weeklyDay: 4 }) },
      globalSetting: {
        findUnique: jest.fn().mockResolvedValue({ value: { sla: { qcHours: 36, supportFirstResponseHours: 5 } } }),
        findMany: jest.fn().mockResolvedValue([
          { id: 'vendor.help.alice', value: { email: 'manager@example.org', private: 'hidden' } },
          { id: 'vendor.help.team', value: { email: 'team@example.org' } },
        ]),
      },
    };
    return { db, service: new SupportService(db as never, {} as never, {} as never) };
  }
  it('uses only published fields for the assigned manager and reads the tenant cycle and live targets', async () => {
    const { db, service } = setup(manager);
    const result = await service.vendorHelp(actor);
    expect(db.vendorProfile.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: 'tenant-a' } }));
    expect(result).toMatchObject({ manager: 'Alice Clark', qcHours: 36, responseHours: 5, payout: { weeklyDay: 4 } });
    expect(result.contact).toEqual({ email: 'manager@example.org', phone: '', whatsapp: '', hours: '' });
  });
  it.each([null, { ...manager, active: false }])('restricts team fallback and financial fields', async assigned => {
    const { db, service } = setup(assigned);
    const result = await service.vendorHelp({ ...actor, organizationRole: 'OPERATIONS' });
    expect(result).toMatchObject({ manager: null, teamContact: true, contact: { email: 'team@example.org' }, payout: null });
    expect(db.vendorSettlementPolicy.findUnique).not.toHaveBeenCalled();
  });
});
