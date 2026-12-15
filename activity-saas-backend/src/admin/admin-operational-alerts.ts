import type { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { pendingConfirmationDueSoon } from '../bookings/admin-booking-views';
import { automaticRefundAlertWhere } from '../bookings/automatic-refund';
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
  tab?: 'failed';
  section?: 'confirmation-due' | 'sync-errors' | 'automatic-refunds' | 'expiring-documents';
  issueKind?: 'feed' | 'category';
};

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
    readDistributionIssueCounts(prisma, actor, now),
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
  if (distribution?.feedErrors) alerts.push({ count: distribution.feedErrors, singular: 'feed sync error', plural: 'feed sync errors',
    page: 'distribution', ...(hasPermission(actor, 'distribution.event.view') && { section: 'sync-errors', issueKind: 'feed' }) });
  if (distribution?.categoryIssues) alerts.push({ count: distribution.categoryIssues, singular: 'MakeMyTrip listing needs a category mapping',
    plural: 'MakeMyTrip listings need a category mapping',
    page: 'distribution', ...(hasPermission(actor, 'distribution.event.view') && { section: 'sync-errors', issueKind: 'category' }) });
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
