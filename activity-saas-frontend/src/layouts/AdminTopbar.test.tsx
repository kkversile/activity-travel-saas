import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminTopbar from './AdminTopbar';
import { actionAlerts, staffAlertsChanged } from './adminAlerts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('Admin toolbar alerts', () => {
  it('links to the failed automatic refund record or the filtered refund list', () => {
    const message = { page: 'refunds', tab: 'failed', singular: 'automatic refund needs attention',
      plural: 'automatic refunds need attention' } as const;
    expect(actionAlerts([{ ...message, count: 1, bookingId: 'booking-1', refundId: 'refund-1' }], null)[0]?.options)
      .toEqual(expect.objectContaining({ bookingId: 'booking-1', refundId: 'refund-1', tab: 'failed' }));
    expect(actionAlerts([{ ...message, count: 2, section: 'automatic-refunds' }], null)[0]?.options)
      .toEqual(expect.objectContaining({ section: 'automatic-refunds', tab: 'failed' }));
  });

  it('sends a single overdue product or pending payout to its record', () => {
    const alerts = actionAlerts([], {
      total: 4, overdue: 1, types: [{ type: 'PAYOUT', count: 3, overdue: 0 }],
      reviewAlerts: {
        overdueProducts: { count: 1, item: { id: 'revision-1', title: 'Harbour kayaking' } },
        payoutApprovals: { count: 1, payoutId: 'payout-1' },
      },
    });
    expect(alerts).toEqual([
      { id: 'overdue-products', label: 'Harbour kayaking review is past SLA', page: 'approvals', severity: 'error',
        options: { queueType: 'PRODUCT', queueView: 'overdue', workItemId: 'revision-1' } },
      { id: 'payouts', label: '1 payout is waiting for your approval', page: 'settlements', severity: 'warning',
        options: { tab: 'payouts', section: 'second-approval', payoutId: 'payout-1' } },
    ]);
  });

  it('combines live alerts and unread escalations, filters destinations and opens the intended record', async () => {
    let unread = 1;
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/operational-alerts') return [
        { count: 2, singular: 'feed sync error', plural: 'feed sync errors', page: 'distribution', section: 'sync-errors', issueKind: 'feed' },
        { count: 1, singular: 'vendor document expires', plural: 'vendor documents expire', page: 'vendors', vendorId: 'vendor-1' },
      ] as never;
      return { unread, items: [{
        id: 'alert-1', title: 'Review the kayak listing', workType: 'PRODUCT', referenceId: 'revision-1', readAt: unread ? null : '2026-12-14',
      }] } as never;
    });
    const navigate = vi.fn();
    render(<AdminTopbar title="Reports" role="Admin" name="Kunal Shah" navigate={navigate} hrefFor={page => '/admin/' + page}
      canOpen={page => page !== 'vendors' && page !== 'users' && page !== 'settings'}
      queueSummary={{ total: 2, overdue: 1, types: [{ type: 'PRODUCT', count: 2, overdue: 1 }] }}
      mobileMenuOpen={false} mobileSearchOpen={false} onOpenMenu={vi.fn()} onCloseSearch={vi.fn()} logout={vi.fn()} />);
    const bell = screen.getByRole('button', { name: 'Alerts' });
    await waitFor(() => expect(bell).toHaveAccessibleDescription('2 active alerts, 1 unread staff alert'));
    fireEvent.click(bell);
    const alerts = within(screen.getByRole('region', { name: 'Alerts' }));
    expect(alerts.queryByText('1 vendor document expires')).not.toBeInTheDocument();
    const feed = alerts.getByRole('link', { name: '2 feed sync errors' });
    expect(feed).toHaveAttribute('href', '/admin/distribution');
    fireEvent.click(feed);
    expect(navigate).toHaveBeenLastCalledWith('distribution', { section: 'sync-errors', issueKind: 'feed', vendorId: undefined });
    fireEvent.click(bell);
    fireEvent.click(alertsForScreen().getByRole('link', { name: '1 product review is past SLA' }));
    expect(navigate).toHaveBeenLastCalledWith('approvals', { queueType: 'PRODUCT', queueView: 'overdue' });
    fireEvent.click(bell);
    fireEvent.click(alertsForScreen().getByRole('link', { name: /^Review the kayak listing/ }));
    expect(navigate).toHaveBeenLastCalledWith('approvals', { queueType: 'PRODUCT', workItemId: 'revision-1' });

    unread = 0;
    fireEvent(window, new Event(staffAlertsChanged));
    await waitFor(() => expect(bell).toHaveAccessibleDescription('2 active alerts, 0 unread staff alerts'));
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
    const account = within(screen.getByRole('region', { name: 'Account' }));
    expect(account.getByRole('button', { name: 'Sign out' })).toBeVisible();
    expect(account.queryByRole('link', { name: 'Staff & roles' })).not.toBeInTheDocument();
    expect(account.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  });
});

function alertsForScreen() {
  return within(screen.getByRole('region', { name: 'Alerts' }));
}
