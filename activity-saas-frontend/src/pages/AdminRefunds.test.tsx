import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminRefunds from './AdminRefunds';
import { staffAlertsChanged } from '../layouts/adminAlerts';

afterEach(() => {
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});
describe('Admin refund queues', () => {
  it('opens the automatic failure list and refreshes alerts after retrying the filtered refund', async () => {
    window.history.replaceState({}, '', '/admin/refunds?section=automatic-refunds&tab=failed');
    const refund = { id: 'refund-1', status: 'FAILED', autoReason: 'CONFIRMATION_EXPIRED', reviewState: 'AUTOMATIC',
      amount: '500', currency: 'INR', failureReason: 'Gateway declined',
      booking: { bookingCode: 'VY-001', customerName: 'Fixture guest', mockPayment: true }, cancellation: { id: 'cancel-1' } };
    let retried = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/refunds/refund-1/retry') { retried = true; return {} as never; }
      return (path === '/admin/refunds?scope=automatic-failures' && !retried ? [refund] : []) as never;
    });
    const refresh = vi.fn();
    window.addEventListener(staffAlertsChanged, refresh, { once: true });
    render(<AdminRefunds />);
    expect(await screen.findByRole('heading', { name: 'Failed automatic refunds' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Show all failed refunds' })).toHaveAttribute('href', '/admin/refunds?tab=failed');
    expect(screen.getByText('Gateway declined')).toBeVisible();
    expect(screen.getByText('Test payment')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Automatic refund retry queued.')).toBeVisible();
    expect(screen.getByText('No failed automatic refunds need attention.')).toBeVisible();
    expect(refresh).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith('/admin/refunds/refund-1/retry', { method: 'POST' });
    expect(request.mock.calls.some(([path]) => path.startsWith('/admin/cancellations'))).toBe(false);
  });

  it('opens the exact approval from Support with a return link and no Operations approval action', async () => {
    window.history.replaceState({}, '', '/admin/refunds?bookingId=booking-1&refundId=refund-2&tab=pending&openReview=1&supportTicketId=case-1');
    const shared = { amount: '4800', currency: 'INR', status: 'PENDING', reviewState: 'AWAITING_REVIEW',
      booking: { bookingCode: 'VY-001', customerName: 'Sample guest' },
      cancellation: { id: 'cancel-1', financialState: 'REFUND_PENDING', reason: 'Vendor no-show' } };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.endsWith('/refund-2/review')) return { bookingCode: 'VY-001', refundCode: 'RF-002', canDecide: false,
        amount: '4800', currency: 'INR', bookingAmount: '4800', cancellationCharge: '0', reasonCategory: 'OTHER',
        reviewState: 'AWAITING_REVIEW', reason: 'Vendor no-show', vendor: 'Sea Breeze Water Sports',
        bookingId: 'booking-1', evidence: { disputes: [], bookingNotes: [], vendorContacts: [] } } as never;
      return (path.startsWith('/admin/refunds?') ? [{ ...shared, id: 'refund-1' }, { ...shared, id: 'refund-2' }] : []) as never;
    });
    render(<AdminRefunds canOpenSupport canOpenBookings canResolve={false} canManageRefunds={false} />);
    const dialog = within(await screen.findByRole('dialog', { name: 'Review refund' }));
    expect(await dialog.findByText(/RF-002/)).toBeVisible();
    expect(dialog.getByRole('link', { name: 'Back to support case' }))
      .toHaveAttribute('href', '/admin/support?bookingId=booking-1&ticketId=case-1');
    expect(dialog.getByRole('link', { name: 'Open booking' }))
      .toHaveAttribute('href', '/admin/bookings?bookingId=booking-1&supportTicketId=case-1');
    expect(dialog.queryByRole('button', { name: 'Approve refund' })).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/refunds/refund-2/review');
  });

  it('retains the historical payment and vendor recovery evidence on a linked failure', async () => {
    window.history.replaceState({}, '', '/admin/refunds?bookingId=booking-1&refundId=refund-1&tab=failed');
    vi.spyOn(api, 'request').mockImplementation(async path => (path.startsWith('/admin/refunds?') ? [{
      id: 'refund-1', publicCode: 'RF-001', amount: '4800', currency: 'INR', status: 'FAILED',
      autoReason: 'WEATHER_REFUND_CHOSEN', reviewState: 'AUTOMATIC', historicalSimulation: true,
      booking: { bookingCode: 'VY-001', customerName: 'Guest', mockPayment: true },
      cancellation: { vendorSettlementResolution: { reference: 'WEATHER_RECOVERY:fixture', vendorAdjustmentAmount: '-4080' } },
    }] : []) as never);
    render(<AdminRefunds />);
    const row = within(await screen.findByRole('row', { name: /RF-001/ }));
    expect(row.getByText('Historical simulation')).toBeVisible();
    expect(row.getByText(/Due.*4,080/)).toBeVisible();
    expect(row.getByRole('button', { name: 'Retry' })).toBeEnabled();
    expect(row.queryByRole('button', { name: 'Record refund completion' })).not.toBeInTheDocument();
  });

  it('shows booking case evidence beside the Finance approval action', async () => {
    window.history.replaceState({}, '', '/admin/refunds?bookingId=booking-1&refundId=refund-1&tab=pending&openReview=1');
    const createdAt = '2026-12-05T10:00:00Z';
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path.endsWith('/refund-1/review')) return {
        bookingId: 'booking-1', bookingCode: 'VY-001', refundCode: 'RF-001', canDecide: true,
        amount: '4800', currency: 'INR', bookingAmount: '4800', cancellationCharge: '0', reasonCategory: 'OTHER',
        reviewState: 'AWAITING_REVIEW', reason: 'Vendor no-show', vendor: 'Sea Breeze Water Sports',
        evidence: {
          disputes: [{ code: 'T-001', subject: 'Missed pickup', status: 'INVESTIGATING', createdAt,
            report: { body: 'The operator did not arrive.', createdAt },
            staffNotes: [{ id: 'case-note', authorName: 'Kunal Shah', body: 'Responded to the guest.', createdAt }] }],
          bookingNotes: [{ id: 'booking-note', body: 'Vendor call · No answer', createdAt }],
        },
      } as never;
      return (path.startsWith('/admin/refunds?') ? [{
        id: 'refund-1', amount: '4800', currency: 'INR', status: 'PENDING', reviewState: 'AWAITING_REVIEW',
        booking: { bookingCode: 'VY-001', customerName: 'Sample guest' }, cancellation: { id: 'cancel-1' },
      }] : []) as never;
    });
    render(<AdminRefunds canManageRefunds />);
    const drawer = within(await screen.findByRole('dialog', { name: 'Review refund' }));
    const evidence = within(await drawer.findByRole('region', { name: 'Booking evidence' }));
    expect(evidence.getByText('The operator did not arrive.')).toBeVisible();
    expect(evidence.getByText('Responded to the guest.')).toBeVisible();
    expect(evidence.getByText('Vendor call · No answer')).toBeVisible();
    expect(evidence.getByRole('link', { name: 'Open booking' })).toHaveAttribute('href', '/admin/bookings?bookingId=booking-1');
    expect(drawer.getByRole('button', { name: 'Approve refund' })).toBeEnabled();
  });

  it('shows exactly the linked refund and opens its current status', async () => {
    window.history.replaceState({}, '', '/admin/refunds?bookingId=booking-1&refundId=refund-2&tab=pending');
    const shared = { amount: '4800', currency: 'INR', status: 'FAILED',
      booking: { bookingCode: 'VY-001', customerName: 'Sample guest' },
      cancellation: { id: 'cancel-1', financialState: 'REFUND_PENDING', reason: 'Operator cancellation' } };
    vi.spyOn(api, 'request').mockImplementation(async path => (path.startsWith('/admin/refunds') ? [
      { ...shared, id: 'refund-1', publicCode: 'RF-001', failureReason: 'First refund' },
      { ...shared, id: 'refund-2', publicCode: 'RF-002', failureReason: 'Requested refund failed' },
    ] : []) as never);
    render(<AdminRefunds canManageRefunds={false} />);
    expect(await screen.findByText('Requested refund failed')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Failed refunds' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('RF-002')).toBeVisible();
    expect(screen.queryByText('RF-001')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('opens only the selected booking and keeps the existing review visible to read-only staff', async () => {
    const bookingId = '12345678-1234-4234-8234-123456789abc';
    window.history.replaceState({}, '', '/admin/refunds?tab=pending&bookingId=' + bookingId);
    const refund = { id: 'refund-1', amount: '960', currency: 'INR', status: 'PENDING',
      booking: { bookingCode: 'VY-INTERNAL', publicCode: 'VY-TEST', customerName: 'Demo guest' },
      cancellation: { id: 'cancel-1', financialState: 'REFUND_PENDING', reason: 'Requested refund' } };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => (path.startsWith('/admin/refunds') ? [refund] : []) as never);
    render(<AdminRefunds canResolve={false} canManageRefunds={false} />);
    expect(await screen.findByText('Booking VY-TEST')).toBeVisible();
    expect(within(screen.getByRole('table')).getByText('VY-TEST')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Record refund completion' })).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/refunds?bookingId=' + bookingId);
    expect(request).toHaveBeenCalledWith('/admin/cancellations?financialState=CANCELLED_PENDING_FINANCIAL&bookingId=' + bookingId);
  });

  it('rejects a mismatched resolution total and accepts exact fractional currency amounts', async () => {
    let resolved = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.endsWith('/resolve-financial')) { resolved = true; return {} as never; }
      if (path.startsWith('/admin/cancellations')) return (resolved ? [] : [{ cancellationId: 'cancel-1', bookingCode: 'VY-1', publicCode: 'AG-26110005', initiator: 'VENDOR', reason: 'Supplier cancelled', reasonCategory: 'WEATHER', bookingAmount: '0.30', currency: 'INR', cancellationCharge: '0', refundEntitlement: '0', financialState: 'CANCELLED_PENDING_FINANCIAL' }]) as never;
      return [] as never;
    });
    render(<AdminRefunds />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve financial' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('AG-26110005')).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Cancellation charge'), { target: { value: '0.09' } });
    fireEvent.change(dialog.getByLabelText('Refund entitlement'), { target: { value: '0.20' } });
    fireEvent.change(dialog.getByLabelText('Resolution reason'), { target: { value: 'Reviewed supplier cancellation' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save financial resolution' }));
    expect(await dialog.findByText('Cancellation charge plus refund entitlement must equal the booking amount.')).toBeInTheDocument();
    expect(request.mock.calls.some(([path]) => path.endsWith('/resolve-financial'))).toBe(false);
    fireEvent.change(dialog.getByLabelText('Cancellation charge'), { target: { value: '0.10' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save financial resolution' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/admin/cancellations/cancel-1/resolve-financial', expect.objectContaining({ body: JSON.stringify({ cancellationCharge: '0.10', refundEntitlement: '0.20', reason: 'Reviewed supplier cancellation' }) })));
    await screen.findByText('Financial resolution recorded. Refunds and vendor settlement are reviewed separately.');
  });

  it('records failure, retries and records completion with a required reference', async () => {
    let status = 'PENDING';
    let reference = '';
    let funder: string | undefined;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string, options?: RequestInit) => {
      if (path.endsWith('/fail')) status = 'FAILED';
      if (path.endsWith('/retry')) status = 'PENDING';
      if (path.endsWith('/confirm')) {
        const evidence = JSON.parse(options?.body as string);
        status = 'CONFIRMED'; reference = evidence.externalReference; funder = evidence.funder;
      }
      if (path.startsWith('/admin/cancellations')) return [] as never;
      if (path === '/admin/refunds') return [{ id: 'refund-1', amount: '2520', currency: 'INR', status, externalReference: reference, funder, failureReason: status === 'FAILED' ? 'Simulated failure' : null, booking: { bookingCode: 'VY-INTERNAL', publicCode: 'AG-26110002', customerName: 'Arjun Menon' }, cancellation: { id: 'cancel-1', financialState: 'REFUND_PENDING', reason: 'Guest request' } }] as never;
      return {} as never;
    });
    render(<AdminRefunds />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pending refunds' }));
    expect(screen.getByText('AG-26110002')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark failed' }));
    expect(screen.getByRole('button', { name: 'Record failure' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Failure reason'), { target: { value: 'Simulated failure' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record failure' }));
    await screen.findByRole('status');
    fireEvent.click(screen.getByRole('button', { name: 'Failed refunds' }));
    expect(screen.getByText('Simulated failure')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('Refund returned to Pending refunds.');
    fireEvent.click(screen.getByRole('button', { name: 'Pending refunds' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Record refund completion' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Record completion' })).toBeDisabled();
    expect(dialog.getByText(/does not transfer funds/)).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('External reference'), { target: { value: 'LOCAL-DEMO-REF' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Record completion' }));
    await screen.findByText('Refund completion recorded.');
    fireEvent.click(screen.getByRole('button', { name: /^Refunded$/ }));
    await waitFor(() => expect(screen.getByText('LOCAL-DEMO-REF')).toBeInTheDocument());
    expect(screen.getByText('CONFIRMED')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Unrecorded')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Record funder' }));
    const funderDialog = within(screen.getByRole('dialog', { name: 'Record refund funder' }));
    expect(funderDialog.getByLabelText('External reference')).toHaveAttribute('readonly');
    expect(funderDialog.getByRole('button', { name: 'Save funder' })).toBeDisabled();
    fireEvent.change(funderDialog.getByLabelText('Refund paid by'), { target: { value: 'TRAVEL_AGENT' } });
    fireEvent.click(funderDialog.getByRole('button', { name: 'Save funder' }));
    await screen.findByText('Refund funder recorded.');
    expect(await screen.findByText('Travel agent')).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/refunds/refund-1/confirm', {
      method: 'POST', body: JSON.stringify({ externalReference: 'LOCAL-DEMO-REF', note: '', funder: 'TRAVEL_AGENT' }),
    });
  });
});
