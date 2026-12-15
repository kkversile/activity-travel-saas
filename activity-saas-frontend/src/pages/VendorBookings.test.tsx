import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import Bookings from './Bookings';

afterEach(() => vi.restoreAllMocks());
const row = {
  id: 'book',
  bookingCode: 'QA-10',
  status: 'PENDING_VENDOR_CONFIRMATION',
  recordType: 'CANONICAL',
  travellers: [],
  timeline: [],
  customerName: 'Test guest',
  serviceDate: '2026-12-19',
  confirmationDueAt: '2099-12-19T00:00:00Z',
};
function mockBooking(deadline = row.confirmationDueAt) {
  let accepted = false;
  return vi.spyOn(api, 'request').mockImplementation(async (path) => {
    if (path.endsWith('/confirm')) accepted = true;
    const item = { ...row, confirmationDueAt: deadline, status: accepted ? 'CONFIRMED' : row.status };
    if (!path.includes('/page?')) return item as never;
    return {
      items: [item],
      pagination: { page: 1, total: 1, totalPages: 1, limit: 25 },
      outletActions: accepted ? 2 : 3,
      counts: { ACTION: accepted ? 0 : 1, UPCOMING: 26 },
      products: [{ id: 'p', name: 'Walk' }],
    } as never;
  });
}

it('clears the unavailable warning when a replacement voucher opens on retry', async () => {
  const item = { ...row, status: 'CONFIRMED' };
  let ready = false;
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.endsWith('/voucher'))
      return (ready ? { currentVoucher: { fileId: 'replacement' } } : { reason: 'VOUCHER_NOT_READY' }) as never;
    if (path.includes('/page?'))
      return { items: [item], pagination: { page: 1, total: 1, totalPages: 1, limit: 25 } } as never;
    return item as never;
  });
  vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['example'], { type: 'application/pdf' }));
  render(<Bookings />);
  fireEvent.click(await screen.findByText('Test guest'));
  const voucher = await screen.findByRole('button', { name: 'Voucher' });
  fireEvent.click(voucher);
  expect(await screen.findByText(/Voucher unavailable/)).toBeVisible();
  ready = true;
  fireEvent.click(voucher);
  fireEvent.click(await screen.findByRole('button', { name: 'Close document preview' }));
  expect(screen.queryByText(/Voucher unavailable/)).not.toBeInTheDocument();
});

it('opens a row, confirms it and refreshes the action counter', async () => {
  const spy = mockBooking();
  const onActions = vi.fn();
  render(<Bookings onActions={onActions} />);
  const action = await screen.findByRole('button', { name: 'Needs action 1' });
  expect(screen.getByRole('button', { name: 'Upcoming 26' })).toHaveAttribute('aria-pressed', 'true');
  expect(onActions).toHaveBeenLastCalledWith(3);
  fireEvent.click(action);
  fireEvent.click(await screen.findByText('Test guest'));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.click(dialog.getByRole('button', { name: 'Accept booking' }));
  expect(await screen.findByText('QA-10 confirmed.')).toBeVisible();
  expect(spy).toHaveBeenCalledWith('/vendor/bookings/book/confirm', { method: 'POST' });
  expect(await screen.findByRole('button', { name: 'Needs action 0' })).toBeVisible();
  expect(onActions).toHaveBeenLastCalledWith(2);
});
it('blocks decisions after the deadline while waiting for the scheduled sweep', async () => {
  mockBooking('2020-12-19T00:00:00Z');
  render(<Bookings />);
  fireEvent.click(await screen.findByRole('button', { name: 'View QA-10' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('button', { name: 'Accept booking' })).toBeDisabled();
  expect(dialog.getByRole('button', { name: 'Decline' })).toBeDisabled();
  expect(dialog.getByText('Deadline passed')).toBeVisible();
});
it('exports the same queue and product filters as the paginated table', async () => {
  const spy = mockBooking();
  const blob = vi.spyOn(api, 'blob').mockRejectedValue(new Error('Download stopped'));
  render(<Bookings />);
  await screen.findByRole('option', { name: 'Walk' });
  fireEvent.change(screen.getByLabelText('Product'), { target: { value: 'p' } });
  await waitFor(() => expect(spy).toHaveBeenCalledWith(expect.stringContaining('queue=UPCOMING&productId=p')));
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));
  expect(blob).toHaveBeenCalledWith('/vendor/bookings/export.csv?queue=UPCOMING&productId=p');
  await screen.findByText('Download stopped');
});
