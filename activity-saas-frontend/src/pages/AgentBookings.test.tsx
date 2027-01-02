import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type AgentBooking } from '../api';
import AgentBookings, { type AgentBookingsViewState } from './AgentBookings';

const booking: AgentBooking = {
  id: 'booking-1', bookingCode: 'VY-BOOKING', publicCode: 'AG-26110012', recordType: 'CANONICAL', status: 'CONFIRMED',
  bookingMode: 'INSTANT', serviceDate: '2026-11-20', customerName: 'Arjun Menon',
  amount: 2520, currency: 'INR', travellers: [{ fullName: 'Arjun Menon', travellerType: 'ADULT' }],
  snapshot: { productSnapshot: { productName: 'Madurai Heritage Walk' }, variantSnapshot: { name: 'Shared walk' }, ratePlanSnapshot: {}, sessionSnapshot: {}, travellerSummary: {}, cancellationPolicySnapshot: [], questionsSnapshot: [], agentSnapshot: { tenantId: 'agent-1', tenantName: 'Travel Agency', userId: 'user-1' } },
  timeline: [{ eventType: 'BOOKING_CREATED', createdAt: '2026-11-14T12:00:00Z' }],
};
const cancellation = { id: 'cancel-1', initiator: 'AGENT', reasonCategory: 'CUSTOMER_REQUEST', reason: 'Guests cannot travel', cancellationCharge: '0', refundEntitlement: '2520', financialState: 'REFUND_PENDING', refund: { id: 'refund-1', amount: '2520', currency: 'INR', status: 'PENDING' } };
afterEach(() => vi.restoreAllMocks());

