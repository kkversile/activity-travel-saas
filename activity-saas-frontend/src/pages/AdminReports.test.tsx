import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminReports from './AdminReports';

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
