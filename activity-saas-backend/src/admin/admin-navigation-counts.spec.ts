import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { readAdminNavigationCounts } from './admin-navigation-counts';

describe('Admin sidebar queue counts', () => {
  const booking = { count: jest.fn().mockResolvedValue(4) };
  const distributionProjectionFailure = { count: jest.fn().mockResolvedValue(3) };
  const activityCategory = { findMany: jest.fn().mockResolvedValue([]) };
  const productChannelMapping = { findMany: jest.fn().mockResolvedValue([]) };
  const vendorSupportTicket = { count: jest.fn().mockResolvedValue(2) };
  const queryRaw = jest.fn().mockResolvedValue([{ total: 1 }]);
  const prisma = { booking, distributionProjectionFailure, activityCategory, productChannelMapping, vendorSupportTicket, $queryRaw: queryRaw } as unknown as PrismaService;
  const admin = { sub: 'admin', email: 'admin@example.test', role: 'ADMIN', tenantId: null } satisfies AuthUser;

  beforeEach(() => jest.clearAllMocks());

  it('counts attention bookings and feed errors for regular Admin and omits restricted support', async () => {
    expect(await readAdminNavigationCounts(prisma, admin)).toEqual({ bookings: 4, distribution: 3 });
    expect(booking.count).toHaveBeenCalledWith({ where: { adminAttention: { isNot: null } } });
    expect(vendorSupportTicket.count).not.toHaveBeenCalled();
  });

  it.each([
    ['SUPPLY', { source: 'VENDOR' }],
    ['AGENT_MANAGER', { source: 'AGENT' }],
    ['FINANCE', { topic: 'PAYMENT' }],
    ['OPERATIONS', {}],
  ] as const)('counts unresolved tickets in the %s scope', async (staffRole, scope) => {
    expect(await readAdminNavigationCounts(prisma, { ...admin, staffRole })).toEqual({ bookings: 4, support: 2 });
    expect(vendorSupportTicket.count).toHaveBeenCalledWith({ where: { ...scope, status: { not: 'RESOLVED' } } });
    expect(distributionProjectionFailure.count).not.toHaveBeenCalled();
  });

  it('gives Revenue the visible channel-aggregate count and omits unrelated queues', async () => {
    expect(await readAdminNavigationCounts(prisma, { ...admin, staffRole: 'REVENUE' })).toEqual({ distribution: 1 });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(distributionProjectionFailure.count).not.toHaveBeenCalled();
    expect(booking.count).not.toHaveBeenCalled();
    expect(vendorSupportTicket.count).not.toHaveBeenCalled();
  });

  it('includes listings needing a category mapping in the channel count', async () => {
    activityCategory.findMany.mockResolvedValueOnce([{ id: 'category', code: 'ADVENTURE', name: 'Adventure', mmtCategoryCode: null, active: true }]);
    productChannelMapping.findMany.mockResolvedValueOnce([{ productId: 'p', channelId: 'mmt', product: {
      productCode: 'P-01', currentRevision: { productName: 'Rock climb', category: '  Adventure ' },
      tenant: { name: 'Local operator', vendorProfile: null },
    } }]);
    expect(await readAdminNavigationCounts(prisma, admin)).toEqual({ bookings: 4, distribution: 4 });
  });

  it('skips all operational counts for QC', async () => {
    expect(await readAdminNavigationCounts(prisma, { ...admin, staffRole: 'QC' })).toEqual({});
    expect(booking.count).not.toHaveBeenCalled();
    expect(distributionProjectionFailure.count).not.toHaveBeenCalled();
    expect(vendorSupportTicket.count).not.toHaveBeenCalled();
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
