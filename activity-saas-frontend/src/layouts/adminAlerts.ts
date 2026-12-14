import type { AdminPage } from '../App';

export type AdminAlertNavigation = {
  q?: string;
  vendorId?: string;
  bookingId?: string;
  section?: 'confirmation-due' | 'sync-errors';
  queueType?: string;
  queueView?: 'mine' | 'all' | 'overdue';
  workItemId?: string;
};

export type OperationalAlert = {
  count: number;
  singular: string;
  plural: string;
  page: 'bookings' | 'distribution' | 'vendors';
  vendorId?: string;
  section?: 'confirmation-due' | 'sync-errors';
};

type QueueCounts = { total: number; overdue: number; types: { type: string; count: number; overdue: number }[] };
export type QueueSummary = QueueCounts & { mine?: QueueCounts };

type AdminAlert = { id: string; label: string; page: AdminPage; options?: AdminAlertNavigation };

export function actionAlerts(operational: OperationalAlert[], queue: QueueSummary | null | undefined) {
  const alerts: AdminAlert[] = operational.map(({ page, count, singular, plural, vendorId, section }) => ({
    id: page + (vendorId || ''), label: `${count} ${count === 1 ? singular : plural}`, page, options: { vendorId, section },
  }));
  const productReviews = queue?.types?.find(group => group.type === 'PRODUCT')?.overdue ?? 0;
  if (productReviews > 0) {
    alerts.push({
      id: 'overdue-products', label: `${productReviews} ${productReviews === 1 ? 'product review is' : 'product reviews are'} past SLA`,
      page: 'approvals', options: { queueType: 'PRODUCT', queueView: 'overdue' },
    });
  }
  const payouts = queue?.types?.find(group => group.type === 'PAYOUT')?.count ?? 0;
  if (payouts > 0) {
    alerts.push({
      id: 'payouts', label: `${payouts} ${payouts === 1 ? 'payout is' : 'payouts are'} waiting for release review`,
      page: 'approvals', options: { queueType: 'PAYOUT' },
    });
  }
  return alerts;
}

export const staffAlertsChanged = 'voya:staff-alerts-changed';
