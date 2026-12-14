import { productionBookingWhere } from '../common/booking-reporting';
import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { readAdminOperationalAlerts } from './admin-operational-alerts';

const now = new Date('2026-12-14T06:00:00Z');
const actor = (staffRole?: AuthUser['staffRole']): AuthUser => ({
  role: 'ADMIN', sub: 'staff-1', email: 'staff@example.test', tenantId: null, staffRole,
});

function prisma(rows: unknown[]) {
  const db = {
    booking: { findMany: jest.fn().mockResolvedValue([{ id: 'booking-1' }, { id: 'booking-2' }]) },
    distributionProjectionFailure: { count: jest.fn().mockResolvedValue(3) },
    activityCategory: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue(rows),
  };
  return { db, client: db as unknown as PrismaService };
}

describe('Admin operational alerts', () => {
  it('uses the production booking deadline window and directs Supply to the affected vendor record', async () => {
    const { db, client } = prisma([{ vendorId: 'vendor-1', name: 'Harbour Trails', count: 1 }]);
    const alerts = await readAdminOperationalAlerts(client, actor('SUPPLY'), now);
    expect(alerts.map(({ count, page, section, vendorId }) => ({ count, page, section, vendorId }))).toEqual([
      { count: 2, page: 'bookings', section: 'confirmation-due' },
      { count: 1, page: 'vendors', vendorId: 'vendor-1' },
    ]);
    expect(alerts[0].bookingId).toBeUndefined();
    expect(db.booking.findMany).toHaveBeenCalledWith({ where: { ...productionBookingWhere,
      status: 'PENDING_VENDOR_CONFIRMATION', confirmationDueAt: { gte: now, lte: new Date('2026-12-14T08:00:00Z') },
    }, select: { id: true } });
    expect(db.distributionProjectionFailure.count).not.toHaveBeenCalled();
  });

  it('shows only channel-level errors to Revenue and directs them to the overview', async () => {
    const { db, client } = prisma([{ total: 1 }]);
    expect(await readAdminOperationalAlerts(client, actor('REVENUE'), now)).toEqual([
      { count: 1, singular: 'feed sync error', plural: 'feed sync errors', page: 'distribution' },
    ]);
    expect(db.booking.findMany).not.toHaveBeenCalled();
    expect(db.distributionProjectionFailure.count).not.toHaveBeenCalled();
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.$queryRaw.mock.calls[0][0].join('')).toContain('JOIN "DistributionChannel"');
  });

  it('does not query restricted data for QC', async () => {
    const { db, client } = prisma([]);
    expect(await readAdminOperationalAlerts(client, actor('QC'), now)).toEqual([]);
    expect(db.booking.findMany).not.toHaveBeenCalled();
    expect(db.distributionProjectionFailure.count).not.toHaveBeenCalled();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('opens the exact booking when one production booking is due', async () => {
    const { db, client } = prisma([]);
    db.booking.findMany.mockResolvedValueOnce([{ id: 'booking-1' }]);
    expect(await readAdminOperationalAlerts(client, actor('OPERATIONS'), now)).toEqual([
      expect.objectContaining({ count: 1, page: 'bookings', section: 'confirmation-due', bookingId: 'booking-1' }),
    ]);
  });
});
