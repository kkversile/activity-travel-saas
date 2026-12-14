import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminReports from './AdminReports';

const { writeFile } = vi.hoisted(() => ({ writeFile: vi.fn() }));
vi.mock('xlsx', () => ({
  writeFile,
  utils: { aoa_to_sheet: vi.fn(), book_new: vi.fn(), book_append_sheet: vi.fn() },
}));

afterEach(() => vi.restoreAllMocks());

it('schedules weekly delivery in the selected format and pauses it', async () => {
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path === '/admin/reports') return [{ id: 'agents', name: 'Agent performance', description: 'Agency booking totals' }] as never;
    if (path === '/admin/report-schedules') return { deliveryAvailable: true, items: [] } as never;
    if (options?.method === 'PUT') return { reportId: 'agents', enabled: true, format: 'CSV', nextRunAt: '2026-12-14T03:30:00Z' } as never;
    return { enabled: false } as never;
  });
  render(<AdminReports />);
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'csv' } });
  const schedule = await screen.findByRole('button', { name: 'Schedule Agent performance' });
  await vi.waitFor(() => expect(schedule).toBeEnabled());
  fireEvent.click(schedule);
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/previous Monday through Sunday/)).toBeVisible();
  fireEvent.click(dialog.getByRole('button', { name: 'Schedule weekly email' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Pause Agent performance' }));
  expect(await screen.findByText('Weekly delivery paused for Agent performance.')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/admin/report-schedules/agents', { method: 'PUT', body: '{"format":"CSV"}' });
  expect(request).toHaveBeenCalledWith('/admin/report-schedules/agents/pause', { method: 'PATCH' });
});

it('downloads the current supply gaps even with an incomplete custom date range', async () => {
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/admin/reports') return [{ id: 'supply', name: 'Supply coverage', description: 'Current supply gaps' }] as never;
    if (path === '/admin/report-schedules') return { deliveryAvailable: true, items: [] } as never;
    if (path === '/admin/reports/supply') return {
      asOf: '2026-12-14T03:00:00Z', columns: ['City', 'Category', 'Live products'],
      rows: [['Kochi', 'Adventure', 2], ['Panaji', 'Adventure', 0]], gapCount: 1,
    } as never;
    throw new Error('Unexpected report request ' + path);
  });
  render(<AdminReports />);
  fireEvent.change(screen.getByLabelText('Reporting period'), { target: { value: 'Custom' } });
  fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Download Supply coverage' }));
  expect(await screen.findByText('Supply coverage downloaded with 1 supply gap across 2 city and category pairs.')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/admin/reports/supply');
  expect(writeFile).toHaveBeenCalledWith(undefined, 'voya-supply-2026-12-14.xlsx', { bookType: 'xlsx' });
});
