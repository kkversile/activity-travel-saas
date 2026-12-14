import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminBookingBackup from './AdminBookingBackup';

afterEach(() => vi.restoreAllMocks());

it('shows the replacement terms before submitting the previewed version and staff reason', async () => {
  const candidate = { vendorName: 'Backup vendor', productName: 'Sunrise kayak', startsAt: '2030-06-02T05:00:00Z',
    timezone: 'Asia/Kolkata', currency: 'INR', amount: '100', ratePlanId: 'plan', sessionId: 'slot' };
  const url = '/admin/bookings/booking/backup';
  const updated = { id: 'booking', status: 'PENDING_VENDOR_CONFIRMATION', vendorTenant: { id: 'new-vendor' } };
  const request = vi.spyOn(api, 'request').mockImplementation(async (_path, options) =>
    (options?.method === 'POST' ? updated : { candidate, expectedVersion: 7 }) as never);
  const onReassigned = vi.fn();
  render(<AdminBookingBackup id="booking" onReassigned={onReassigned} />);
  fireEvent.click(screen.getByRole('button', { name: 'Reassign to backup vendor' }));
  expect(await screen.findByText('Backup vendor', { selector: 'b' })).toBeVisible();
  expect(screen.getByText(/₹100/)).toBeVisible();
  const confirm = screen.getByRole('button', { name: 'Confirm reassignment' });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Reason for reassignment'), { target: { value: '  Supplier unavailable  ' } });
  fireEvent.click(confirm);
  await vi.waitFor(() => expect(onReassigned).toHaveBeenCalledWith(updated));
  expect(request).toHaveBeenCalledWith(url, { method: 'POST', body: JSON.stringify({
    ratePlanId: 'plan', sessionId: 'slot', expectedVersion: 7, reason: 'Supplier unavailable',
  }) });
});
