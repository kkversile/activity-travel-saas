import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import AdminBookings, { adminBookingExportRows } from './AdminBookings';

const registerUrl = window.location.href;
afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', registerUrl);
});

const booking = {
  id: 'booking-1', bookingCode: 'VY-INT-1', publicCode: 'AG-26110001',
  recordType: 'CANONICAL', status: 'VENDOR_REJECTED', bookingMode: 'INSTANT',
  channel: 'VOYA_AGENT', serviceDate: '2026-11-04T00:00:00.000Z',
  customerName: 'Asha Rao', amount: 1000, currency: 'INR',
  snapshot: { productSnapshot: { productName: 'Harbour Kayak' } },
  vendorTenant: { name: 'Supplier One' }, timeline: [],
};

describe('Admin bookings search and channels', () => {
  it('recovers a failed voucher from the booking drawer and enables partner delivery after it is ready', async () => {
    let generationStatus = 'FAILED';
    const retryPath = '/admin/fulfilment/booking-1/voucher/retry-failed';
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === retryPath && options?.method === 'POST') {
        generationStatus = 'PENDING';
        return { generationStatus } as never;
      }
      const current = { ...booking, status: 'CONFIRMED', channel: 'MMT', hasPartnerVoucherChannel: true,
        voucherGenerationStatus: generationStatus, voucherCode: generationStatus === 'SUCCEEDED' ? 'VOY-1111' : null,
        attentionReasons: generationStatus === 'FAILED' ? ['Voucher generation failed']
          : generationStatus === 'SUCCEEDED' ? ['Partner voucher not published'] : [] };
      return (path.includes('?') ? { items: current.attentionReasons.length ? [current] : [],
        pagination: { page: 1, limit: 25, total: current.attentionReasons.length, totalPages: 1 } } : current) as never;
    });
    render(<AdminBookings canRetryVoucher />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog', { name: booking.publicCode }));
    expect(drawer.queryByRole('region', { name: 'Partner voucher delivery' })).not.toBeInTheDocument();
    fireEvent.click(drawer.getByRole('button', { name: 'Retry voucher generation' }));
    expect(await drawer.findByText('Voucher generation queued.')).toBeVisible();
    expect(request).toHaveBeenCalledWith(retryPath, { method: 'POST' });

    generationStatus = 'SUCCEEDED';
    await waitFor(() => expect(drawer.getByRole('button', { name: 'Refresh voucher status' })).toBeEnabled());
    fireEvent.click(drawer.getByRole('button', { name: 'Refresh voucher status' }));
    expect(await drawer.findByText('Voucher ready.')).toBeVisible();
    expect(drawer.getByText('VOY-1111')).toBeVisible();
    expect(drawer.getByRole('button', { name: 'Send voucher' })).toBeEnabled();
  });

  it('updates attention after partner publication and keeps the download receipt open', async () => {
    const unpublished = 'Partner voucher not published';
    const waiting = 'Partner voucher awaiting download';
    let reasons = [unpublished];
    const publishedAt = '2026-11-03T01:00:00Z';
    const downloadedAt = '2026-11-03T01:15:00Z';
    vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      const current = { ...booking, channel: 'OTHER_PARTNER', status: 'CONFIRMED',
        hasPartnerVoucherChannel: true, attentionReasons: reasons };
      if (path.includes('?')) return { items: reasons.length ? [current] : [],
        pagination: { page: 1, total: reasons.length, totalPages: 1, limit: 25 } } as never;
      if (!path.endsWith('/partner-voucher')) return current as never;
      if (options?.method === 'POST') {
        reasons = [waiting];
        return { publishedAt, downloadedAt: null } as never;
      }
      const latest = reasons.includes(waiting) ? { publishedAt, downloadedAt } : null;
      if (latest) reasons = [];
      return { partnerName: 'Other partner', reason: null, latest } as never;
    });
    render(<AdminBookings />);
    const row = { name: new RegExp(booking.publicCode) };
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog', { name: booking.publicCode }));
    expect(drawer.getByText(unpublished)).toBeVisible();
    fireEvent.click(drawer.getByRole('button', { name: 'Send voucher' }));
    fireEvent.click(await drawer.findByRole('button', { name: 'Send to partner feed' }));
    expect(await drawer.findByText(waiting)).toBeVisible();
    expect(await screen.findByRole('row', { name: new RegExp(booking.publicCode + '.*' + waiting) })).toBeInTheDocument();
    fireEvent.click(drawer.getByRole('button', { name: 'Refresh voucher delivery' }));
    expect(await drawer.findByText(/Partner downloaded the voucher/)).toBeVisible();
    await waitFor(() => {
      expect(screen.queryByRole('row', row)).not.toBeInTheDocument();
      expect(drawer.queryByText(waiting)).not.toBeInTheDocument();
    });
  });

  it('keeps the partner voucher action off legacy Agent portal bookings', async () => {
    const agent = { ...booking, status: 'CONFIRMED', hasPartnerVoucherChannel: false,
      snapshot: { ...booking.snapshot, channelSnapshot: { code: 'VOYA_AGENT', type: 'PARTNER_API' } } };
    vi.spyOn(api, 'request').mockImplementation(async path => (path.includes('?')
      ? { items: [agent], pagination: { page: 1, total: 1, totalPages: 1, limit: 25 } }
      : agent) as never);
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog', { name: booking.publicCode }));
    expect(drawer.queryByRole('region', { name: 'Partner voucher delivery' })).not.toBeInTheDocument();
  });

  it('opens and clears the server-side deadline filter when following a bell alert', async () => {
    const start = window.location.href;
    const request = vi.spyOn(api, 'request').mockResolvedValue({
      items: [booking], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    } as never);
    render(<AdminBookings />);
    await screen.findByRole('link', { name: booking.publicCode });
    try {
      window.history.pushState(null, '', '/admin/bookings?section=confirmation-due');
      fireEvent(window, new PopStateEvent('popstate'));
      expect(screen.getByText('Vendor confirmation due in the next 2 hours')).toBeVisible();
      await waitFor(() => expect(request.mock.lastCall?.[0]).toContain('view=ALL&confirmationDueSoon=1'));
      fireEvent.click(screen.getByRole('button', { name: 'Clear alert filter' }));
      expect(screen.queryByText('Vendor confirmation due in the next 2 hours')).not.toBeInTheDocument();
      await waitFor(() => expect(request.mock.lastCall?.[0]).not.toContain('confirmationDueSoon'));
    } finally {
      window.history.replaceState(null, '', start);
    }
  });

  it('shows the recorded reason when confirmation expires in the booking timeline', async () => {
    const reason = 'Confirmation deadline reached';
    const expired = { ...booking, status: 'CONFIRMATION_EXPIRED', timeline: [
      { eventType: 'VENDOR_CONFIRMATION_REMINDER_SENT', createdAt: '2026-11-02T12:00:00.000Z' },
      { eventType: 'CONFIRMATION_EXPIRED', createdAt: '2026-11-03T00:00:00.000Z', reason },
    ] };
    vi.spyOn(api, 'request').mockImplementation(async (path: string) =>
      (path.includes('?') ? { items: [expired], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } : expired) as never);
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const timeline = within(await screen.findByRole('region', { name: 'Booking timeline' }));
    expect(timeline.getByText('Vendor confirmation reminder sent')).toBeVisible();
    expect(timeline.getByText('Booking confirmation expired')).toBeVisible();
    expect(timeline.getByText(reason)).toBeVisible();
  });

  it('shows source, recorded vendor acceptance and voucher issuance without inventing a payment', async () => {
    const createdAt = '2026-11-02T12:00:00.000Z';
    const confirmed = { ...booking, status: 'CONFIRMED', sourceChannel: { code: 'VOYA_AGENT' },
      agentTenant: { name: 'Coastal Travel' }, timeline: [
        { eventType: 'BOOKING_CREATED', createdAt },
        { eventType: 'BOOKING_PENDING_VENDOR_CONFIRMATION', createdAt: '2026-11-02T12:01:00.000Z' },
        { eventType: 'VENDOR_CONFIRMED', createdAt: '2026-11-02T12:04:00.000Z' },
        { eventType: 'VOUCHER_GENERATED', createdAt: '2026-11-02T12:05:00.000Z' },
      ] };
    vi.spyOn(api, 'request').mockImplementation(async path => (path.includes('?')
      ? { items: [confirmed], pagination: { page: 1, total: 1, totalPages: 1, limit: 25 } } : confirmed) as never);
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog', { name: booking.publicCode }));
    const timeline = within(drawer.getByRole('region', { name: 'Booking timeline' }));
    const expected = ['Booked via Agent · Coastal Travel', 'Awaiting vendor acceptance', 'Vendor accepted the booking', 'Voucher issued'];
    expect(timeline.getAllByRole('listitem').map(item => item.querySelector('span')?.textContent)).toEqual(expected);
    expect(timeline.getAllByRole('listitem')[0].querySelector('time')).toHaveAttribute('datetime', createdAt);
    expect(drawer.getByText('Booking amount')).toBeVisible();
    expect(drawer.queryByText('Customer paid')).not.toBeInTheDocument();
  });

  it('labels the archived statement amount separately from customer payment and vendor payable', async () => {
    const archive = { ...booking, recordType: 'LEGACY', status: 'COMPLETED',
      archiveSettlement: { code: 'SET-ARCHIVE-1', status: 'READY_FOR_PAYOUT', amount: '1500.00' } };
    vi.spyOn(api, 'request').mockImplementation(async path => (path.includes('?')
      ? { items: [archive], pagination: { page: 1, total: 1, totalPages: 1, limit: 25 } } : archive) as never);
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog', { name: booking.publicCode }));
    const statement = within(drawer.getByRole('region', { name: 'Archived settlement' }));
    expect(statement.getByText('SET-ARCHIVE-1')).toBeVisible();
    expect(statement.getByText('Ready for payout')).toBeVisible();
    expect(statement.getByText('₹1,500.00')).toBeVisible();
    expect(drawer.getByText('Vendor payable').nextElementSibling).toHaveTextContent('—');
    expect(drawer.getByText('No booking history was recorded.')).toBeVisible();
  });

  it('uses the booking vendor’s dial link and records an explicit call outcome as a staff note', async () => {
    const pending = { ...booking, status: 'PENDING_VENDOR_CONFIRMATION', notes: [] };
    const reason = 'Vendor call · Supplier One · No answer';
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.includes('?')) return { items: [pending], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } as never;
      if (path.endsWith('/vendor-contact'))
        return { vendorName: 'Supplier One', contactName: 'Operations', phone: '+919000000001', source: 'Booked operations contact' } as never;
      if (path.endsWith('/notes')) return { id: 'call-note', reason, createdAt: '2030-06-01' } as never;
      return pending as never;
    });
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog'));
    fireEvent.click(drawer.getByRole('button', { name: 'Call vendor' }));
    expect(await drawer.findByRole('link', { name: 'Dial +919000000001' })).toHaveAttribute('href', 'tel:+919000000001');
    expect(request.mock.calls.some(([path]) => path.endsWith('/notes'))).toBe(false);
    fireEvent.change(drawer.getByRole('combobox', { name: 'Call outcome' }), { target: { value: 'No answer' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Save call outcome' }));
    expect(await drawer.findByText(reason)).toBeVisible();
    expect(drawer.getByRole('status')).toHaveTextContent('Call outcome saved to staff notes.');
    const sent = request.mock.calls.find(([url]) => url.endsWith('/notes'))?.[1];
    expect(JSON.parse(String(sent?.body))).toEqual({ note: reason, requestId: expect.any(String) });
  });

  it.each([true, false])('links a booking to the exact open guest dispute when Support access is %s', async canOpenSupport => {
    const detail = { ...booking, hasOpenDispute: true, openDispute: { id: 'case-1', code: 'T-2055' },
      attentionReasons: ['Open booking support ticket'] };
    vi.spyOn(api, 'request').mockImplementation(async path =>
      (path.includes('?') ? { items: [detail], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } : detail) as never);
    render(<AdminBookings canOpenSupport={canOpenSupport} canLogDispute />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog'));
    if (canOpenSupport) {
      expect(drawer.getByRole('link', { name: 'Open guest dispute T-2055' }))
        .toHaveAttribute('href', '/admin/support?bookingId=booking-1&ticketId=case-1');
      expect(drawer.getByRole('link', { name: 'Open support requests' }))
        .toHaveAttribute('href', '/admin/support?bookingId=booking-1');
    } else {
      expect(drawer.queryByRole('link', { name: /Open guest dispute/ })).toBeNull();
      expect(drawer.queryByText('T-2055', { exact: false })).toBeNull();
    }
    expect(drawer.queryByRole('link', { name: 'Log guest dispute' })).toBeNull();
  });

  it('opens the exact rejected refund and retains the originating support case', async () => {
    window.history.replaceState({}, '', '/admin/bookings?bookingId=booking-1&supportTicketId=case-1');
    const detail = { ...booking, status: 'CANCELLED', refundWorkflow: {
      refundTab: 'rejected', refundId: 'recorded-refund', refundReviewState: 'REJECTED', openRefundApproval: true,
    }, cancellation: {
      initiator: 'ADMIN', reasonCategory: 'OTHER', reason: 'Guest request', financialState: 'REFUND_PENDING',
      refund: { id: 'recorded-refund', status: 'PENDING' },
    } };
    vi.spyOn(api, 'request').mockImplementation(async (path: string) =>
      (path.includes('?') ? { items: [detail], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } : detail) as never);
    render(<AdminBookings canOpenSupport />);
    const drawer = within(await screen.findByRole('dialog'));
    expect(await drawer.findByRole('link', { name: 'Open refund review' }))
      .toHaveAttribute('href', '/admin/refunds?bookingId=booking-1&tab=rejected&supportTicketId=case-1&refundId=recorded-refund&openReview=1');
    expect(drawer.getByRole('link', { name: 'Back to support case' }))
      .toHaveAttribute('href', '/admin/support?bookingId=booking-1&ticketId=case-1');
  });

  it.each([
    ['PENDING', null, 'Expiry refund pending', 'Refund awaiting Finance', 'pending'],
    ['PENDING', 'CONFIRMATION_EXPIRED', null, 'Automatic refund queued', 'pending'],
    ['FAILED', 'CONFIRMATION_EXPIRED', 'Expiry refund failed', 'Refund attempt failed', 'failed'],
    ['CONFIRMED', null, null, 'Refund recorded', 'refunded'],
  ])('shows the %s expiry refund outcome and routes to Finance', async (status, autoReason, reason, outcome, tab) => {
    const detail = { ...booking, status: 'CONFIRMATION_EXPIRED', attentionReasons: reason ? [reason] : [], cancellation: {
      initiator: 'ADMIN', reasonCategory: 'VENDOR_OPERATIONAL', reason: 'Confirmation deadline reached',
      refund: { id: 'expiry-refund', status, autoReason, amount: 1000, currency: 'INR' },
    } };
    vi.spyOn(api, 'request').mockImplementation(async (path: string) =>
      (path.includes('?') ? { items: [detail], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } : detail) as never);
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog'));
    const refund = within(drawer.getByRole('region', { name: 'Refund after confirmation expiry' }));
    expect(refund.getByText(new RegExp(outcome))).toBeVisible();
    expect(refund.getByRole('link', { name: autoReason ? 'Open automatic refund' : 'Open refund record' }))
      .toHaveAttribute('href', '/admin/refunds?bookingId=booking-1&tab=' + tab + '&refundId=expiry-refund');
    expect(drawer.getByText('No active voucher')).toBeVisible();
  });

  it('opens with attention reasons and carries the selected tab, vendor and source to the server', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValue({
      items: [{ ...booking, attentionReasons: ['Open booking support ticket'] }],
      counts: { ATTENTION: 1, TODAY: 0, UPCOMING: 2, PAST: 3, ALL: 5 },
      filterOptions: { vendors: [{ id: 'v', name: 'Supplier One' }], channels: ['MakeMyTrip'] },
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    } as never);
    render(<AdminBookings />);
    expect(await screen.findByText('Open booking support ticket')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Needs attention 1' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Upcoming 2' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Vendor' }), { target: { value: 'v' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Channel' }), { target: { value: 'source:MakeMyTrip' } });
    await waitFor(() => expect(request.mock.calls.some(([path]) => path.includes('view=UPCOMING') && path.includes('vendorTenantId=v') && path.includes('channel=MakeMyTrip'))).toBe(true));
  });

  it('retains the selected register filters in booking links and restores them after a deadline alert', async () => {
    const page = {
      items: [booking],
      filterOptions: { vendors: [{ id: 'v', name: 'Supplier One' }], channels: ['MakeMyTrip'] },
      pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => (path.includes('?') ? page : booking) as never);
    const first = render(<AdminBookings />);
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: 'Upcoming' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Channel' }), { target: { value: 'source:MakeMyTrip' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Vendor' }), { target: { value: 'v' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Booking status' }), { target: { value: 'REJECTED' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Search bookings' }), { target: { value: 'Guest phone search' } });
    const link = await screen.findByRole('link', { name: booking.publicCode });
    const detailUrl = link.getAttribute('href')!;
    const params = new URL(detailUrl, location.origin).searchParams;
    expect(Object.fromEntries(params)).toEqual({
      view: 'upcoming', channel: 'source:MakeMyTrip', vendorId: 'v', status: 'REJECTED', bookingId: booking.id,
    });

    const register = location.href;
    window.history.pushState({}, '', '/admin/bookings?section=confirmation-due');
    fireEvent(window, new PopStateEvent('popstate'));
    await waitFor(() => expect(request.mock.lastCall?.[0]).toContain('view=ALL&confirmationDueSoon=1'));
    window.history.replaceState({}, '', register);
    fireEvent(window, new PopStateEvent('popstate'));
    expect(screen.getByRole('button', { name: 'Upcoming' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('combobox', { name: 'Vendor' })).toHaveValue('v');
    expect(screen.getByRole('combobox', { name: 'Channel' })).toHaveValue('source:MakeMyTrip');
    expect(screen.getByRole('combobox', { name: 'Booking status' })).toHaveValue('REJECTED');
    expect(screen.queryByText('Vendor confirmation due in the next 2 hours')).not.toBeInTheDocument();
    await waitFor(() => expect(request.mock.lastCall?.[0]).toContain('view=UPCOMING&vendorTenantId=v&statusGroup=REJECTED&channel=MakeMyTrip'));

    first.unmount();
    window.history.replaceState({}, '', detailUrl);
    render(<AdminBookings />);
    expect(await screen.findByRole('dialog', { name: booking.publicCode })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Upcoming' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('textbox', { name: 'Search bookings' })).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(location.href).toBe(register);
  });

  it('starts a guest dispute with the exact booking selected', async () => {
    vi.spyOn(api, 'request').mockImplementation(async path => (path.includes('?')
      ? { items: [booking], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } : booking) as never);
    render(<AdminBookings canOpenSupport canLogDispute />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog', { name: booking.publicCode }));
    expect(drawer.getByRole('link', { name: 'Log guest dispute' }))
      .toHaveAttribute('href', '/admin/support?bookingId=booking-1&action=log-dispute');
  });

  it('opens a disputed booking from its row and retains the real booking status in the drawer', async () => {
    const disputed = { ...booking, hasOpenDispute: true, status: 'CONFIRMED', channel: 'VOYA_AGENT',
      agentTenant: { name: 'Yatra Trails' }, attentionReasons: ['Open booking support ticket'] };
    vi.spyOn(api, 'request').mockImplementation(async path => (path.includes('?')
      ? { items: [disputed], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } : disputed) as never);
    render(<AdminBookings canOpenSupport canLogDispute />);
    const link = await screen.findByRole('link', { name: booking.publicCode });
    expect(link).toHaveAttribute('href', expect.stringContaining('bookingId=booking-1'));
    expect(screen.getByText('Agent · Yatra Trails')).toBeVisible();
    expect(screen.getByText('Disputed')).toBeVisible();
    fireEvent.click(screen.getByText('Harbour Kayak'));
    const dialog = within(await screen.findByRole('dialog', { name: booking.publicCode }));
    expect(new URLSearchParams(location.search).get('bookingId')).toBe(booking.id);
    expect(dialog.getByText('Confirmed')).toBeVisible();
    expect(dialog.queryByRole('link', { name: 'Log guest dispute' })).not.toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Open support requests' })).toHaveAttribute('href', '/admin/support?bookingId=booking-1');
  });

  it('requires and records the rejection reason from inside the booking drawer', async () => {
    let row = { ...booking, status: 'PENDING_MANUAL_REVIEW' };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.includes('?')) return { items: [row], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } as never;
      if (path.endsWith('/manual-reject')) row = { ...row, status: 'MANUAL_REJECTED' };
      return row as never;
    });
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Manual reject' }));
    const reject = dialog.getByRole('button', { name: 'Confirm rejection' });
    expect(reject).toBeDisabled();
    fireEvent.change(dialog.getByRole('textbox', { name: 'Rejection reason' }), { target: { value: 'Supplier closed' } });
    fireEvent.click(reject);
    expect(await dialog.findByText('Booking rejected.')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/admin/bookings/booking-1/manual-reject',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ reason: 'Supplier closed' }) }));
  });

  it('opens the money breakdown and saves a staff note on the selected booking', async () => {
    const detail = { ...booking, economicsSnapshot: { currency: 'INR', vendorPayable: '850', agentCommission: '25', voyaRevenue: '125' }, notes: [] };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.includes('?')) return { items: [booking], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } as never;
      if (path.endsWith('/notes')) return { id: 'n1', reason: 'Called supplier', createdAt: '2026-12-10' } as never;
      return detail as never;
    });
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('₹850.00')).toBeInTheDocument();
    expect(dialog.getByText('₹25.00')).toBeInTheDocument();
    expect(dialog.getByText('₹125.00')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Add note' }));
    fireEvent.change(dialog.getByLabelText('Staff note'), { target: { value: 'Called supplier' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save note' }));
    await dialog.findByRole('heading', { name: 'Staff notes' });
    expect(dialog.getByText('Called supplier')).toBeInTheDocument();
    expect(request.mock.calls.some(([path]) => path === '/admin/bookings/booking-1/notes')).toBe(true);
  });

  it('identifies simulated payments in the register, drawer and export', async () => {
    const simulated = {
      ...booking, mockPayment: true, paymentMethod: 'UPI', paymentStatus: 'REFUNDED',
      timeline: [{ eventType: 'MOCK_PAYMENT_CAPTURED', createdAt: '2026-11-02T12:00:00.000Z' }],
    };
    vi.spyOn(api, 'request').mockImplementation(async path => (path.includes('?')
      ? { items: [simulated], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } : simulated) as never);
    expect(adminBookingExportRows([simulated as never])[1]).toContain('Test payment · UPI · Refunded');
    render(<AdminBookings />);
    expect(await screen.findByText('Test payment · UPI · Refunded')).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: simulated.publicCode }));
    const drawer = within(await screen.findByRole('dialog'));
    expect(drawer.getByText('Test payment · UPI · Refunded')).toBeVisible();
    expect(drawer.getByText('Test payment captured')).toBeVisible();
  });

  it('filters cancellations and shows a no-refund outcome without a pending voucher or current margin', async () => {
    const cancelled = { ...booking, status: 'CANCELLED', economicsSnapshot: { voyaRevenue: '120' }, cancellation: { initiator: 'AGENT', reasonCategory: 'CUSTOMER_REQUEST', reason: 'Guest request', cancellationCharge: '1000', refundEntitlement: '0', financialState: 'CANCELLED_NO_REFUND', refund: null } };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => (path.includes('?') ? { items: [cancelled], pagination: { page: 1, total: 1, totalPages: 1, limit: 25 } } : cancelled) as never);
    render(<AdminBookings />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Booking status' }), { target: { value: 'CANCELLED' } });
    await waitFor(() => expect(request.mock.calls.some(([path]) => path.includes('status=CANCELLED'))).toBe(true));
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Cancelled')).toBeInTheDocument();
    expect(within(table).queryByText(/120.00/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: booking.publicCode }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('status')).toHaveTextContent('CANCELLED NO REFUND');
    expect(dialog.getByText('No refund is due under the booked cancellation policy.')).toBeInTheDocument();
    expect(dialog.getByText('Voucher voided')).toBeInTheDocument();
    expect(dialog.queryByText(/Voucher pending/)).not.toBeInTheDocument();
  });

  it('exports the register channel, status and margin alongside the stored booking status', () => {
    const [head, row] = adminBookingExportRows([{
      ...booking,
      economicsSnapshot: { voyaRevenue: '125.00' },
      vendorTenant: { name: 'Supplier One' },
      currency: 'INR',
    } as any]);
    expect(head.slice(0, 10)).toEqual(['Booking', 'Channel', 'Activity', 'Vendor', 'Date', 'Customer paid', 'Our margin', 'Currency', 'Status', 'Test payment']);
    expect(row.slice(0, 4)).toEqual(['AG-26110001', 'Agent portal', 'Harbour Kayak', 'Supplier One']);
    expect(row.slice(5, 11)).toEqual([1000, '125.00', 'INR', 'VENDOR_REJECTED', null, 'Vendor declined']);
  });

  it('includes the API partner public ID and name in booking exports', () => {
    const [, row] = adminBookingExportRows([{
      ...booking,
      channel: 'TRAVEL_OTA_BLUE',
      snapshot: { ...booking.snapshot, channelSnapshot: { code: 'TRAVEL_OTA_BLUE', name: 'Blue Travel OTA', type: 'PARTNER_API', publicCode: 'APP-0003' } },
    } as any]);
    expect(row.slice(0, 2)).toEqual(['AG-26110001', 'Blue Travel OTA · APP-0003']);
  });

  it('exports the vendor storefront, open ticket dates, attention reasons and the pending deadline', () => {
    const confirmationDueAt = '2026-12-16T08:00:00.000Z';
    const [head, disputed, cancelled] = adminBookingExportRows([{
      ...booking, channel: 'VENDOR_WEBSITE', status: 'PENDING_VENDOR_CONFIRMATION', confirmationDueAt,
      hasOpenDispute: true, attentionReasons: ['Vendor confirmation due', 'Open booking support ticket'],
      openValidFrom: '2026-12-16', openValidTo: '2026-12-20',
    }, {
      ...booking, channel: 'VENDOR_WEBSITE', status: 'CANCELLED', confirmationDueAt,
      economicsSnapshot: { voyaRevenue: '125.00' },
    }] as any);
    const evidence = Object.fromEntries(head.map((key, index) => [key, disputed[index]]));
    expect(evidence).toMatchObject({
      Channel: 'Vendor website', 'Displayed status': 'Disputed',
      Attention: 'Vendor confirmation due · Open booking support ticket',
      'Confirmation deadline (UTC)': confirmationDueAt,
      'Open ticket valid from': '2026-12-16', 'Open ticket valid until': '2026-12-20',
    });
    expect(cancelled[head.indexOf('Our margin')]).toBeNull();
    expect(cancelled[head.indexOf('Confirmation deadline (UTC)')]).toBeNull();
  });

  it('sends search and channel filters to the paginated API and displays channel labels', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValue({
      items: [booking], pagination: { page: 1, limit: 25, total: 51, totalPages: 3 },
    } as never);
    render(<AdminBookings />);
    expect(await screen.findByRole('cell', { name: 'Agent portal' })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Booking ID, voucher code, guest, phone'), { target: { value: 'Asha' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Channel' }), { target: { value: 'VOYA_AGENT' } });
    await waitFor(() => expect(request.mock.calls.some(([path]) => String(path).includes('q=Asha') && String(path).includes('bookingSource=VOYA_AGENT') && String(path).includes('limit=25'))).toBe(true));
    expect(screen.getByText('Page 1 of 3 · 51 results')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Channel' }), { target: { value: 'VOYA_WEB' } });
    await waitFor(() => expect(request.mock.calls.some(([path]) => String(path).includes('bookingSource=VOYA_WEB'))).toBe(true));
  });

  it('filters MakeMyTrip and preserves a linked partner source on older bookings in the register and export', async () => {
    const linked = { ...booking, channel: 'PARTNER_API', snapshot: null,
      sourceChannel: { id: 'channel-1', code: 'MMT', type: 'OTA', name: 'MakeMyTrip', publicCode: 'APP-0004' } };
    const request = vi.spyOn(api, 'request').mockResolvedValue({
      items: [linked], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    } as never);
    render(<AdminBookings />);
    const source = await screen.findByRole('combobox', { name: 'Channel' });
    expect(within(source).getByRole('option', { name: 'Vendor website' })).toBeInTheDocument();
    fireEvent.change(source, { target: { value: 'MMT' } });
    await waitFor(() => expect(request.mock.calls.some(([path]) => String(path).includes('bookingSource=MMT'))).toBe(true));
    expect(await screen.findByRole('cell', { name: /MMT\s*APP-0004/ })).toBeInTheDocument();
    expect(adminBookingExportRows([linked as never])[1][1]).toBe('MMT · APP-0004');
  });

  it('filters every partner-specific API channel by channel type and shows its public partner ID', async () => {
    const apiBooking = {
      ...booking,
      channel: 'TRAVEL_OTA_BLUE',
      snapshot: { ...booking.snapshot, channelSnapshot: { id: 'channel-1', code: 'TRAVEL_OTA_BLUE', name: 'Blue Travel OTA', type: 'PARTNER_API', publicCode: 'APP-0003' } },
    };
    const request = vi.spyOn(api, 'request').mockResolvedValue({
      items: [apiBooking], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
    } as never);
    render(<AdminBookings />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Channel' }), { target: { value: 'API' } });
    await waitFor(() => expect(request.mock.calls.some(([path]) => String(path).includes('channelType=PARTNER_API'))).toBe(true));
    expect(screen.getByRole('cell', { name: /Blue Travel OTA/ })).toBeInTheDocument();
    expect(screen.getByText('APP-0003')).toBeInTheDocument();
  });

  it('queries both rejection statuses and requests subsequent pages from the server', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValue({
      items: [booking], pagination: { page: 1, limit: 25, total: 51, totalPages: 3 },
    } as never);
    render(<AdminBookings />);
    await screen.findByText('Harbour Kayak');
    fireEvent.change(screen.getByRole('combobox', { name: 'Booking status' }), { target: { value: 'REJECTED' } });
    await waitFor(() => expect(request.mock.calls.some(([path]) => String(path).includes('statusGroup=REJECTED'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(request.mock.calls.some(([path]) => String(path).includes('page=2'))).toBe(true));
  });

  it('uses the backend manual-confirm route for bookings awaiting Admin review', async () => {
    const pendingBooking = { ...booking, status: 'PENDING_MANUAL_REVIEW' };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.startsWith('/admin/bookings?')) return { items: [pendingBooking], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } as never;
      return pendingBooking as never;
    });
    render(<AdminBookings />);
    const reference = await screen.findByRole('link', { name: booking.publicCode });
    expect(screen.queryByRole('button', { name: 'Manual confirm' })).not.toBeInTheDocument();
    fireEvent.click(reference);
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Manual confirm' }));
    expect(await dialog.findByText('Booking confirmed.')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/admin/bookings/booking-1/manual-confirm', expect.objectContaining({ method: 'POST' }));
    expect(dialog.queryByRole('button', { name: 'Manual confirm' })).not.toBeInTheDocument();
  });

  it('previews and records an administrator cancellation, then refreshes the booking as pending finance review', async () => {
    const cancelled = {
      ...booking,
      status: 'CANCELLED',
      voucherCode: null,
      cancellation: { id: 'cancel-1', initiator: 'ADMIN', reasonCategory: 'OTHER', reason: 'Local flow verification', cancellationCharge: '0', refundEntitlement: '0', financialState: 'CANCELLED_PENDING_FINANCIAL', refund: null },
    };
    let current: any = { ...booking, status: 'CONFIRMED' };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.startsWith('/admin/bookings?')) return { items: [current], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } as never;
      if (path.endsWith('/cancellation/preview')) return { eligible: true, financialState: 'CANCELLED_PENDING_FINANCIAL', bookingVersion: 3, bookingAmount: '1000', currency: 'INR' } as never;
      if (path.endsWith('/cancellation')) {
        current = cancelled;
        const { financialState, refund, ...cancellation } = cancelled.cancellation;
        return { id: cancelled.id, status: cancelled.status, financialState, cancellation, refund } as never;
      }
      return current as never;
    });
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Preview cancellation' }));
    expect(await dialog.findByText('Finance will determine the cancellation charge and refund after confirmation.')).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Local flow verification' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm admin cancellation' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/admin/bookings/booking-1/cancellation', expect.objectContaining({ method: 'POST', body: JSON.stringify({ reasonCategory: 'OTHER', reason: 'Local flow verification', expectedBookingVersion: 3 }) })));
    expect(await dialog.findByText('Booking cancelled. Finance will determine the cancellation charge and refund.')).toBeInTheDocument();
    expect(dialog.getByText(/Financial status: CANCELLED PENDING FINANCIAL/)).toBeInTheDocument();
  });

  it.each(['unavailable', 'stale'])('keeps the cancellation receipt when the next booking read is %s', async failure => {
    const confirmed = { ...booking, status: 'CONFIRMED', voucherCode: 'VOUCHER-1', refundWorkflow: null };
    const { financialState, refund, ...cancellation } = {
      id: 'cancel-1', initiator: 'ADMIN', reasonCategory: 'OTHER', reason: 'Local flow verification',
      cancellationCharge: '0', refundEntitlement: '0', financialState: 'CANCELLED_PENDING_FINANCIAL', refund: null,
    };
    const receipt = { id: booking.id, status: 'CANCELLED', financialState, cancellation, refund };
    let committed = false;
    let readsAfterCommit = 0;
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.startsWith('/admin/bookings?')) return {
        items: [committed ? { ...confirmed, status: receipt.status } : confirmed],
        pagination: { page: 1, limit: 25, total: 1, totalPages: 1 },
      } as never;
      if (path.endsWith('/cancellation/preview')) return { eligible: true, bookingVersion: 3, currency: 'INR' } as never;
      if (path.endsWith('/cancellation')) { committed = true; return receipt as never; }
      if (!committed) return confirmed as never;
      if (++readsAfterCommit === 1) {
        if (failure === 'unavailable') throw new Error('Booking read failed');
        return confirmed as never;
      }
      return { ...confirmed, status: receipt.status, voucherCode: null,
        cancellation: { ...cancellation, financialState, refund }, notes: [{ id: 'new-note', reason: 'Updated staff note', createdAt: '2026-12-15T09:00:00Z' }],
      } as never;
    });
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog', { name: booking.publicCode }));
    fireEvent.click(drawer.getByRole('button', { name: 'Preview cancellation' }));
    fireEvent.change(await drawer.findByLabelText('Reason'), { target: { value: 'Local flow verification' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Confirm admin cancellation' }));

    expect(await drawer.findByText('Booking cancelled. Finance will determine the cancellation charge and refund.')).toBeVisible();
    expect(drawer.getByText('Voucher voided')).toBeVisible();
    expect(drawer.getByRole('link', { name: 'Open cancellation review' })).toHaveAttribute(
      'href', '/admin/refunds?bookingId=booking-1&tab=review&cancellationId=cancel-1',
    );
    expect(drawer.queryByRole('region', { name: 'Administrator cancellation' })).toBeNull();
    const refresh = await drawer.findByRole('button', { name: 'Refresh booking details' });
    fireEvent.click(refresh);
    expect(await drawer.findByText('Updated staff note')).toBeVisible();
    expect(drawer.queryByRole('button', { name: 'Refresh booking details' })).toBeNull();
    expect(request.mock.calls.filter(([path]) => path.endsWith('/cancellation'))).toHaveLength(1);
  });

  it('shows the website refund before confirmation and requires a fresh preview after a booking change', async () => {
    const current = { ...booking, status: 'CONFIRMED', channel: 'VENDOR_WEBSITE' };
    let previews = 0;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.startsWith('/admin/bookings?')) return { items: [current], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } as never;
      if (path.endsWith('/cancellation/preview')) return (++previews === 1
        ? { eligible: true, websitePayment: true, financialState: 'REFUND_PENDING', bookingAmount: '1000', currency: 'INR',
          cancellationCharge: '0', refundEntitlement: '1000', bookingVersion: 4 }
        : { eligible: false, reasonCodes: ['CANCELLATION_ALLOCATION_MISSING'] }) as never;
      if (path.endsWith('/cancellation')) throw new ApiError(409, 'The booking changed. Review the cancellation again.', 'BOOKING_CHANGED');
      return current as never;
    });
    render(<AdminBookings />);
    fireEvent.click(await screen.findByRole('link', { name: booking.publicCode }));
    const drawer = within(await screen.findByRole('dialog'));
    const section = within(drawer.getByRole('region', { name: 'Administrator cancellation' }));
    fireEvent.click(section.getByRole('button', { name: 'Preview cancellation' }));
    expect(await section.findByRole('heading', { name: 'Refund preview' })).toBeVisible();
    expect(section.getByText('Refund entitlement').nextElementSibling).toHaveTextContent('₹1,000.00');
    expect(section.getByText('Cancellation charge').nextElementSibling).toHaveTextContent('₹0.00');
    fireEvent.change(section.getByLabelText('Reason'), { target: { value: 'Activity cancelled' } });
    fireEvent.click(section.getByRole('button', { name: 'Confirm admin cancellation' }));
    expect(await drawer.findByText('The booking changed. Review the cancellation again.')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/admin/bookings/booking-1/cancellation', expect.objectContaining({
      body: JSON.stringify({ reasonCategory: 'OTHER', reason: 'Activity cancelled', expectedBookingVersion: 4 }),
    }));
    expect(section.queryByRole('button', { name: 'Confirm admin cancellation' })).not.toBeInTheDocument();
    fireEvent.click(section.getByRole('button', { name: 'Preview cancellation' }));
    expect(await section.findByText('The confirmed inventory allocation is missing.')).toBeVisible();
  });
});
