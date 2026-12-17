import type { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { pendingConfirmationDueSoon } from '../bookings/admin-booking-views';
import { automaticRefundAlertWhere } from '../bookings/automatic-refund';
import { listMissingMmtMappings } from '../distribution/mmt-category-mappings';
import { projectionFailureChannels } from '../distribution/projection-failure-channels';
import { reportingSource } from '../distribution/reporting-source';
import type { PrismaService } from '../prisma/prisma.service';
import { readDistributionIssueCounts } from './admin-navigation-counts';
import { expiringCoverageAt, vendorDocumentExpiryDeadline } from './vendor-document-expiry-window';

type OperationalAlert = {
  count: number;
  singular: string;
  plural: string;
  page: 'bookings' | 'distribution' | 'vendors' | 'refunds';
  vendorId?: string;
  bookingId?: string;
  refundId?: string;
  channelId?: string;
  tab?: 'failed';
  section?: 'confirmation-due' | 'sync-errors' | 'automatic-refunds' | 'expiring-documents';
  issueKind?: 'feed' | 'category' | 'unassigned-feed';
};

async function readDistributionAlerts(prisma: PrismaService, actor: AuthUser, now: Date): Promise<OperationalAlert[]> {
  if (!hasPermission(actor, 'distribution.view')) return [];
  if (!hasPermission(actor, 'distribution.event.view')) {
    const counts = await readDistributionIssueCounts(prisma, actor, now);
    const alerts: OperationalAlert[] = [];
    if (counts?.feedErrors) alerts.push({ count: counts.feedErrors, singular: 'feed sync error', plural: 'feed sync errors', page: 'distribution' });
    if (counts?.categoryIssues) alerts.push({ count: counts.categoryIssues, singular: 'MakeMyTrip listing needs a category mapping',
      plural: 'MakeMyTrip listings need a category mapping', page: 'distribution' });
    return alerts;
  }
  const [channels, failures, categoryIssues] = await Promise.all([
    prisma.distributionChannel.findMany({ select: { id: true, name: true, code: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    prisma.distributionProjectionFailure.findMany({ select: { channelId: true, affectedChannelIds: true } }),
    listMissingMmtMappings(prisma, now),
  ]);
  const knownChannels = new Set(channels.map(channel => channel.id));
  const feedCounts = new Map<string, number>();
  let unassigned = 0;
  for (const failure of failures) {
    const ids = [...new Set(projectionFailureChannels(failure))].filter(id => knownChannels.has(id));
    if (!ids.length) unassigned++;
    for (const id of ids) feedCounts.set(id, (feedCounts.get(id) ?? 0) + 1);
  }
  const categoryCounts = new Map<string, number>();
  for (const issue of categoryIssues) categoryCounts.set(issue.channelId, (categoryCounts.get(issue.channelId) ?? 0) + 1);
  const alerts: OperationalAlert[] = [];
  for (const { id: channelId, name, code } of channels) {
    const channelName = reportingSource(code)?.name ?? name;
    const feedCount = feedCounts.get(channelId);
    const categoryCount = categoryCounts.get(channelId);
    if (feedCount) alerts.push({ count: feedCount, singular: `feed sync error on ${channelName}`, plural: `feed sync errors on ${channelName}`,
      page: 'distribution', channelId, section: 'sync-errors', issueKind: 'feed' });
    if (categoryCount) alerts.push({ count: categoryCount, singular: `listing on ${channelName} needs a category mapping`,
      plural: `listings on ${channelName} need a category mapping`, page: 'distribution', channelId, section: 'sync-errors', issueKind: 'category' });
  }
  if (unassigned) alerts.push({ count: unassigned, singular: 'feed sync error without an identified channel',
    plural: 'feed sync errors without an identified channel', page: 'distribution', section: 'sync-errors', issueKind: 'unassigned-feed' });
  return alerts;
}

export async function readAdminOperationalAlerts(prisma: PrismaService, actor: AuthUser, now = new Date()) {
  const watchBookings = hasPermission(actor, 'admin.booking.read') &&
    (actor.role === 'SUPER_ADMIN' || !actor.staffRole || ['OPERATIONS', 'SUPPLY'].includes(actor.staffRole));
  const watchDocuments = hasPermission(actor, 'document.review') && hasPermission(actor, 'admin.vendor.directory');
  const deadline = vendorDocumentExpiryDeadline(now);
  const [nearDue, docs, distribution, failed] = await Promise.all([
    watchBookings ? prisma.booking.findMany({ where: pendingConfirmationDueSoon(now), select: { id: true } }) : [],
    watchDocuments ? prisma.vendorDocument.findMany({
      where: { tenant: { kind: 'VENDOR' }, versions: { some: { status: 'VERIFIED', expiresAt: { gte: now, lte: deadline } } } },
      select: {
        type: true, tenantId: true, tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } },
        versions: { orderBy: { versionNumber: 'desc' }, select: { status: true, expiresAt: true } },
      },
    }) : [],
    readDistributionAlerts(prisma, actor, now),
    hasPermission(actor, 'refund.manage') && prisma.refund ? prisma.refund.count({ where: automaticRefundAlertWhere }) : 0,
  ]);

  const alerts: OperationalAlert[] = [];
  if (failed) {
    const refund = failed === 1 ? await prisma.refund.findFirst({
      where: automaticRefundAlertWhere, orderBy: { id: 'asc' }, select: { id: true, bookingId: true },
    }) : null;
    alerts.push({ count: failed, singular: 'automatic refund needs attention', plural: 'automatic refunds need attention',
      page: 'refunds', tab: 'failed',
      ...(refund ? { refundId: refund.id, bookingId: refund.bookingId } : { section: 'automatic-refunds' as const }),
    });
  }
  if (nearDue.length) alerts.push({ count: nearDue.length, singular: 'booking is close to vendor confirmation expiry',
    plural: 'bookings are close to vendor confirmation expiry', page: 'bookings', section: 'confirmation-due',
    ...(nearDue.length === 1 && { bookingId: nearDue[0].id }) });
  alerts.push(...distribution);
  const expiringByVendor = new Map<string, { name: string; count: number }>();
  for (const doc of docs) {
    if (!expiringCoverageAt(doc, now, deadline)) continue;
    const entry = expiringByVendor.get(doc.tenantId) ?? { name: doc.tenant.vendorProfile?.legalBusinessName || doc.tenant.name, count: 0 };
    entry.count++;
    expiringByVendor.set(doc.tenantId, entry);
  }
  const expiring = [...expiringByVendor].sort(([firstId, first], [secondId, second]) =>
    first.name.localeCompare(second.name) || firstId.localeCompare(secondId));
  for (const [vendorId, { name, count }] of expiring) {
    alerts.push({ count, singular: `document for ${name} expires within 30 days`,
      plural: `documents for ${name} expire within 30 days`, page: 'vendors', vendorId, section: 'expiring-documents' });
  }
  return alerts;
}
