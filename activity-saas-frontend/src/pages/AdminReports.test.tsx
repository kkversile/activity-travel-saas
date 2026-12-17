import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminReports from './AdminReports';

const { downloadCsv, writeFile } = vi.hoisted(() => ({ downloadCsv: vi.fn(), writeFile: vi.fn() }));
vi.mock('../downloadCsv', () => ({ downloadCsv }));
vi.mock('xlsx', () => ({
  writeFile,
  utils: { aoa_to_sheet: vi.fn(), book_new: vi.fn(), book_append_sheet: vi.fn() },
}));

afterEach(() => vi.restoreAllMocks());

it('passes report values to the shared CSV export with the selected dates', async () => {
  const rows = [['Coastal Trails', '-25.50'], ['Harbour "Walk"', null]];
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/admin/reports') return [{ id: 'payouts', name: 'Payouts', description: 'Vendor settlement records' }] as never;
    if (path === '/admin/report-schedules') return { deliveryAvailable: false, items: [] } as never;
    return { columns: ['Vendor', 'Amount'], rows } as never;
  });
  render(<AdminReports />);
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'csv' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Download Payouts' }));
  expect(await screen.findByText('Payouts downloaded with 2 data rows.')).toBeVisible();
  const path = request.mock.calls.find(([value]) => value.startsWith('/admin/reports/payouts?'))?.[0] ?? '';
  const dates = new URLSearchParams(path.split('?')[1]);
  expect(downloadCsv).toHaveBeenCalledWith(`voya-payouts-${dates.get('from')}_${dates.get('to')}.csv`,
    [['Vendor', 'Amount'], ...rows]);
});

