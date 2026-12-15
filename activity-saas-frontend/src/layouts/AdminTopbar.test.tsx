import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminTopbar from './AdminTopbar';
import type { AdminPage } from '../App';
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
        { count: 2, singular: 'feed sync error on MakeMyTrip', plural: 'feed sync errors on MakeMyTrip',
          page: 'distribution', channelId: 'mmt', section: 'sync-errors', issueKind: 'feed' },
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
    const feed = alerts.getByRole('link', { name: '2 feed sync errors on MakeMyTrip' });
    expect(feed).toHaveAttribute('href', '/admin/distribution');
    fireEvent.click(feed);
    expect(navigate).toHaveBeenLastCalledWith('distribution', { channelId: 'mmt', section: 'sync-errors', issueKind: 'feed', vendorId: undefined });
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

it.each([
  ['VENDOR', 'vendors', { vendorId: 'record-1' }],
  ['AGENT', 'agents', { agentId: 'record-1' }],
  ['BOOKING', 'bookings', { bookingId: 'record-1' }],
  ['REFUND', 'refunds', { refundId: 'record-1', bookingId: 'booking-1' }],
  ['WALLET_LEDGER', 'settlements', { walletEntry: 'record-1', walletAgency: 'agency-1', tab: 'wallets' }],
  ['PAYOUT', 'settlements', { payoutId: 'record-1', tab: 'payouts' }],
  ['SETTLEMENT_BATCH', 'settlements', { batchId: 'record-1' }],
  ['COMMISSION_INVOICE', 'settlements', { invoiceId: 'record-1', tab: 'invoices' }],
  ['PRODUCT', 'products', { productId: 'record-1' }],
  ['VARIANT', 'products', { productId: 'parent-1' }],
  ['RATE_PLAN', 'products', { productId: 'parent-1' }],
] as const)('opens the record selected by %s search', async (entityType, page, destination) => {
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.startsWith('/admin/lookup')) return { items: [{
      id: 'record-1', entityType, publicCode: 'REF-0001', title: 'Search result', detail: '', page,
      ...(['VARIANT', 'RATE_PLAN'].includes(entityType) && { productId: 'parent-1' }),
      ...(entityType === 'REFUND' && { bookingId: 'booking-1' }),
      ...(entityType === 'WALLET_LEDGER' && { walletAgency: 'agency-1' }),
    }] } as never;
    return (path === '/admin/operational-alerts' ? [] : { items: [], unread: 0 }) as never;
  });
  const navigate = vi.fn<(page: AdminPage, options?: unknown) => void>();
  render(<AdminTopbar title="Products" role="Admin" name="Kunal Shah" navigate={navigate} hrefFor={() => '/admin'}
    canOpen={() => true} queueSummary={null} mobileMenuOpen={false} mobileSearchOpen={false}
    onOpenMenu={vi.fn()} onCloseSearch={vi.fn()} logout={vi.fn()} />);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find by public ID' }), { target: { value: 'REF-0001' } });
  fireEvent.click(screen.getByRole('button', { name: 'Find' }));
  fireEvent.click(await screen.findByRole('button', { name: /Search result/ }));
  expect(navigate).toHaveBeenCalledWith(page, destination);
});

function alertsForScreen() {
  return within(screen.getByRole('region', { name: 'Alerts' }));
}
