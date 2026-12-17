import type { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { adminBookingViewFilters } from '../bookings/admin-booking-views';
import { listMissingMmtMappings } from '../distribution/mmt-category-mappings';
import type { PrismaService } from '../prisma/prisma.service';
import { supportStaffScope } from '../vendor-growth/support.service';

async function countFeedErrors(prisma: PrismaService, actor: AuthUser) {
  if (hasPermission(actor, 'distribution.event.view')) return prisma.distributionProjectionFailure.count();
  // Read-only channel health shows counts only for errors tied to a channel shown in the overview.
  const [row] = await prisma.$queryRaw<{ total: number }[]>`
    SELECT count(*)::int AS total FROM "DistributionProjectionFailure" failure
    WHERE EXISTS (
      SELECT 1 FROM "DistributionChannel" channel
      WHERE channel.id = failure."channelId" OR channel.id = ANY(failure."affectedChannelIds")
    )
  `;
  return row.total;
}

export async function readDistributionIssueCounts(prisma: PrismaService, actor: AuthUser, now = new Date()) {
  if (!hasPermission(actor, 'distribution.view')) return undefined;
  const [feedErrors, categoryIssues] = await Promise.all([
    countFeedErrors(prisma, actor),
    listMissingMmtMappings(prisma, now),
  ]);
  return { feedErrors, categoryIssues: categoryIssues.length };
}

export async function readAdminNavigationCounts(prisma: PrismaService, actor: AuthUser) {
  const supportScope = supportStaffScope(actor);
  const [bookings, distribution, support] = await Promise.all([
    hasPermission(actor, 'admin.booking.read')
      ? prisma.booking.count({ where: adminBookingViewFilters().ATTENTION }) : undefined,
    readDistributionIssueCounts(prisma, actor),
    supportScope ? prisma.vendorSupportTicket.count({ where: { ...supportScope, status: { not: 'RESOLVED' } } }) : undefined,
  ]);
  return {
    ...(bookings !== undefined && { bookings }),
    ...(distribution && { distribution: distribution.feedErrors + distribution.categoryIssues }),
    ...(support !== undefined && { support }),
  };
}
