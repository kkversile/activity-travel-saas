import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, type AgentBooking } from '../api';
import { AgentFinancePage, AgentReportsPage } from './AgentPortalPages';

afterEach(() => vi.restoreAllMocks());

const booking: AgentBooking = {
  id: 'reserved', bookingCode: 'VY-RESERVED', publicCode: 'AG-999', status: 'CONFIRMED',
  customerName: 'Booking contact', serviceDate: '2026-03-15', currency: 'INR', amount: 900,
  recordType: 'CANONICAL', paymentStatus: 'CAPTURED', mockPayment: true,
  travellers: [{ fullName: 'Actual Lead', isLead: true, quantity: 1 }, { fullName: 'Second traveller', quantity: 1 }],
  timeline: [],
  snapshot: {
    productSnapshot: { productName: 'Morning walk' }, variantSnapshot: { name: 'Small group' },
    ratePlanSnapshot: {}, sessionSnapshot: {}, travellerSummary: { ADULT: 2 },
    cancellationPolicySnapshot: [], questionsSnapshot: [], agentSnapshot: {
      tenantId: 'agent', tenantName: 'Travel desk', userId: 'agent-user',
    },
  },
};

it('loads reports without a date filter and keeps the results when the submitted range is reversed', async () => {
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.startsWith('/agent/reports')) return {
      totalBookings: 1, byStatus: { CONFIRMED: 1 }, byCurrency: {},
      rows: [{ ...booking, createdAt: '2026-03-14T16:00:00Z' }],
    } as never;
    return [] as never;
  });

  render(<AgentReportsPage />);
  await screen.findByText('VY-RESERVED');
  expect(request.mock.calls[0][0]).toBe('/agent/reports');
  expect(screen.getByRole('button', { name: 'Created from' })).toHaveTextContent('Created from');
  expect(screen.getByRole('button', { name: 'Created to' })).toHaveTextContent('Created to');

  function chooseDay(label: string, day: string) {
    fireEvent.click(screen.getByRole('button', { name: label }));
    const calendar = within(screen.getByRole('dialog', { name: label + ' calendar' }));
    fireEvent.change(calendar.getByLabelText(label + ' year'), { target: { value: '2026' } });
    fireEvent.change(calendar.getByLabelText(label + ' month'), { target: { value: '2' } });
    fireEvent.click(calendar.getByRole('button', { name: day }));
  }

  chooseDay('Created from', '15');
  chooseDay('Created to', '14');
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Choose an end date on or after the start date.');
  const endDate = screen.getByRole('button', { name: 'Created to' });
  expect(endDate).toHaveAccessibleDescription('Choose an end date on or after the start date.');
  expect(endDate).toHaveFocus();
  expect(endDate).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('VY-RESERVED')).toBeVisible();
  expect(request.mock.calls.filter(([path]) => path.startsWith('/agent/reports'))).toHaveLength(1);

  chooseDay('Created to', '15');
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  expect(request).toHaveBeenCalledWith('/agent/reports?from=2026-03-15&to=2026-03-15', expect.any(Object));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  await screen.findByText('VY-RESERVED');

  const search = screen.getByRole('searchbox', { name: 'Search booking, activity or traveller' });
  fireEvent.change(search, { target: { value: 'VY-RESERVED' } });
  const clear = screen.getByRole('button', { name: 'Clear' });
  clear.focus();
  fireEvent.click(clear);

  expect(search).toHaveValue('');
  expect(search).toHaveFocus();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Apply filters' })).toBeEnabled());
  expect(screen.getByText('VY-RESERVED')).toBeVisible();
  expect(search).toHaveFocus();
});

