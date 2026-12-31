import { fireEvent, render, screen, within } from '@testing-library/react';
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
  render(<AgentReportsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'View details' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'VY-RESERVED' }));
  expect(await dialog.findByText('Actual Lead')).toBeVisible();
  expect(dialog.getByText('Small group')).toBeVisible();
  expect(dialog.getByText('CAPTURED')).toBeVisible();
  expect(request.mock.calls.some(([path]) => path.includes('q=VY-RESERVED'))).toBe(true);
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
