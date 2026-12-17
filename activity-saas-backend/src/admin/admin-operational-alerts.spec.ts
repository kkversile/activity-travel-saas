import { productionBookingWhere } from '../common/booking-reporting';
import { automaticRefundAlertWhere } from '../bookings/automatic-refund';
import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { readAdminOperationalAlerts } from './admin-operational-alerts';

const now = new Date('2026-12-14T06:00:00Z');
const actor = (staffRole?: AuthUser['staffRole']): AuthUser => ({
  role: 'ADMIN', sub: 'staff-1', email: 'staff@example.test', tenantId: null, staffRole,
});

function prisma(rows: unknown[], documents: unknown[] = []) {
  const db = {
    booking: { findMany: jest.fn().mockResolvedValue([{ id: 'booking-1' }, { id: 'booking-2' }]) },
    refund: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn().mockResolvedValue(null) },
    distributionProjectionFailure: { count: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    distributionChannel: { findMany: jest.fn().mockResolvedValue([]) },
    activityCategory: { findMany: jest.fn().mockResolvedValue([]) },
    productChannelMapping: { findMany: jest.fn().mockResolvedValue([]) },
    vendorDocument: { findMany: jest.fn().mockResolvedValue(documents) },
    $queryRaw: jest.fn().mockResolvedValue(rows),
  };
  return { db, client: db as unknown as PrismaService };
}

