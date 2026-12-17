import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import Bookings from './Bookings';
import RedeemVoucher, { serviceFuture, serviceToday } from '../components/RedeemVoucher';
import { GuestActions } from './DayGuestList';

afterEach(() => {
  api.setActiveOutletId(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openBooking(percentage?: number, status = 'CONFIRMED', overrides = {}) {
  const row = {
    id: 'b', publicCode: 'AG-1', bookingCode: 'VY-1', recordType: 'CANONICAL', status,
    confirmationDueAt: new Date(Date.now() + 3600000).toISOString(),
    serviceDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date()),
    currency: 'INR', travellers: [], timeline: [], ...overrides,
  };
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.includes('/page?')) return { items: [row], pagination: { total: 1, page: 1, totalPages: 1 } } as never;
    if (path.endsWith('/preview')) return { eligible: true, noShowRefundPct: percentage, bookingVersion: 3 } as never;
    if (path.endsWith('/voucher-lookup/AG-1')) return {
      ...row, bookingId: 'b', productName: 'Garden tour', guestName: 'Asha', ticketMix: '2 adults',
      localStartTime: '12:30', requiresVoucherCode: true,
    } as never;
    return row as never;
  });
  render(<Bookings />);
  return request;
}

it.each([
  ['PENDING_VENDOR_CONFIRMATION', 'Decline'],
  ['CONFIRMED', 'Cancel service'],
  ['CONFIRMED', 'Mark no-show'],
  ['REDEEMED', 'Complete service'],
])('restores focus and discards the %s decision on Escape from %s', async (status, action) => {
  const request = openBooking(0, status, action === 'Cancel service' ? { serviceDate: '2099-01-02' } : {});
  const trigger = await screen.findByRole('button', { name: 'View AG-1' });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('button', { name: action }));
  const input = action === 'Decline'
    ? await screen.findByRole('combobox', { name: 'Reason for declining' })
    : await screen.findByRole('textbox', { name: /reason|completion note/i });
  expect(input).toHaveFocus();
  if (action === 'Cancel service') expect(screen.getByText(/cancellations can affect your ranking/)).toBeVisible();
  else expect(screen.queryByText(/cancellations can affect your ranking/)).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: action === 'Decline' ? 'Fully booked' : 'Discard this reason' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(request.mock.calls.some(([path, options]) => options?.method === 'POST' && !path.endsWith('/preview'))).toBe(false);
});

it('labels the simulated WhatsApp delivery before confirmation and shows a demo receipt', async () => {
  api.setActiveOutletId('outlet');
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce([{ id: 'staff', fullName: 'Asha', simulated: true }])
    .mockResolvedValueOnce({ simulated: true, sent: false, receiptId: 'abcd1234-test', bytes: 2048 });
  render(<GuestActions query="serviceDate=2026-12-15" />);
  fireEvent.click(screen.getByText('Send to staff on WhatsApp'));
  expect(await screen.findByText(/No message will be sent/)).toBeVisible();
  const send = screen.getByText('Simulate WhatsApp delivery');
  expect(send).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Authorized staff'), { target: { value: 'staff' } });
  fireEvent.click(send);
  expect(request).toHaveBeenLastCalledWith('/vendor/manifest/whatsapp?serviceDate=2026-12-15', {
    method: 'POST', body: JSON.stringify({ staffId: 'staff', simulated: true }),
  });
  expect(await screen.findByRole('status')).toHaveTextContent('Asha · 2026-12-15 · PDF 2 KB · Receipt abcd1234. No message was sent.');
});

it('keeps the parent drawer open when the nested lookup closes or receives Escape', () => {
  const close = vi.fn();
  const cancel = vi.fn();
  render(<dialog open onClose={close} onCancel={cancel}><RedeemVoucher /></dialog>);
  fireEvent.click(screen.getByRole('button', { name: 'Redeem voucher' }));
  const lookup = screen.getByRole('dialog', { name: 'Redeem voucher' });
  fireEvent(lookup, new Event('cancel', { cancelable: true }));
  fireEvent(lookup, new Event('close'));
  expect(cancel).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Redeem voucher' })).toHaveFocus();
});

it('checks local midnight and open ticket validity before showing service-day actions', () => {
  const now = new Date('2026-12-14T18:31:00Z');
  expect(serviceToday({ serviceDate: '2026-12-15' }, now)).toBe(true);
  expect(serviceFuture({ serviceDate: '2026-12-15' }, now)).toBe(false);
  expect(serviceFuture({ serviceDate: '2026-12-15', serviceTimezone: 'Europe/London' }, now)).toBe(true);
  expect(serviceFuture({ openValidFrom: '2026-12-16' }, now)).toBe(true);
  expect(serviceFuture({ openValidFrom: '2026-12-14', openValidTo: '2026-12-20' }, now)).toBe(false);
  expect(serviceToday({ serviceDate: '2026-12-15', serviceTimezone: 'Europe/London' }, now)).toBe(false);
  expect(serviceToday({ openValidFrom: '2026-12-10', openValidTo: '2026-12-15' }, now)).toBe(true);
  expect(serviceToday({ openValidFrom: '2026-12-16', openValidTo: '2026-12-21' }, now)).toBe(false);
});

it('requires the printed code after a reference lookup and submits it against that booking', async () => {
  const request = openBooking();
  fireEvent.click(await screen.findByRole('button', { name: 'View AG-1' }));
  expect(await screen.findByRole('button', { name: 'Check in guests' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Cancel service' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Check in guests' }));
  expect(await screen.findByText('2 adults · 12:30')).toBeInTheDocument();
  const confirm = screen.getByRole('button', { name: 'Confirm check-in' });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Guest’s current voucher code'), { target: { value: ' CODE ' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/manifest/bookings/b/check-in',
    { method: 'POST', body: JSON.stringify({ voucherCode: 'CODE' }) }));
});