it('shows how many exported bookings have recorded revenue', async () => {
  const columns = ['Bookings', 'Voya revenue', 'Bookings with recorded revenue'];
  const rows = [[4, 100, 2], [1, null, 0]];
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/admin/reports') return [{ id: 'revenue', name: 'GMV & revenue' }] as never;
    if (path === '/admin/report-schedules') return { deliveryAvailable: false, items: [] } as never;
    return { columns, rows, revenueCoverage: { bookings: 5, recorded: 2 } } as never;
  });
  render(<AdminReports />);
  fireEvent.change(screen.getByLabelText('Download format'), { target: { value: 'csv' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Download GMV & revenue' }));
  expect(await screen.findByText('GMV & revenue downloaded. Revenue was recorded for 2 of 5 bookings.')).toBeVisible();
  expect(downloadCsv).toHaveBeenCalledWith(expect.stringMatching(/^voya-revenue-.*\.csv$/), [columns, ...rows]);
});

it('schedules weekly delivery, edits the attachment format, and pauses it', async () => {
  const nextRunAt = '2026-12-14T03:30:00Z';
  let paused = false;
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path === '/admin/reports') return [{ id: 'agents', name: 'Agent performance', description: 'Agency booking totals' }] as never;
    if (path === '/admin/report-schedules') return { deliveryAvailable: true, items: paused ? [{
      reportId: 'agents', enabled: false, format: 'XLSX', nextRunAt, lastRunAt: nextRunAt, lastStatus: 'CANCELLED',
    }] : [] } as never;
    if (options?.method === 'PUT') return {
      reportId: 'agents', enabled: true, format: JSON.parse(String(options.body)).format, nextRunAt,
    } as never;
    paused = true;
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
  expect(request).toHaveBeenCalledWith('/admin/report-schedules/agents', { method: 'PUT', body: '{"format":"CSV"}' });

  const manage = await screen.findByRole('button', { name: 'Manage schedule for Agent performance' });
  fireEvent.click(manage);
  const edit = within(screen.getByRole('dialog'));
  expect(edit.getByLabelText('Attachment format')).toHaveValue('CSV');
  expect(edit.getByText(/Next delivery/)).toBeVisible();
  expect(edit.getByRole('button', { name: 'Save attachment format' })).toBeDisabled();
  fireEvent.change(edit.getByLabelText('Attachment format'), { target: { value: 'XLSX' } });
  fireEvent.click(edit.getByRole('button', { name: 'Save attachment format' }));
  expect(await screen.findByText(/Weekly delivery updated for Agent performance/)).toBeVisible();
  expect(request).toHaveBeenCalledWith('/admin/report-schedules/agents', { method: 'PUT', body: '{"format":"XLSX"}' });
  expect(screen.getByLabelText('Download format')).toHaveValue('csv');

  fireEvent.click(manage);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pause weekly email' }));
  expect(await screen.findByText('Weekly delivery paused for Agent performance.')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/admin/report-schedules/agents/pause', { method: 'PATCH' });
  const reopen = await screen.findByRole('button', { name: 'Manage schedule for Agent performance' });
  await vi.waitFor(() => expect(reopen).toBeEnabled());
  fireEvent.click(reopen);
  expect(within(screen.getByRole('dialog')).getByText(/Stopped before sending/)).toBeVisible();
});

it('refreshes the recorded delivery outcome without changing the schedule or a draft format', async () => {
  const attempt = '2026-12-14T03:30:00.000Z';
  const nextRunAt = '2026-12-21T03:30:00.000Z';
  let reads = 0;
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (options?.method) throw new Error('The delivery check must be read-only.');
    if (path === '/admin/reports') return [{ id: 'payouts', name: 'Payouts' }] as never;
    if (++reads === 2) throw new Error('Status temporarily unavailable.');
    return { deliveryAvailable: true, items: [{
      reportId: 'payouts', enabled: true, format: 'CSV', nextRunAt, lastRunAt: attempt,
      lastStatus: reads === 1 ? 'FAILED' : 'SENT',
    }] } as never;
  });
  render(<AdminReports />);
  const manage = await screen.findByRole('button', { name: 'Manage schedule for Payouts' });
  await vi.waitFor(() => expect(manage).toBeEnabled());
  fireEvent.click(manage);
  const dialog = within(screen.getByRole('dialog'));
  const format = dialog.getByLabelText('Attachment format');
  expect(dialog.getByText(/Delivery failed/)).toBeVisible();
  fireEvent.change(format, { target: { value: 'XLSX' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Refresh delivery status' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('Status temporarily unavailable.');
  fireEvent.click(await dialog.findByRole('button', { name: 'Refresh delivery status' }));
  expect(await dialog.findByText(/Accepted by the mail server/)).toBeVisible();
  expect(dialog.getByText(/14 Dec 2026/)).toHaveAttribute('datetime', attempt);
  expect(format).toHaveValue('XLSX');
  expect(dialog.queryByRole('alert')).not.toBeInTheDocument();
  expect(request.mock.calls.some(([, options]) => options?.method)).toBe(false);
});

it('shows the last attempt email details for a paused schedule when mail is unavailable', async () => {
  const attempt = '2026-12-14T03:30:00.000Z';
  const accepted = '2026-12-14T03:30:01.000Z';
  vi.spyOn(api, 'request').mockImplementation(async path => (path === '/admin/reports' ?
    [{ id: 'payouts', name: 'Payouts' }] : {
      deliveryAvailable: false, recipientEmail: 'current-admin@example.test', items: [{
        reportId: 'payouts', enabled: false, format: 'XLSX', nextRunAt: '2026-12-21T03:30:00.000Z',
        lastRunAt: attempt, lastStatus: 'SENT', lastSmtpAcceptedAt: accepted,
        lastAttachmentName: 'voya-payouts-2026-12-07_2026-12-13.csv',
        lastEmailSubject: 'Voya Payouts · 2026-12-07 to 2026-12-13',
        lastRecipientEmail: 'previous-admin@example.test',
        lastMessageId: '<payout-report@example.invalid>',
      }],
    }) as never);
  render(<AdminReports />);
  const manage = await screen.findByRole('button', { name: 'Manage schedule for Payouts' });
  await vi.waitFor(() => expect(manage).toBeEnabled());
  fireEvent.click(manage);
  const dialog = within(screen.getByRole('dialog', { name: 'Manage schedule for Payouts' }));
  expect(dialog.getByText(/Accepted by the mail server/)).toBeVisible();
  expect(within(dialog.getByLabelText('Scheduled email destination')).getByText('current-admin@example.test')).toBeVisible();
  const receipt = within(dialog.getByLabelText('Last attempt email details'));
  expect(receipt.getByText('previous-admin@example.test')).toBeVisible();
  expect(receipt.getByText('voya-payouts-2026-12-07_2026-12-13.csv')).toBeVisible();
  expect(receipt.getByText('Voya Payouts · 2026-12-07 to 2026-12-13')).toBeVisible();
  expect(receipt.getByText('<payout-report@example.invalid>')).toBeVisible();
  expect(receipt.getByText(/14 Dec 2026/)).toHaveAttribute('datetime', accepted);
  expect(dialog.getByRole('button', { name: 'Resume weekly email' })).toBeDisabled();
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
