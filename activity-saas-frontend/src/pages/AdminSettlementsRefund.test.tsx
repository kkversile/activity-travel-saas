import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminSettlements from './AdminSettlements';
afterEach(() => {
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});
describe('Finance refund evidence', () => {
  it('links to the exact manual failure with the recorded recovery in view', async () => {
    window.history.replaceState({}, '', '/admin/settlements?tab=refunds');
    vi.spyOn(api, 'request').mockImplementation(async path => (path === '/admin/refunds' ? [{
      id: 'refund-1', publicCode: 'RF-001', amount: '4800', currency: 'INR', status: 'FAILED',
      booking: { id: 'booking-1', bookingCode: 'VY-001', customerName: 'Guest' },
      cancellation: { reason: 'Vendor no-show', vendorSettlementResolution: { vendorAdjustmentAmount: '-4080' } },
    }] : []) as never);
    render(<AdminSettlements financeStaff />);
    const row = within(await screen.findByRole('row', { name: /RF-001/ }));
    expect(row.getByText(/4,080/)).toBeVisible();
    expect(row.getByRole('link', { name: 'Open failed refund' })).toHaveAttribute(
      'href', '/admin/refunds?refundId=refund-1&tab=failed&bookingId=booking-1',
    );
    expect(row.queryByRole('button', { name: 'Record completion' })).not.toBeInTheDocument();
  });
  it('opens the linked cancellation for Finance with its vendor amounts and read-only access', async () => {
    window.history.replaceState({}, '', '/admin/settlements?tab=reconciliation&cancellationId=selected');
    const data = { vendor: { name: 'Coastal Adventures' }, currency: 'INR', vendorPayable: '4080',
      refundEntitlement: '4800', vendorSettlementResolved: false };
    const request = vi.spyOn(api, 'request').mockImplementation(async path => path === '/admin/cancellations' ? [
      { ...data, cancellationId: 'different-case', bookingCode: 'VY-OTHER' },
      { ...data, cancellationId: 'selected', bookingCode: 'VY-SELECTED' },
    ] as never : [] as never);
    render(<AdminSettlements financeStaff />);
    const dialog = within(await screen.findByRole('dialog', { name: 'Review vendor settlement' }));
    expect(dialog.getByText('VY-SELECTED')).toBeVisible();
    expect(dialog.getByText(/₹4,080.00/)).toBeVisible();
    expect(dialog.queryByRole('button', { name: 'Resolve Vendor liability' })).not.toBeInTheDocument();
    expect(screen.queryByText('VY-OTHER')).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Review vendor settlement for VY-SELECTED' })).toBeVisible();
    expect(request.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });

  it('shows a server rejection inside the liability dialog, preserves input and allows a corrected retry', async () => {
    let resolved = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string, options?: any) => {
      if (path.endsWith('/vendor-settlement-resolution')) {
        if (JSON.parse(options.body).finalVendorPayable === '4000') throw new Error('FINAL_VENDOR_PAYABLE_EXCEEDS_ORIGINAL');
        resolved = true; return {} as never;
      }
      if (path === '/admin/cancellations') return [{ cancellationId: 'cancel-1', bookingCode: 'VY-1', publicCode: 'AG-26110007', bookingAmount: '3780', vendorPayable: '3600', currency: 'INR', financialState: 'REFUNDED', vendorSettlementResolved: resolved }] as never;
      return [] as never;
    });
    render(<AdminSettlements />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reconciliation' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve Vendor liability' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Resolve vendor liability' }));
    fireEvent.change(dialog.getByLabelText('Final Vendor payable'), { target: { value: '4000' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Service not delivered' } });
    fireEvent.change(dialog.getByLabelText('Reference'), { target: { value: 'DEMO-SETTLEMENT' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Resolve Vendor liability' }));
    const alert = await dialog.findByRole('alert');
    expect(alert).toHaveTextContent('Final Vendor payable cannot exceed the original amount.');
    expect(alert).toHaveTextContent('3,600.00');
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(dialog.getByLabelText('Final Vendor payable')).toHaveAttribute('aria-describedby', alert.id);
    expect(dialog.getByLabelText('Reason')).toHaveValue('Service not delivered');
    expect(dialog.getByLabelText('Reference')).toHaveValue('DEMO-SETTLEMENT');
    fireEvent.change(dialog.getByLabelText('Final Vendor payable'), { target: { value: '0' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Resolve Vendor liability' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(request.mock.calls.filter(([path]) => path.endsWith('/vendor-settlement-resolution'))).toHaveLength(2);
  });

  it('resolves vendor liability even after the customer refund has been recorded', async () => {
    let vendorResolved = false;
    const openReview = vi.fn();
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path.endsWith('/vendor-settlement-resolution')) { vendorResolved = true; return {} as never; }
      if (path === '/admin/cancellations') return [{ cancellationId: 'cancel-1', bookingCode: 'VY-1', publicCode: 'AG-26110005', bookingAmount: '2520', vendorPayable: '2400', currency: 'INR', refundEntitlement: '2520', financialState: 'REFUNDED', vendorSettlementResolved: vendorResolved }] as never;
      if (path === '/admin/finance/configuration') return { paymentCollectionMode: 'UNCONFIGURED', baseCurrency: 'INR' } as never;
      return [] as never;
    });
    render(<AdminSettlements onOpenRefunds={openReview} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reconciliation' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve Vendor liability' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Resolve vendor liability' }));
    expect(dialog.getByText(/2,400.00/)).toBeInTheDocument();
    expect(dialog.getByText('AG-26110005')).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Final Vendor payable'), { target: { value: '0' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Service not delivered' } });
    fireEvent.change(dialog.getByLabelText('Reference'), { target: { value: 'LOCAL-VENDOR-RESOLUTION' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Resolve Vendor liability' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/admin/cancellations/cancel-1/vendor-settlement-resolution', expect.objectContaining({ body: JSON.stringify({ finalVendorPayable: '0', reason: 'Service not delivered', reference: 'LOCAL-VENDOR-RESOLUTION' }) })));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Resolve Vendor liability' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Refunds 0/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Customer cancellation review' }));
    expect(openReview).toHaveBeenCalledTimes(1);
  });

  it('records a partial refund using a required reference and preserves its amount', async () => {
    let confirmed = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/refunds/refund-1/confirm') { confirmed = true; return {} as never; }
      if (path === '/admin/refunds') return [{ id: 'refund-1', amount: '1260', currency: 'INR', status: confirmed ? 'CONFIRMED' : 'PENDING', externalReference: confirmed ? 'LOCAL-PARTIAL' : null, booking: { bookingCode: 'VY-1', publicCode: 'AG-26110004', customerName: 'Rohan Shah' }, cancellation: { reason: 'Guest request' } }] as never;
      if (path === '/admin/finance/configuration') return { paymentCollectionMode: 'UNCONFIGURED', baseCurrency: 'INR' } as never;
      return [] as never;
    });
    render(<AdminSettlements />);
    fireEvent.click(await screen.findByRole('button', { name: /Refunds 1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Record completion' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Record refund completion' }));
    expect(dialog.getByText(/1,260.00/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Record completion' })).toBeDisabled();
    expect(dialog.getByText(/does not transfer funds/)).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('External reference'), { target: { value: 'LOCAL-PARTIAL' } });
    fireEvent.change(dialog.getByLabelText('Refund paid by'), { target: { value: 'VOYA' } });
    fireEvent.change(dialog.getByLabelText('Optional note'), { target: { value: 'Simulated partial refund; no funds transferred.' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Record completion' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(request).toHaveBeenCalledWith('/admin/refunds/refund-1/confirm', { method: 'POST', body: JSON.stringify({ externalReference: 'LOCAL-PARTIAL', note: 'Simulated partial refund; no funds transferred.', funder: 'VOYA' }) });
    expect(screen.getByText('LOCAL-PARTIAL')).toBeInTheDocument();
    expect(screen.getByText('CONFIRMED')).toBeInTheDocument();
  });
});
