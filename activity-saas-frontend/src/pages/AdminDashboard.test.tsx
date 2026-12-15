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
