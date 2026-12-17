import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminDashboard from './AdminDashboard';

afterEach(() => vi.restoreAllMocks());

it('keeps first publications on the calendar month when the dashboard period changes', async () => {
  const request = vi.spyOn(api, 'request').mockImplementation(async path => ({
    periodLabel: path.endsWith('fy') ? 'FY to date' : 'last 30 days',
    queue: { total: 0, overdue: 0, types: [], mine: { total: 0, overdue: 0, types: [] } },
    health: { liveProducts: 14, revisedThisPeriod: path.endsWith('fy') ? 12 : 2, firstPublishedThisMonth: 0 },
  }) as never);
  render(<AdminDashboard role="Supply" canNavigate={() => true} onNavigate={vi.fn()} onOpenVendor={vi.fn()} onQueueLoaded={vi.fn()} />);

  const supply = () => within(screen.getByRole('region', { name: 'Supply health' }));
  await screen.findByRole('region', { name: 'Supply health' });
  expect(supply().getByText('14')).toBeVisible();
  expect(supply().getByText('0 first published this month')).toBeVisible();
  expect(screen.getByText('2 current revisions reviewed in this period')).toBeVisible();

  fireEvent.change(screen.getByRole('combobox', { name: 'Period' }), { target: { value: 'fy' } });
  expect(await screen.findByText('12 current revisions reviewed in this period')).toBeVisible();
  expect(supply().getByText('0 first published this month')).toBeVisible();
  expect(request).toHaveBeenLastCalledWith('/admin/dashboard?period=fy');
});

it('labels the GMV chart with dates from the selected reporting period', async () => {
  const december = Array.from({ length: 7 }, (_, i) => `2026-12-0${i + 1}`);
  vi.spyOn(api, 'request').mockImplementation(async path => {
    const dates = path.endsWith('fy') ? ['2026-04-01', '2026-07-12', '2026-12-15'] : december;
    return {
      periodLabel: path.endsWith('fy') ? 'FY to date' : 'last 30 days',
      comparison: path.endsWith('fy') ? {
        label: 'same point last FY', from: '2025-03-31T18:30:00Z', through: '2025-12-15T10:00:00Z',
      } : { label: 'previous 30 days', from: '2026-10-16T18:30:00Z', through: '2026-11-15T10:00:00Z' },
      queue: { total: 0, overdue: 0, types: [], mine: { total: 0, overdue: 0, types: [] } },
      health: {},
      market: [{ currency: 'INR', gmv: 2400, bookings: 1, cancelled: 0, changePercent: path.endsWith('fy') ? -25 : 20,
        dailyGmv: dates.map((date, i) => ({ date, value: i === 0 ? 2400 : 0 })), channels: [], vendors: [] }],
    } as never;
  });
  const { container } = render(<AdminDashboard role="Admin" canNavigate={() => true}
    onNavigate={vi.fn()} onOpenVendor={vi.fn()} onQueueLoaded={vi.fn()} />);
  const ticks = () => Array.from(container.querySelectorAll('.overview-axis time'), tick => tick.getAttribute('datetime'));

  await screen.findByRole('img', { name: 'Daily gross merchandise value, last 30 days' });
  expect(screen.getByText('+20% vs previous 30 days')).toBeVisible();
  expect(ticks()).toEqual(['2026-12-01', '2026-12-03', '2026-12-04', '2026-12-06', '2026-12-07']);
  fireEvent.change(screen.getByRole('combobox', { name: 'Period' }), { target: { value: 'fy' } });
  await screen.findByRole('img', { name: 'Daily gross merchandise value, FY to date' });
  expect(screen.getByText('-25% vs same point last FY')).toHaveAttribute('title', expect.stringContaining('IST'));
  expect(ticks()).toEqual(['2026-04-01', '2026-07-12', '2026-12-15']);
  expect(screen.getByText('Daily amounts')).toBeVisible();
});

it('links the vendor count to its pipeline and keeps urgent alerts on their exact work item', async () => {
  vi.spyOn(api, 'request').mockResolvedValue({
    periodLabel: 'last 30 days',
    queue: { total: 2, overdue: 1, types: [], reviewAlerts: {
      overdueProducts: { count: 1, item: { id: 'revision-1', title: 'Lake kayaking' } },
      payoutApprovals: { count: 1, payoutId: 'payout-1' },
    } },
    health: { verifiedVendors: 3, vendorOnboarding: 6 },
  });
  const navigate = vi.fn();
  render(<AdminDashboard role="Admin" canNavigate={() => true} canOpenVendorDirectory
    onNavigate={navigate} onOpenVendor={vi.fn()} onQueueLoaded={vi.fn()} />);
  expect(await screen.findByText('Active vendors')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '6 in onboarding' }));
  expect(navigate).toHaveBeenLastCalledWith('vendors', { tab: 'onboarding' });

  const alerts = screen.getByRole('region', { name: 'Alerts' });
  const overdue = within(alerts).getByText('Lake kayaking review is past SLA').parentElement!;
  expect(overdue).toHaveAttribute('data-severity', 'error');
  fireEvent.click(within(overdue).getByRole('button', { name: 'Open' }));
  expect(navigate).toHaveBeenLastCalledWith('approvals', {
    queueType: 'PRODUCT', queueView: 'overdue', workItemId: 'revision-1',
  });
  expect(within(alerts).getByText('1 payout is waiting for your approval').parentElement).toHaveAttribute('data-severity', 'warning');
});

it('uses the sales channel name without exposing a configured partner code', async () => {
  vi.spyOn(api, 'request').mockResolvedValue({
    periodLabel: 'last 30 days', queue: { total: 0, overdue: 0, types: [] }, health: {},
    market: [{ currency: 'INR', gmv: 3000, bookings: 3, cancelled: 0, changePercent: null,
      dailyGmv: [], vendors: [], channels: [
        { channel: 'VOYA_WEB', name: 'Configured storefront', count: 2, value: 2000 },
        { channel: 'COASTAL_B2B', name: 'Coastal Tours API', count: 1, value: 1000 },
      ],
    }],
  });
  render(<AdminDashboard role="Admin" canNavigate={() => true}
    onNavigate={vi.fn()} onOpenVendor={vi.fn()} onQueueLoaded={vi.fn()} />);

  expect(await screen.findByRole('progressbar', { name: 'Coastal Tours API share of GMV' })).toHaveValue(1000);
  expect(screen.getByRole('progressbar', { name: 'Website & app share of GMV' })).toHaveValue(2000);
  expect(screen.queryByText(/COASTAL B2B/)).not.toBeInTheDocument();
});

it('opens the directory applications counted in Supply health when the role can read them', async () => {
  vi.spyOn(api, 'request').mockResolvedValue({
    periodLabel: 'last 30 days', queue: { total: 0, overdue: 0, types: [] },
    health: { activeAgents: 2, pendingApplications: 1, openApplications: 4 },
  });
  const onNavigate = vi.fn();
  const props = { role: 'Admin', onNavigate, onOpenVendor: vi.fn(), onQueueLoaded: vi.fn() };
  const { rerender } = render(<AdminDashboard {...props} canNavigate={() => true} />);
  fireEvent.click(await screen.findByRole('button', { name: '4 open applications' }));
  expect(onNavigate).toHaveBeenCalledWith('agents', { tab: 'applications' });
  rerender(<AdminDashboard {...props} canNavigate={page => page !== 'agents'} />);
  expect(screen.getByText(/4 open applications/)).toBeVisible();
  expect(screen.queryByRole('button', { name: '4 open applications' })).not.toBeInTheDocument();
});
