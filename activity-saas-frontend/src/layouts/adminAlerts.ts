import type { AdminPage } from '../App';

export type AdminAlertNavigation = {
  q?: string;
  vendorId?: string;
  bookingId?: string;
  productId?: string;
  agentId?: string;
  refundId?: string;
  channelId?: string;
  section?: OperationalAlert['section'] | 'second-approval';
  tab?: 'payouts' | 'failed' | 'onboarding' | 'applications' | 'wallets' | 'invoices';
  payoutId?: string;
  batchId?: string;
  invoiceId?: string;
  walletEntry?: string;
  walletAgency?: string;
  queueType?: string;
  queueView?: 'mine' | 'all' | 'overdue';
  workItemId?: string;
  issueKind?: OperationalAlert['issueKind'];
};

export type OperationalAlert = {
  count: number;
  singular: string;
  plural: string;
  page: 'bookings' | 'distribution' | 'vendors' | 'refunds';
  vendorId?: string;
  bookingId?: string;
  refundId?: string;
  channelId?: string;
  section?: 'confirmation-due' | 'sync-errors' | 'automatic-refunds' | 'expiring-documents';
  tab?: 'failed';
  issueKind?: 'feed' | 'category' | 'unassigned-feed';
};

type QueueCounts = { total: number; overdue: number; types: { type: string; count: number; overdue: number }[] };
export type QueueSummary = QueueCounts & {
  mine?: QueueCounts;
  reviewAlerts?: {
    overdueProducts: { count: number; item: { id: string; title: string } | null };
    payoutApprovals: { count: number; payoutId: string | null };
  };
};

type AdminAlert = { id: string; label: string; page: AdminPage; severity: 'warning' | 'error'; options?: AdminAlertNavigation };

export function actionAlerts(operational: OperationalAlert[], queue: QueueSummary | null | undefined) {
  const alerts: AdminAlert[] = operational.map(({ page, count, singular, plural, vendorId, bookingId, refundId, channelId, section, tab, issueKind }) => ({
    id: [page, vendorId || channelId || singular, issueKind].join(':'), label: `${count} ${count === 1 ? singular : plural}`, page,
    severity: page === 'distribution' || page === 'refunds' ? 'error' : 'warning',
    options: { vendorId, section, ...(bookingId && { bookingId }), ...(refundId && { refundId }),
      ...(tab && { tab }), ...(channelId && { channelId }), ...(issueKind && { issueKind }) },
  }));
  const overdue = queue?.reviewAlerts?.overdueProducts;
  const productReviews = overdue?.count ?? queue?.types?.find(group => group.type === 'PRODUCT')?.overdue ?? 0;
  if (productReviews > 0) {
    const item = overdue?.item;
    alerts.push({
      id: 'overdue-products', label: item ? item.title + ' review is past SLA'
        : `${productReviews} ${productReviews === 1 ? 'product review is' : 'product reviews are'} past SLA`,
      page: 'approvals', severity: 'error', options: { queueType: 'PRODUCT', queueView: 'overdue', ...(item && { workItemId: item.id }) },
    });
  }
  const payouts = queue?.reviewAlerts?.payoutApprovals;
  if (payouts?.count) {
    alerts.push({
      id: 'payouts', label: `${payouts.count} ${payouts.count === 1 ? 'payout is' : 'payouts are'} waiting for your approval`,
      page: 'settlements', severity: 'warning', options: { tab: 'payouts', section: 'second-approval', ...(payouts.payoutId && { payoutId: payouts.payoutId }) },
    });
  }
  return alerts;
}

export const staffAlertsChanged = 'voya:staff-alerts-changed';