describe('Admin operational alerts', () => {
  it('uses the production booking deadline window and directs Supply to the affected vendor record', async () => {
    const { db, client } = prisma([], [{
      tenantId: 'vendor-1', tenant: { name: 'Harbour Trails' }, type: 'TRADE_LICENSE',
      versions: [{ status: 'PENDING', expiresAt: new Date('2027-12-14T06:00:00Z') },
        { status: 'VERIFIED', expiresAt: new Date('2026-12-20T06:00:00Z') }],
    }]);
    const alerts = await readAdminOperationalAlerts(client, actor('SUPPLY'), now);
    expect(alerts).toEqual([
      expect.objectContaining({ count: 2, page: 'bookings', section: 'confirmation-due' }),
      expect.objectContaining({ count: 1, page: 'vendors', vendorId: 'vendor-1', section: 'expiring-documents' }),
    ]);
    expect(alerts[0].bookingId).toBeUndefined();
    expect(db.booking.findMany).toHaveBeenCalledWith({ where: { ...productionBookingWhere,
      status: 'PENDING_VENDOR_CONFIRMATION', confirmationDueAt: { gte: now, lte: new Date('2026-12-14T08:00:00Z') },
    }, select: { id: true } });
    expect(db.distributionProjectionFailure.count).not.toHaveBeenCalled();
    expect(db.vendorDocument.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenant: { kind: 'VENDOR' },
        versions: { some: { status: 'VERIFIED', expiresAt: { gte: now, lte: new Date('2027-01-13T06:00:00Z') } } } },
    }));
  });

  it('shows only channel-level errors to Revenue and directs them to the overview', async () => {
    const { db, client } = prisma([{ total: 1 }]);
    expect(await readAdminOperationalAlerts(client, actor('REVENUE'), now)).toEqual([
      { count: 1, singular: 'feed sync error', plural: 'feed sync errors', page: 'distribution' },
    ]);
    expect(db.booking.findMany).not.toHaveBeenCalled();
    expect(db.distributionProjectionFailure.count).not.toHaveBeenCalled();
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    const query = db.$queryRaw.mock.calls[0][0].join('');
    expect(query).toContain('FROM "DistributionChannel"');
    expect(query).toContain('ANY(failure."affectedChannelIds")');
  });

  it('scopes channel alerts by issue kind and includes rolled-back and unassigned events', async () => {
    const { db, client } = prisma([]);
    db.distributionChannel.findMany.mockResolvedValue([
      { id: 'mmt', code: 'MMT', name: 'MakeMyTrip feed' },
      { id: 'partner', code: 'PARTNER', name: 'Other partner' },
    ]);
    db.distributionProjectionFailure.findMany.mockResolvedValue([
      { channelId: 'mmt', affectedChannelIds: [] },
      { channelId: null, affectedChannelIds: ['mmt', 'partner', 'partner'] },
      { channelId: 'partner', affectedChannelIds: [] },
      { channelId: null, affectedChannelIds: [] },
      { channelId: null, affectedChannelIds: ['removed-channel'] },
    ]);
    db.activityCategory.findMany.mockResolvedValue([{ id: 'cat-1', code: 'HERITAGE', name: 'Heritage walks',
      active: true, mmtCategoryCode: null }]);
    db.productChannelMapping.findMany.mockResolvedValue([{ productId: 'product-1', channelId: 'mmt',
      product: { productCode: 'P-100', currentRevision: { productName: 'Fort Kochi walk', category: 'HERITAGE' },
        tenant: { name: 'Harbour Trails' } } }]);
    const alerts = (await readAdminOperationalAlerts(client, actor(), now)).filter(alert => alert.page === 'distribution');
    expect(alerts).toEqual([
      expect.objectContaining({ count: 2, plural: 'feed sync errors on MakeMyTrip', channelId: 'mmt', section: 'sync-errors', issueKind: 'feed' }),
      expect.objectContaining({ count: 1, channelId: 'mmt', section: 'sync-errors', issueKind: 'category' }),
      expect.objectContaining({ count: 2, channelId: 'partner', section: 'sync-errors', issueKind: 'feed' }),
      expect.objectContaining({ count: 2, section: 'sync-errors', issueKind: 'unassigned-feed' }),
    ]);
    expect(alerts[3].channelId).toBeUndefined();
  });

  it('does not query restricted data for QC', async () => {
    const { db, client } = prisma([]);
    expect(await readAdminOperationalAlerts(client, actor('QC'), now)).toEqual([]);
    expect(db.booking.findMany).not.toHaveBeenCalled();
    expect(db.distributionProjectionFailure.count).not.toHaveBeenCalled();
    expect(db.distributionProjectionFailure.findMany).not.toHaveBeenCalled();
    expect(db.refund.count).not.toHaveBeenCalled();
    expect(db.vendorDocument.findMany).not.toHaveBeenCalled();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('opens the exact booking when one production booking is due', async () => {
    const { db, client } = prisma([]);
    db.booking.findMany.mockResolvedValueOnce([{ id: 'booking-1' }]);
    expect(await readAdminOperationalAlerts(client, actor('OPERATIONS'), now)).toEqual([
      expect.objectContaining({ count: 1, page: 'bookings', section: 'confirmation-due', bookingId: 'booking-1' }),
    ]);
  });

  it('opens a single failed automatic refund for Finance', async () => {
    const { db, client } = prisma([]);
    db.refund.count.mockResolvedValue(1);
    db.refund.findFirst.mockResolvedValue({ id: 'refund-1', bookingId: 'booking-1' });
    expect(await readAdminOperationalAlerts(client, actor('FINANCE'), now)).toEqual([
      expect.objectContaining({ count: 1, page: 'refunds', tab: 'failed', refundId: 'refund-1', bookingId: 'booking-1' }),
    ]);
    expect(db.refund.count).toHaveBeenCalledWith({ where: automaticRefundAlertWhere });
    expect(db.refund.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: automaticRefundAlertWhere }));
  });

  it('opens the filtered failure list for multiple automatic refunds', async () => {
    const { db, client } = prisma([]);
    db.refund.count.mockResolvedValue(3);
    expect(await readAdminOperationalAlerts(client, actor('FINANCE'), now)).toEqual([
      expect.objectContaining({ count: 3, page: 'refunds', tab: 'failed', section: 'automatic-refunds' }),
    ]);
    expect(db.refund.findFirst).not.toHaveBeenCalled();
  });
});
