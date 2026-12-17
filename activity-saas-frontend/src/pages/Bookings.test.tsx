import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import Bookings from './Bookings';

afterEach(() => vi.restoreAllMocks());

describe('vendor bookings prototype parity', () => {
  it('does not imply a zero refund when vendor cancellation needs a finance decision', async () => {
    const row = { id: 'supplier-cancel', bookingCode: 'VY-1', recordType: 'CANONICAL', status: 'CONFIRMED', serviceDate: '2099-11-22', currency: 'INR', travellers: [], timeline: [], economics: { vendorPayable: '2400' } };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path.includes('/page?')) return { items: [row], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } as never;
      if (path.endsWith('/supplier-cancel')) return row as never;
      if (path.endsWith('/preview')) return { eligible: true, financialState: 'CANCELLED_PENDING_FINANCIAL' } as never;
      return {} as never;
    });
    render(<Bookings />);
    fireEvent.click(await screen.findByRole('button',{name:'View VY-1'}));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel service' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel service' }));
    expect(dialog.getByRole('status')).toHaveTextContent('No refund amount has been decided yet');
    expect(dialog.queryByText(/Estimated refund/)).not.toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Confirm cancellation' })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText('Supplier cancellation reason'), { target: { value: 'Unsafe weather' } });
    fireEvent.change(dialog.getByLabelText('Reason category'), { target: { value: 'WEATHER' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm cancellation' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/bookings/supplier-cancel/cancellation', expect.objectContaining({ body: JSON.stringify({ reason: 'Unsafe weather', reasonCategory: 'WEATHER' }) })));
  });

  it('does not present the original payable as a current payout after cancellation', async () => {
    const row = { id: 'cancelled-1', bookingCode: 'BK-CANCELLED', status: 'CANCELLED', serviceDate: '2026-11-20', currency: 'INR', travellers: [], timeline: [], economics: { vendorPayable: '2400' }, cancellation: { reason: 'Guest request', cancellationCharge: '0', refundEntitlement: '2520', financialState: 'REFUNDED', refund: { status: 'CONFIRMED' } } };
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path.includes('/page?')) return { items: [row], pagination: { page: 1, totalPages: 1, total: 1, limit: 25 } } as never;
      return row as never;
    });
    render(<Bookings />);
    const table = await screen.findByRole('table');
    expect(within(table).queryByText(/2,400/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'View BK-CANCELLED' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Original vendor amount:')).toBeInTheDocument();
    expect(dialog.getByRole('status')).toHaveTextContent('Refunded');
    expect(dialog.getByText(/Cancellation settlement is handled separately/)).toBeInTheDocument();
  });

  it('shows the prototype booking columns using the canonical booking projection', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path.startsWith('/vendor/bookings/page?')) return { items: [{
        id: 'booking-1', bookingCode: 'BK-1', publicCode: 'TA-BK-1', recordType: 'CANONICAL', status: 'CONFIRMED',
        serviceDate: '2026-11-14T00:00:00.000Z', customerName: 'Sophie Fernandes', customerEmail: 'sophie@example.com', currency: 'INR',
        snapshot: { productSnapshot: { productName: 'Sunset boat tour' }, variantSnapshot: { name: 'Private boat' }, travellerSummary: {} },
        travellers: [{ isLead: true, fullName: 'Sophie Fernandes', quantity: 2 }, { quantity: 1 }],
        timeline: [], agent: { id: 'agent-1', name: 'Coastal Travel' }, economics: { netVendorPayable: '2450.00', currency: 'INR' },
      }], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<Bookings />);
    expect(await screen.findByRole('heading', { name: 'Bookings' })).toBeInTheDocument();
    expect(screen.getByText('Every booking for your products. Accept on-request bookings before they expire.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export' })).toHaveAttribute('title', 'Download the current booking results as CSV');
    const table = await screen.findByRole('table');
    for (const column of ['Booking', 'Activity date', 'Product · option', 'Lead guest', 'Guests', 'You receive', 'Status']) {
      expect(within(table).getByRole('columnheader', { name: column })).toBeInTheDocument();
    }
    const row = within(table).getByRole('row', { name: /TA-BK-1/ });
    expect(within(row).getByText('Sophie Fernandes')).toBeInTheDocument();
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(within(row).getByText('₹2,450')).toBeInTheDocument();
    expect(within(row).getByText('Private boat')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More filters' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Product' })).toHaveValue('');
    expect(screen.getByRole('button', { name: /^Cancelled/ })).toBeInTheDocument();
  });

  it('collects a rejection reason in the page dialog and persists it through the booking API', async () => {
    const booking = {
      id: 'booking-pending', bookingCode: 'BK-PENDING', publicCode: 'TA-BK-PENDING', recordType: 'CANONICAL', status: 'PENDING_VENDOR_CONFIRMATION',
      serviceDate: '2026-11-14T00:00:00.000Z', currency: 'INR', snapshot: { productSnapshot: { productName: 'Sunset boat tour' }, variantSnapshot: { name: 'Private boat' }, travellerSummary: {} },
      travellers: [], timeline: [], economics: { netVendorPayable: '2450.00', currency: 'INR' },
    };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path.startsWith('/vendor/bookings/page?')) return { items: [booking], pagination: { page: 1, limit: 25, total: 1, totalPages: 1 } } as never;
      if (path.endsWith('/booking-pending'))return booking as never;
      if (path === '/vendor/bookings/booking-pending/reject') return {} as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<Bookings />);
    fireEvent.click(await screen.findByRole('button',{name:'View TA-BK-PENDING'}));
    expect(await screen.findByRole('button', { name: 'Accept booking' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Cancel service' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /^Decline$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Decline booking' });
    fireEvent.change(within(dialog).getByLabelText('Reason for declining'), { target: { value: 'Other' } });
    fireEvent.change(within(dialog).getByLabelText('Other reason'), { target: { value: 'Unsafe sea conditions' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Decline booking' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/bookings/booking-pending/reject', expect.objectContaining({ method: 'POST', body: JSON.stringify({ reason: 'Unsafe sea conditions' }) })));
  });

  it('shows full product titles and filters by ID across product changes and reset', async () => {
    const products = [
      { id: 'photo', name: 'Photoshoot at Tata Tea Museum' },
      { id: 'meal', name: 'Traditional Meal of Kerala' },
    ];
    const request = vi.spyOn(api, 'request').mockResolvedValue({
      products, items: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 0 },
    });
    render(<Bookings />);
    await screen.findByRole('option', { name: products[0].name });
    const filter = screen.getByRole('combobox', { name: 'Product' });
    for (const product of products) {
      fireEvent.change(filter, { target: { value: product.id } });
      expect(filter).toHaveDisplayValue(product.name);
      expect(filter).toHaveAttribute('title', product.name);
      await waitFor(() => expect(request).toHaveBeenLastCalledWith(expect.stringContaining('productId=' + product.id)));
    }
    fireEvent.change(filter, { target: { value: '' } });
    expect(filter).toHaveDisplayValue('All products');
    expect(filter).not.toHaveAttribute('title');
    await waitFor(() => expect(request).toHaveBeenLastCalledWith('/vendor/bookings/page?page=1&limit=25&counts=1&filterOptions=1&queue=UPCOMING'));
  });

  it('loads the next server page and applies queue filters on the API request', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path.startsWith('/vendor/bookings/page?')) return { items: [], pagination: { page: Number(new URLSearchParams(path.split('?')[1]).get('page')), limit: 25, total: 30, totalPages: 2 } } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<Bookings />);
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/bookings/page?page=2&limit=25&counts=1&filterOptions=1&queue=UPCOMING'));
    fireEvent.click(screen.getByRole('button', { name: /^Needs action/ }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/bookings/page?page=1&limit=25&counts=1&filterOptions=1&queue=ACTION'));
    expect(screen.getByText('Page 1 of 2 · 30 results')).toBeInTheDocument();
  });
});

