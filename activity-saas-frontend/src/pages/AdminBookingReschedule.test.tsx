import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, type BookingRescheduleRequest } from '../api';
import AdminBookingReschedule from './AdminBookingReschedule';

const request: BookingRescheduleRequest = {
  id: 'request-1', status: 'PENDING', reason: 'Traveller requested a later date', decisionNote: null,
  originalSession: { sessionId: 'old', serviceDate: '2030-06-01T00:00:00Z', localStartTime: '09:00', timezone: 'Asia/Kolkata' },
  requestedSession: { sessionId: 'new', serviceDate: '2030-06-02T00:00:00Z', localStartTime: '11:00', timezone: 'Asia/Kolkata' },
};

afterEach(() => vi.restoreAllMocks());

it('requires the decision note and vendor agreement before approving a vendor-confirmed booking', async () => {
  const approved = { ...request, status: 'APPROVED' as const, decisionNote: 'Vendor approved the new slot' };
  const save = vi.spyOn(api, 'request').mockResolvedValue(approved);
  const onDecision = vi.fn();
  render(<AdminBookingReschedule bookingId="booking" request={request} canDecide vendorConfirmationRequired
    amount={1200} currency="INR" onDecision={onDecision} />);

  expect(screen.getByText('2 Jun 2030 · 11:00 · Asia/Kolkata')).toBeVisible();
  const approve = screen.getByRole('button', { name: 'Approve reschedule' });
  expect(approve).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Decision note'), { target: { value: approved.decisionNote } });
  expect(approve).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Decline request' })).toBeEnabled();
  fireEvent.click(screen.getByLabelText('Vendor accepted the requested time'));
  fireEvent.click(approve);

  await waitFor(() => expect(onDecision).toHaveBeenCalledWith(approved));
  expect(save).toHaveBeenCalledWith('/admin/bookings/booking/reschedule/request-1/decision', {
    method: 'POST', body: JSON.stringify({ decision: 'APPROVED', note: approved.decisionNote, vendorConfirmed: true }),
  });
});

it('shows the requested change without decision actions to a read-only viewer', () => {
  render(<AdminBookingReschedule bookingId="booking" request={request} canDecide={false}
    vendorConfirmationRequired={false} onDecision={vi.fn()} />);
  expect(screen.getByText(request.reason)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Approve reschedule' })).not.toBeInTheDocument();
});