it('does not turn an unavailable no-show into an ordinary cancellation', async () => {
  const request = openBooking();
  fireEvent.click(await screen.findByRole('button', { name: 'View AG-1' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Mark no-show' }));
  expect(await screen.findByText(/The booking is unchanged/)).toBeInTheDocument();
  expect(request.mock.calls.some(([path]) => path.endsWith('/cancellation'))).toBe(false);
});

it('confirms an eligible zero refund no-show only with a reason and preview version', async () => {
  const request = openBooking(0);
  fireEvent.click(await screen.findByRole('button', { name: 'View AG-1' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Mark no-show' }));
  const confirm = await screen.findByRole('button', { name: 'Confirm no-show' });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Supplier cancellation reason'), { target: { value: 'Absent at cutoff' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/bookings/b/cancellation',
    expect.objectContaining({ body: JSON.stringify({ reason: 'Absent at cutoff', reasonCategory: 'OTHER', noShow: true, expectedBookingVersion: 3 }) })));
});

it('prepares the selected session PDF and waits for a separate explicit share gesture', async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { share, canShare: () => true });
  api.setActiveOutletId('outlet');
  vi.spyOn(api, 'request').mockResolvedValue([]);
  const blob = vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['%PDF']));
  render(<GuestActions query="serviceDate=2026-12-15&sessionId=morning" />);
  fireEvent.click(screen.getByText('Send to staff on WhatsApp'));
  const button = await screen.findByText('Share PDF');
  expect(blob).toHaveBeenCalledWith('/vendor/manifest/export.pdf?serviceDate=2026-12-15&sessionId=morning');
  expect(share).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(share).toHaveBeenCalledWith(expect.objectContaining({ files: [expect.any(File)] })));
});

it.each([
  ['COMPLETED', 'REDEEMED', 'Completed'],
  ['NO_SHOW', 'CONFIRMED', 'No-show'],
  ['CONFIRMATION_EXPIRED', 'PENDING_VENDOR_CONFIRMATION', 'Expired'],
])('shows the %s outcome and its explanation without admission controls', async (status, bookingStatus, label) => {
  openBooking(undefined, status, { bookingStatus, outcomeNote: 'Service window ended.', serviceDate: '2026-12-10' });
  fireEvent.click(await screen.findByRole('button', { name: 'View AG-1' }));
  expect(await screen.findByText('Service window ended.')).toBeVisible();
  expect(screen.getAllByText(label).length).toBeGreaterThan(1);
  if (bookingStatus === 'REDEEMED') expect(screen.getByRole('button', { name: 'Confirm completion' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Accept booking|Check in guests|Complete service|Cancel service|Mark no-show|Decline/ })).toBeNull();
});

it('shows the recorded no-show with its original financial outcome', async () => {
  openBooking(undefined, 'NO_SHOW', { bookingStatus: 'CANCELLED',
    cancellation: { noShow: true, financialState: 'CANCELLED_NO_REFUND', reason: 'Absent at gate', reasonCategory: 'OTHER', initiator: 'VENDOR' },
    timeline: [{ eventType: 'GUEST_NO_SHOW', createdAt: '2026-12-14T10:00:00Z' }] });
  fireEvent.click(await screen.findByRole('button', { name: 'View AG-1' }));
  await waitFor(() => expect(screen.getByText('Guest no show')).toBeVisible());
  expect(screen.getByText(/Financial status: Cancelled no refund/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Check in guests' })).toBeNull();
});

it.each(['COMPLETED', 'REDEEMED'])('shows previous admission on a %s voucher without offering check-in', async status => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({
    bookingId: 'b', bookingCode: 'VY-1', serviceDate: '2026-12-15', status,
    redeemed: true, redeemedAt: '2026-12-15T05:00:00Z', serviceTimezone: 'Asia/Kolkata',
  });
  render(<RedeemVoucher />);
  fireEvent.click(screen.getByRole('button', { name: 'Redeem voucher' }));
  fireEvent.change(screen.getByLabelText('Voucher code or booking ID'), { target: { value: 'VY-1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Check' }));
  expect(await screen.findByText('Already checked in')).toBeVisible();
  expect(screen.getByText(/15 Dec 2026.*10:30/)).toBeVisible();
  if (status === 'COMPLETED') expect(screen.getByText('Completed')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm check-in' })).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it('shows no-charge QA details and submits the selected decline reason', async () => {
  const request = openBooking(undefined, 'PENDING_VENDOR_CONFIRMATION', { qaNoCharge: true });
  fireEvent.click(await screen.findByRole('button', { name: 'View AG-1' }));
  await screen.findByText('Estimated payout');
  expect(screen.getAllByText('No charge (QA)')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
  expect(await screen.findByText(/No refund or payout is due/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Reason for declining'), { target: { value: 'Fully booked' } });
  fireEvent.click(screen.getByRole('button', { name: 'Decline booking' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/bookings/b/reject',
    { method: 'POST', body: JSON.stringify({ reason: 'Fully booked' }) }));
});

it('applies the native date bounds for a single service day', async () => {
  const request = openBooking();
  await screen.findByRole('table');
  const from = screen.getByLabelText('Service date from');
  const to = screen.getByLabelText('Service date to');
  expect(from).toHaveAttribute('type', 'date');
  fireEvent.change(from, { target: { value: '2026-12-16' } });
  expect(to).toHaveAttribute('min', '2026-12-16');
  fireEvent.change(to, { target: { value: '2026-12-16' } });
  expect(from).toHaveAttribute('max', '2026-12-16');
  await waitFor(() => expect(request.mock.calls.some(([url]) => url.includes('from=2026-12-16&to=2026-12-16'))).toBe(true));
});
