import { SupportService } from './support.service';
import type { AuthUser } from '../common/auth.types';

const staff: AuthUser = { sub: 'staff', email: 'staff@example.test', tenantId: null, role: 'ADMIN', staffRole: 'SUPPLY' };

describe('Admin support inbox search', () => {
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
});
