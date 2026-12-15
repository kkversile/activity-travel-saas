import { readAdminDashboard } from './admin-dashboard';
import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';

it('groups legacy storefront sources and attributes a linked booking to its recorded sales channel', async () => {
  const actor: AuthUser = { sub: 'agent-manager', role: 'ADMIN', staffRole: 'AGENT_MANAGER', email: 'staff@example.test', tenantId: null };
  const booked = { currency: 'INR', createdAt: new Date('2026-12-12T10:00:00Z'), vendorTenantId: 'vendor',
    vendorTenant: { name: 'Coastal activities', vendorProfile: null }, status: 'CONFIRMED' };
  const booking = { findMany: jest.fn().mockResolvedValue([
    { ...booked, id: 'legacy-web', amount: 1000, channel: ' Direct - Voya ' },
    { ...booked, id: 'app', amount: 2000, channel: 'VOYA_APP' },
    { ...booked, id: 'legacy-mmt', amount: 3000, channel: 'MAKE_MY_TRIP' },
    { ...booked, id: 'linked-mmt', amount: 4000, channel: 'PARTNER_API', distributionChannel: { code: 'MMT', name: 'MMT' } },
    { ...booked, id: 'linked-partner', amount: 5000, channel: 'DIRECT - VOYA', distributionChannel: { code: 'COASTAL_B2B', name: 'Coastal Tours API' } },
    { ...booked, id: 'vendor-website', amount: 6000, channel: 'VENDOR_WEBSITE' },
  ]), groupBy: jest.fn().mockResolvedValue([]) };
  const prisma = { booking, agentProfile: { count: jest.fn().mockResolvedValue(0) }, tenant: { count: jest.fn().mockResolvedValue(0) },
    vendorReview: { groupBy: jest.fn().mockResolvedValue([]) }, $queryRaw: jest.fn().mockResolvedValue([]) };
  const dashboard = await readAdminDashboard(prisma as unknown as PrismaService, actor, '30d', new Date('2026-12-15T10:00:00Z'));

  expect(booking.findMany).toHaveBeenCalledWith(expect.objectContaining({
    select: expect.objectContaining({ distributionChannel: { select: { code: true, name: true } } }),
  }));
  expect(dashboard.market?.[0]).toMatchObject({ gmv: 21000, bookings: 6, channels: [
    { channel: 'MMT', value: 7000, count: 2 },
    { channel: 'VENDOR_WEBSITE', value: 6000, count: 1 },
    { channel: 'COASTAL_B2B', name: 'Coastal Tours API', value: 5000, count: 1 },
    { channel: 'VOYA_WEB', value: 3000, count: 2 },
  ] });
});

it.each([
  ['30d', '2026-12-15T10:00:00Z', '2026-10-16T18:30:00Z', '2026-11-15T10:00:00Z', 'previous 30 days'],
  ['month', '2026-03-31T06:30:00Z', '2026-01-31T18:30:00Z', '2026-02-28T06:30:00Z', 'previous month to date'],
  ['fy', '2028-02-29T18:00:00Z', '2026-03-31T18:30:00Z', '2027-02-28T18:00:00Z', 'same point last FY'],
])('uses a comparable calendar cutoff for %s and retains currencies with prior bookings', async (period, now, from, through, label) => {
  const actor: AuthUser = { sub: 'agent-manager', role: 'ADMIN', staffRole: 'AGENT_MANAGER', email: 'staff@example.test', tenantId: null };
  const booking = { findMany: jest.fn().mockResolvedValue([]),
    groupBy: jest.fn().mockResolvedValue([{ currency: 'USD', _sum: { amount: 500 } }]) };
  const prisma = { booking, agentProfile: { count: jest.fn().mockResolvedValue(0) }, tenant: { count: jest.fn().mockResolvedValue(0) },
    vendorReview: { groupBy: jest.fn().mockResolvedValue([]) }, $queryRaw: jest.fn().mockResolvedValue([]) };

  const dashboard = await readAdminDashboard(prisma as unknown as PrismaService, actor, period, new Date(now));

  expect(booking.groupBy).toHaveBeenCalledWith(expect.objectContaining({
    where: expect.objectContaining({ createdAt: { gte: new Date(from), lte: new Date(through) } }),
  }));
  expect(dashboard.comparison).toEqual({ label, from: new Date(from), through: new Date(through) });
  expect(dashboard.market).toMatchObject([{ currency: 'USD', gmv: 0, bookings: 0, changePercent: -100 }]);
});

it('reads the directory application count alongside the review-ready count', async () => {
  const actor: AuthUser = { sub: 'agency-reviewer', role: 'ADMIN', staffRole: 'AGENT_MANAGER', email: 'staff@example.test', tenantId: null };
  const prisma = {
    booking: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue([]) },
    agentProfile: { count: jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(1) },
    tenant: { count: jest.fn().mockResolvedValue(4) },
    vendorReview: { groupBy: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const result = await readAdminDashboard(prisma as unknown as PrismaService, actor, '30d');
  expect(result.health).toMatchObject({ activeAgents: 2, pendingApplications: 1, openApplications: 4 });
  expect(prisma.tenant.count).toHaveBeenCalledWith({
    where: {
      kind: 'TRAVEL_AGENT',
      OR: [{ agentProfile: { is: { verificationStatus: { in: ['PENDING', 'CHANGES_REQUESTED'] } } } },
        { agentProfile: { is: null } }],
    },
  });
});