describe('Agent cancellation and refund details', () => {
  it.each([true,false])('only submits a weather refund after confirmation (automatic %s)',async automatic=>{
    const offer = {id:'rain',status:'PENDING',reason:'Heavy rain',refundAllowed:true};
    const current = {...booking,weatherReschedule:offer,status:'WEATHER_RESCHEDULING',paymentMethod:'UPI'};
    const submit=vi.fn();
    vi.spyOn(api,'request').mockImplementation(async path=>{
      if (path.endsWith('/weather/rain/refund')) { submit(); return {} as never; }
      if (path.endsWith('/weather/rain')) return {sessions:[],automatic} as never;
      return (path.includes('/bookings?') ? [current] : current) as never;
    });
    render(<AgentBookings canBook />);
    fireEvent.click(await screen.findByRole('button',{name:'Weather options'}));
    const request=await screen.findByRole('button',{name:'Request full refund'});
    await waitFor(()=>expect(request.hasAttribute('disabled')).toBe(false));
    fireEvent.click(request);
    expect(await screen.findByText(automatic ? /process the refund automatically/ : /Finance for review/)).toBeTruthy();
    expect(screen.getByText(/Original payment.*UPI/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Keep rescheduling offer'}));
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Request full refund'}));
    fireEvent.click(screen.getByRole('button',{name:'Confirm full refund'}));
    await waitFor(()=>expect(submit).toHaveBeenCalledTimes(1));
  });

  it('keeps the weather confirmation inside the affected booking when searching for another guest', async () => {
    const offer = { id: 'rain', status: 'PENDING', reason: 'Weather', refundAllowed: true };
    const other = { ...booking, id: 'booking-2', publicCode: 'AG-26110013' };
    let moved = false;
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.endsWith('/weather/rain/reschedule')) { moved = true; return {} as never; }
      if (path.endsWith('/weather/rain'))
        return { sessions: [{ id: 'next', serviceDate: '2026-11-21', timezone: 'Asia/Kolkata' }] } as never;
      if (path.endsWith('/booking-2')) return other as never;
      if (path.endsWith('/voucher')) return {} as never;
      const current = moved
        ? { ...booking, weatherReschedule: { ...offer, status: 'RESCHEDULED' } }
        : { ...booking, status: 'WEATHER_RESCHEDULING', weatherReschedule: offer };
      return (path.includes('/bookings?') ? [current, other] : current) as never;
    });
    render(<AgentBookings canBook />);
    fireEvent.click(await screen.findByRole('button', { name: 'Weather options' }));
    fireEvent.change(await screen.findByLabelText('Replacement date and time'), { target: { value: 'next' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm new date' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(await dialog.findByText(/New date confirmed/)).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    fireEvent.change(screen.getByLabelText('Search booking, activity or traveller'), { target: { value: other.publicCode } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    expect(await screen.findByText(other.publicCode!)).toBeVisible();
    expect(screen.queryByText(/New date confirmed/)).not.toBeInTheDocument();
  });

  it.each([
    ['50 percent refund', '1260', '1260', 'REFUND_PENDING'],
    ['no refund', '2520', '0', 'CANCELLED_NO_REFUND'],
  ])('shows the full outcome before confirming %s', async (_scenario, charge, refund, financialState) => {
    let cancelled = false;
    const refundRecord = refund === '0' ? null : { ...cancellation.refund, amount: refund, autoReason: 'CUSTOMER_PARTIAL' };
    const outcome = { ...cancellation, cancellationCharge: charge, refundEntitlement: refund, financialState, refund: refundRecord };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.endsWith('/cancellation/preview')) return { eligible: true, bookingAmount: '2520', cancellationCharge: charge, refundEntitlement: refund, financialState, currency: 'INR', cancellationFingerprint: 'booked-terms' } as never;
      if (path.endsWith('/cancellation')) { cancelled = true; return { id: booking.id, status: 'CANCELLED', cancellation: outcome, financialState, refund: refundRecord } as never; }
      if (path.endsWith('/voucher')) return { currentVoucher: null } as never;
      const detail = cancelled ? { ...booking, status: 'CANCELLED', cancellation: outcome } : booking;
      return (path.includes('?') ? [detail] : detail) as never;
    });
    render(<AgentBookings canBook />);
    expect(await screen.findByText('AG-26110012')).toBeInTheDocument();
    expect(screen.queryByText('VY-BOOKING')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /^Cancel$/ }));
    const dialog = within(await screen.findByRole('dialog'));
    await dialog.findByText(/Expected refund/);
    expect(dialog.getByText(/Booking amount:/)).toHaveTextContent('2,520.00');
    expect(dialog.getByText(/Cancellation charge:/)).toHaveTextContent(charge === '2520' ? '2,520.00' : '1,260.00');
    expect(dialog.getByText(/Expected refund:/)).toHaveTextContent(refund === '0' ? '0.00' : '1,260.00');
    if (refund === '0') expect(dialog.getByText('No refund will be issued. The full booking amount is the cancellation charge.')).toHaveAttribute('role', 'status');
    fireEvent.change(dialog.getByLabelText('Reason', { exact: true }), { target: { value: 'Guests cannot travel' } });
    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm cancellation' }));
    await dialog.findByText(refund === '0' ? 'Cancellation recorded.' : 'Cancellation recorded. Your refund will be processed automatically.');
    await waitFor(() => expect(dialog.getByText(/^Financial status:/)).toHaveTextContent(financialState.replaceAll('_', ' ')));
    if (refund !== '0') expect(dialog.getByText('Automatic refund in progress')).toBeInTheDocument();
    if (refund === '0') expect(dialog.getByText('No refund is due under the booked cancellation policy.')).toBeInTheDocument();
    expect(request.mock.calls.filter(([path]) => path.endsWith('/cancellation'))).toHaveLength(1);
  });

  it('retains booking detail after a partial cancellation response and refreshes its timeline', async () => {
    let cancelled = false;
    vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.includes('/cancellation/preview')) return { eligible: true, refundEntitlement: '2520', currency: 'INR', cancellationFingerprint: 'terms-1' } as never;
      if (path.endsWith('/cancellation')) { cancelled = true; return { id: booking.id, status: 'CANCELLED', cancellation, financialState: 'REFUND_PENDING', refund: cancellation.refund } as never; }
      const detail = cancelled ? { ...booking, status: 'CANCELLED', cancellation, timeline: [...booking.timeline, { eventType: 'AGENT_CANCELLED', createdAt: '2026-11-14T13:00:00Z' }] } : booking;
      if (path.includes('/voucher')) return { reason: cancelled ? 'CANCELLED' : 'PENDING', currentVoucher: null } as never;
      if (path.includes('?')) return [detail] as never;
      return detail as never;
    });
    render(<AgentBookings canBook />);
    fireEvent.click(await screen.findByRole('button', { name: /^Cancel$/ }));
    await screen.findByText(/Expected refund/);
    expect(screen.getByRole('button', { name: 'Confirm cancellation' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason', { exact: true }), { target: { value: 'Guests cannot travel' } });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation' }));
    await within(screen.getByRole('dialog')).findByText('Cancellation recorded. Refund awaiting Finance review.');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('heading', { name: /Madurai Heritage Walk.*Shared walk/ })).toBeInTheDocument();
    expect(dialog.getByText(/Arjun Menon/)).toBeInTheDocument();
    expect(dialog.getByText('Voucher voided. This booking cannot be used for entry.')).toBeInTheDocument();
    await waitFor(() => expect(dialog.getByText('AGENT_CANCELLED')).toBeInTheDocument());
    expect(dialog.getByRole('status')).toHaveTextContent('REFUND PENDING');
    expect(screen.queryByRole('button', { name: 'Confirm cancellation' })).not.toBeInTheDocument();
  });

  it('fetches the latest refund status when opening an older booking row', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.includes('?')) return [{ ...booking, status: 'CANCELLED', cancellation }] as never;
      if (path.includes('/voucher')) return { currentVoucher: null } as never;
      return { ...booking, status: 'CANCELLED', cancellation: { ...cancellation, financialState: 'REFUNDED', refund: { ...cancellation.refund, status: 'CONFIRMED' } } } as never;
    });
    render(<AgentBookings canBook />);
    fireEvent.click(await screen.findByRole('button', { name: 'Details' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('REFUNDED'));
    expect(screen.getByRole('status')).toHaveTextContent('CONFIRMED');
    expect(screen.queryByRole('button', { name: 'Download voucher' })).not.toBeInTheDocument();
  });
});

