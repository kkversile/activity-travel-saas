import type { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { adminBookingViewFilters } from '../bookings/admin-booking-views';
import type { PrismaService } from '../prisma/prisma.service';
import { supportStaffScope } from '../vendor-growth/support.service';

export async function countFeedErrors(prisma: PrismaService, actor: AuthUser) {
  if (!hasPermission(actor, 'distribution.view')) return undefined;
  if (hasPermission(actor, 'distribution.event.view')) return prisma.distributionProjectionFailure.count();
  // Read-only channel health shows counts only for errors tied to a channel shown in the overview.
  const [row] = await prisma.$queryRaw<{ total: number }[]>`
    SELECT count(*)::int AS total FROM "DistributionProjectionFailure" failure
    JOIN "DistributionChannel" channel ON channel.id=failure."channelId"
  `;
  return row.total;
}

export async function readAdminNavigationCounts(prisma: PrismaService, actor: AuthUser) {
  const supportScope = supportStaffScope(actor);
  const [bookings, distribution, support] = await Promise.all([
    hasPermission(actor, 'admin.booking.read')
      ? prisma.booking.count({ where: adminBookingViewFilters().ATTENTION }) : undefined,
    countFeedErrors(prisma, actor),
    supportScope ? prisma.vendorSupportTicket.count({ where: { ...supportScope, status: { not: 'RESOLVED' } } }) : undefined,
  ]);
  return {
    ...(bookings !== undefined && { bookings }),
    ...(distribution !== undefined && { distribution }),
    ...(support !== undefined && { support }),
  };
}