it('removes old booking actions immediately when switching queues', async () => {
  const row = { id: 'one', bookingCode: 'AG-1', status: 'CONFIRMED', serviceDate: '2026-12-15', travellers: [] };
  const pagination = { page: 1, totalPages: 1, total: 1, limit: 25 };
  vi.spyOn(api, 'request').mockResolvedValueOnce({ items: [row], pagination, counts: { CANCELLED: 1 } })
    .mockImplementationOnce(() => new Promise<never>(() => {}));
  render(<Bookings />);
  expect(await screen.findByRole('button', { name: 'View AG-1' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Cancelled 1' }));
  expect(screen.queryByRole('button', { name: 'View AG-1' })).toBeNull();
});

describe('archived vendor bookings', () => {
  const row = { id: 'archive', bookingCode: 'DEMO-HOLD-1215', recordType: 'LEGACY', status: 'COMPLETED',
    channel: 'Demo offline archive', serviceDate: '2026-12-13', createdAt: '2026-12-15T07:09:00Z', currency: 'INR',
    travellers: [], timeline: [], archiveSettlement: { amount: '1764', code: 'DEMO-SET-HOLD-1215', status: 'READY_FOR_PAYOUT' } };

  async function showArchive(item: typeof row | Record<string, unknown>) {
    vi.spyOn(api, 'request').mockImplementation(async path => path.includes('/page?')
      ? { items: [item], pagination: { page: 1, totalPages: 1, total: 1, limit: 25 } } as never : item as never);
    render(<Bookings />);
    const table = within(await screen.findByRole('table'));
    expect(table.getByText(String(item.channel))).toBeInTheDocument();
    fireEvent.click(table.getByRole('button', { name: 'View ' + item.bookingCode }));
    return within(await screen.findByRole('dialog'));
  }

  it('labels the statement amount separately from payment or booking time', async () => {
    const drawer = await showArchive(row);
    expect(drawer.getByText('Statement amount')).toBeInTheDocument();
    expect(drawer.getByText('Added to Voya')).toBeInTheDocument();
    expect(drawer.getByText('DEMO-SET-HOLD-1215')).toBeInTheDocument();
    expect(drawer.getByText('Ready for payout')).toBeInTheDocument();
    expect(drawer.getByText(/1,764/)).toBeInTheDocument();
    expect(drawer.queryByText('Booked on')).not.toBeInTheDocument();
    expect(drawer.queryByText('Paid')).not.toBeInTheDocument();
  });

  it.each(['Viator', 'Klook', 'GetYourGuide', 'MakeMyTrip'])('keeps the %s source without an agent', async channel => {
    const drawer = await showArchive({ ...row, channel, status: 'CANCELLED', bookingCode: 'BK-77275',
      archiveSettlement: undefined, outcomeNote: 'Imported as cancelled. The original cancellation reason and refund outcome are unavailable.' });
    expect(drawer.getByText(channel)).toBeInTheDocument();
    expect(screen.queryByText('Direct booking')).not.toBeInTheDocument();
    expect(drawer.getByText(/refund outcome are unavailable/)).toBeInTheDocument();
    expect(drawer.queryByText('No events recorded.')).not.toBeInTheDocument();
    expect(drawer.queryByText(/Refund entitlement/)).not.toBeInTheDocument();
  });
});