it('replays retained report rows after each successful Apply and leaves them alone on failure', async () => {
  let rejectReport = false;
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (!path.startsWith('/agent/reports')) return [] as never;
    if (rejectReport) throw new Error('Reports temporarily unavailable');
    return {
      totalBookings: 1, byStatus: { CONFIRMED: 1 }, byCurrency: {},
      rows: [{ ...booking, createdAt: '2026-03-14T16:00:00Z' }],
    } as never;
  });

  render(<AgentReportsPage />);
  const row = (await screen.findByText('VY-RESERVED')).closest('tr')!;
  const group = row.parentElement;
  const apply = screen.getByRole('button', { name: 'Apply filters' });
  expect(group).not.toHaveAttribute('data-replay-animation');

  fireEvent.click(apply);
  await waitFor(() => expect(group).toHaveAttribute('data-replay-animation', 'true'));
  expect(screen.getByText('VY-RESERVED').closest('tr')).toBe(row);

  rejectReport = true;
  fireEvent.click(apply);
  expect(await screen.findByText('Reports temporarily unavailable')).toBeVisible();
  expect(group).toHaveAttribute('data-replay-animation', 'true');
  expect(screen.getByText('VY-RESERVED').closest('tr')).toBe(row);

  rejectReport = false;
  fireEvent.click(apply);
  await waitFor(() => expect(group).not.toHaveAttribute('data-replay-animation'));
  expect(screen.getByText('VY-RESERVED').closest('tr')).toBe(row);
});

it('joins report details by exact booking reference even when the visible range cannot be enriched', async () => {
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.startsWith('/agent/reports')) return {
      totalBookings: 1, byStatus: { CONFIRMED: 1 }, byCurrency: {},
      rows: [{ ...booking, travellers: undefined, snapshot: undefined, createdAt: '2026-03-14T16:00:00Z',
        operationalSnapshot: { productSnapshot: booking.snapshot!.productSnapshot } }],
    } as never;
    if (path.includes('q=VY-RESERVED')) return [
      { ...booking, bookingCode: 'VY-RESERVEDOTHER', publicCode: 'AG-777' }, booking,
    ] as never;
    return [] as never;
  });
  const report = render(<AgentReportsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'View details' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'VY-RESERVED' }));
  expect(await dialog.findByText('Actual Lead')).toBeVisible();
  expect(dialog.getByText('Small group')).toBeVisible();
  expect(dialog.getByText('CAPTURED')).toBeVisible();
  expect(request.mock.calls.some(([path]) => path.includes('q=VY-RESERVED'))).toBe(true);
  report.rerender(<AgentReportsPage active={false} />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('searches lead and non-lead travellers across scoped booking pages without matching unrelated records', async () => {
  const other = { ...booking, id: 'other', bookingCode: 'VY-OTHER', travellers: [{ fullName: 'Unrelated name' }] };
  const rows = [booking, other].map(row => ({
    ...row, travellers: undefined, snapshot: undefined, createdAt: '2026-03-14T16:00:00Z',
    operationalSnapshot: { productSnapshot: row.snapshot!.productSnapshot },
  }));
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.startsWith('/agent/reports')) return {
      rows, totalBookings: rows.length, byStatus: { CONFIRMED: rows.length }, byCurrency: {},
    } as never;
    const params = new URL(path, 'http://voya.test').searchParams;
    if (params.get('page') === '1') return Array.from({ length: 100 }, (_, index) => ({
      ...booking, id: 'unrelated-' + index, bookingCode: 'VY-UNRELATED-' + index,
    })) as never;
    if (params.get('page') === '2') return [booking, other] as never;
    return [] as never;
  });

  render(<AgentReportsPage />);
  expect(await screen.findByText('VY-OTHER')).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search booking, activity or traveller' }), { target: { value: 'Second traveller' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'CONFIRMED' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

  const table = within(await screen.findByRole('table', { name: 'Report bookings' }));
  expect(await table.findByText('Actual Lead')).toBeVisible();
  expect(table.getByText('VY-RESERVED')).toBeVisible();
  expect(table.queryByText('VY-OTHER')).not.toBeInTheDocument();
  expect(table.queryByText(/VY-UNRELATED/)).not.toBeInTheDocument();
  const pages = request.mock.calls.map(([path]) => new URL(path, 'http://voya.test')).filter(url => url.searchParams.has('page'));
  expect(pages.map(url => url.searchParams.get('page'))).toEqual(['1', '2']);
  expect(pages.every(url => url.searchParams.get('status') === 'CONFIRMED'
    && url.searchParams.get('from') === '2026-03-15' && url.searchParams.get('to') === '2026-03-15')).toBe(true);
});