describe('Agent booking search and paging', () => {
  it('uses the API status for Expired, then resets and focuses search on Clear', async () => {
    const expired = { ...booking, id: 'expired', publicCode: 'AG-EXPIRED', status: 'CONFIRMATION_EXPIRED' };
    const request = vi.spyOn(api, 'request').mockImplementation(async path =>
      (new URLSearchParams(path.split('?')[1]).get('status') === 'CONFIRMATION_EXPIRED' ? [expired] : [booking]) as never);
    render(<AgentBookings />);
    await screen.findByText('AG-26110012');

    const status = screen.getByRole('combobox', { name: 'Status' });
    const expiredOption = within(status).getByRole('option', { name: 'Expired' });
    expect(expiredOption).toHaveValue('CONFIRMATION_EXPIRED');
    expect(within(status).getByRole('option', { name: 'No show' })).toHaveValue('NO_SHOW');
    expect(within(status).getByRole('option', { name: 'Fulfilled' })).toHaveValue('FULFILLED');
    fireEvent.change(status, { target: { value: 'CONFIRMATION_EXPIRED' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

    expect(await screen.findByText('AG-EXPIRED')).toBeVisible();
    expect(request).toHaveBeenCalledWith(expect.stringContaining('status=CONFIRMATION_EXPIRED'),
      expect.objectContaining({ signal: expect.any(AbortSignal) }));

    const search = screen.getByRole('searchbox', { name: 'Search booking, activity or traveller' });
    fireEvent.change(search, { target: { value: 'AG-EXPIRED' } });
    const clear = screen.getByRole('button', { name: 'Clear' });
    clear.focus();
    fireEvent.click(clear);

    expect(search).toHaveFocus();
    expect(search).toHaveValue('');
    expect(status).toHaveValue('');
    expect(await screen.findByText('AG-26110012')).toBeVisible();
    expect(search).toHaveFocus();
  });

  it('restores a filtered page and moves focus to the new results on page changes', async () => {
    const results = Array.from({ length: 14 }, (_, index) => ({
      ...booking, id: 'booking-' + index, publicCode: 'AG-' + index,
    }));
    const request = vi.spyOn(api, 'request').mockResolvedValue(results);
    const viewState: { current: AgentBookingsViewState | null } = { current: null };
    const firstView = render(<AgentBookings viewState={viewState} />);
    await screen.findByText('AG-0');
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'CONFIRMED' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    await screen.findByText('AG-0');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('AG-10');
    expect(screen.getByRole('heading', { name: 'Booking list' })).toHaveFocus();
    firstView.unmount();

    render(<AgentBookings viewState={viewState} />);
    expect(await screen.findByText('AG-10')).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('CONFIRMED');
    expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page');
    expect(request).toHaveBeenLastCalledWith(expect.stringContaining('status=CONFIRMED'), expect.any(Object));
  });

  it('names the booking modal and restores focus to the opener on Escape', async () => {
    vi.spyOn(api, 'request').mockImplementation(async path =>
      (path.includes('?') ? [booking] : path.endsWith('/voucher') ? { currentVoucher: null } : booking) as never);
    render(<AgentBookings />);
    const opener = await screen.findByRole('button', { name: 'Details' });
    opener.focus();
    fireEvent.click(opener);

    const detail = await screen.findByRole('dialog', { name: 'AG-26110012' });
    expect(detail).toHaveAttribute('open');
    expect(within(detail).getByRole('button', { name: 'Close' })).toHaveFocus();
    fireEvent(detail, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog', { name: 'AG-26110012' })).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('shows the recorded lead, party size, and payment separately from booking status', async () => {
    vi.spyOn(api, 'request').mockResolvedValue([
      { ...booking, paymentStatus: 'CAPTURED', travellers: [
        { fullName: 'Child Guest', travellerType: 'CHILD' },
        { fullName: 'Lead Guest', travellerType: 'ADULT', isLead: true },
      ], snapshot: { ...booking.snapshot!, travellerSummary: { ADULT: 2, CHILD: 1 } } },
      { ...booking, id: 'booking-2', publicCode: 'AG-26110013' },
    ]);
    render(<AgentBookings />);

    const recorded = within(await screen.findByRole('row', { name: /AG-26110012/ }));
    expect(recorded.getByText('Lead Guest')).toBeVisible();
    expect(recorded.getByText('3')).toBeVisible();
    expect(recorded.getByText('CAPTURED')).toBeVisible();
    expect(within(screen.getByRole('row', { name: /AG-26110013/ })).getByText('Not recorded')).toBeVisible();
  });

  it('keeps Next disabled when the matching results fill exactly one page', async () => {
    const results = Array.from({ length: 10 }, (_, index) => ({
      ...booking, id: 'booking-' + index, publicCode: 'AG-' + index,
    }));
    vi.spyOn(api, 'request').mockResolvedValue(results);
    render(<AgentBookings />);

    expect(await screen.findByText('Showing 1–10 of 10 · Page 1 of 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('searches by activity name across the existing API pages', async () => {
    const results = Array.from({ length: 100 }, (_, index) => ({
      ...booking, id: 'booking-' + index, publicCode: 'AG-' + index,
    }));
    const target = {
      ...booking, id: 'target', publicCode: 'AG-TARGET',
      snapshot: { ...booking.snapshot!, productSnapshot: { productName: 'Munnar Tea Terrace Walk' } },
    };
    const request = vi.spyOn(api, 'request').mockImplementation(async path =>
      (new URLSearchParams(path.split('?')[1]).get('page') === '2' ? [target] : results) as never);
    render(<AgentBookings />);
    await screen.findByText('AG-0');
    fireEvent.change(screen.getByLabelText('Search booking, activity or traveller'), { target: { value: 'munnar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

    expect(await screen.findByText('AG-TARGET')).toBeInTheDocument();
    expect(screen.queryByText('AG-0')).not.toBeInTheDocument();
    expect(request.mock.calls.some(([path]) => path.includes('page=2'))).toBe(true);
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });
});