it('discloses incomplete traveller search instead of implying no matching guests exist', async () => {
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.startsWith('/agent/reports')) return {
      totalBookings: 1, byCurrency: {}, byStatus: { CONFIRMED: 1 }, rows: [{
        ...booking, travellers: undefined, createdAt: '2026-03-14T16:00:00Z',
        operationalSnapshot: { productSnapshot: booking.snapshot!.productSnapshot },
      }],
    } as never;
    if (path.includes('page=1')) throw new Error('Booking history unavailable');
    return [] as never;
  });
  render(<AgentReportsPage />);
  await screen.findByText('VY-RESERVED');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search booking, activity or traveller' }), { target: { value: 'Actual Lead' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  expect(await screen.findByText('Some booking records were unavailable. Traveller search may omit matches.')).toBeVisible();
});

it('shows recorded booked commission by currency and verifies wallet booking references', async () => {
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/agent/dashboard') return { monthToDate: {
      INR: { commission: 120 }, USD: { commission: 5 },
    } } as never;
    if (path === '/agent/finance') return { profile: null, ledger: [{
      id: 'ledger', entryType: 'REFUND', paymentMethod: 'UPI', amount: '450', balanceAfter: '900',
      reference: 'AG-999', createdAt: '2026-03-16T16:00:00Z',
    }] } as never;
    if (path.includes('q=AG-999')) return [booking] as never;
    return [] as never;
  });
  render(<AgentFinancePage />);
  expect(await screen.findByText('Booked commission · this month')).toBeVisible();
  expect(screen.getByText(/₹120.00.*5.00/)).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Wallet activity' }));
  expect(screen.getByText(/100 recent wallet entries/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'View details' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'AG-999' }));
  expect(await dialog.findByText('Morning walk')).toBeVisible();
});

it('keeps each finance view’s filters and current page when switching tabs', async () => {
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/agent/dashboard') return { monthToDate: {} } as never;
    if (path === '/agent/finance') return { profile: null, ledger: [] } as never;
    if (path === '/agent/payment-history') return [{
      id: 'test-order', title: 'Morning walk', amount: '100', events: Array.from({ length: 11 }, (_, index) => ({
        reference: 'event-' + index, state: 'CAPTURED', method: 'UPI', amount: '100', createdAt: '2026-03-14T16:00:00Z',
      })),
    }] as never;
    return [] as never;
  });
  render(<AgentFinancePage />);
  const paymentSearch = await screen.findByRole('searchbox', { name: 'Search payment or booking' });
  fireEvent.change(paymentSearch, { target: { value: 'Morning' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Page 2' }));
  expect(screen.getByText('event-10')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Wallet activity' }));
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search wallet' }), { target: { value: 'AG-999' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));

  fireEvent.click(screen.getByRole('button', { name: 'Payment history' }));
  expect(screen.getByRole('searchbox', { name: 'Search payment or booking' })).toHaveValue('Morning');
  expect(screen.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByText('event-10')).toBeVisible();
  expect(request.mock.calls.filter(([path]) => path === '/agent/payment-history')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Wallet activity' }));
  const walletSearch = screen.getByRole('searchbox', { name: 'Search wallet' });
  expect(walletSearch).toHaveValue('AG-999');

  const clear = screen.getByRole('button', { name: 'Clear' });
  clear.focus();
  fireEvent.click(clear);

  expect(walletSearch).toHaveValue('');
  expect(walletSearch).toHaveFocus();
  expect(paymentSearch).toHaveValue('Morning');
});
