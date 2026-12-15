import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminSupport from './AdminSupport';

const originalUrl = window.location.href;
afterEach(() => {
  vi.restoreAllMocks();
  history.replaceState(null, '', originalUrl);
});

it('shows the linked booking and channel in the inbox and opens the same booking from the case', async () => {
  const ticket = { id: 'case-1', code: 'T-2055', subject: 'Guide did not arrive', source: 'DISPUTE',
    createdAt: '2026-12-12T08:00:00Z', priority: 'HIGH', status: 'INVESTIGATING',
    bookingReference: 'VY-261205-118', bookingChannel: 'MAKE_MY_TRIP', tenant: { name: 'Sea Breeze Water Sports' } };
  const booking = { id: 'booking-1', code: ticket.bookingReference, channel: ticket.bookingChannel, canOpen: true, refundTab: null };
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.endsWith('/summary')) return { firstResponseMinutes: null, firstResponseTargetMinutes: 240, resolved: 0,
      openDisputes: 1, disputedBookingValue: [] } as never;
    if (path.endsWith('/case-1')) return { ...ticket, assignees: [], messages: [], booking } as never;
    return [ticket] as never;
  });
  render(<AdminSupport canLogDispute />);
  const row = within(await screen.findByRole('row', { name: /Guide did not arrive/ }));
  expect(row.getByText('T-2055 · Booking VY-261205-118')).toBeVisible();
  expect(row.getByRole('cell', { name: 'Guest (via MMT)' })).toBeInTheDocument();
  fireEvent.click(row.getByRole('button', { name: ticket.subject }));
  const drawer = within(await screen.findByRole('dialog', { name: ticket.subject }));
  expect(drawer.getByText('T-2055 · Dispute · Guest (via MMT)')).toBeVisible();
  expect(drawer.getByRole('link', { name: 'Open booking VY-261205-118' })).toHaveAttribute('href', '/admin/bookings?bookingId=booking-1');
});

it.each([
  ['AUTOMATIC', 'pending', false, 'Open automatic refund'],
  ['CHANNEL_MANAGED', 'pending', false, 'Open vendor website refund'],
  ['AWAITING_REVIEW', 'pending', true, 'Open refund review'],
  ['REJECTED', 'rejected', true, 'Open refund review'],
] as const)('keeps the %s refund linked to the exact case', async (refundReviewState, refundTab, openRefundApproval, label) => {
  const ticket = { id: 'case-1', code: 'T-2055', subject: 'Guest refund request', source: 'DISPUTE',
    createdAt: '2026-12-12T08:00:00Z', priority: 'HIGH', status: 'INVESTIGATING', tenant: { name: 'Coastal Activities' } };
  const booking = { id: 'booking-1', code: 'VY-261205-118', channel: 'VOYA_AGENT', canOpen: true,
    refundId: 'refund-1', refundTab, refundReviewState, openRefundApproval };
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.endsWith('/summary')) return { firstResponseMinutes: null, firstResponseTargetMinutes: 240, resolved: 0,
      openDisputes: 1, disputedBookingValue: [] } as never;
    if (path.endsWith('/case-1')) return { ...ticket, assignees: [], messages: [], booking } as never;
    return [ticket] as never;
  });
  render(<AdminSupport canLogDispute />);
  fireEvent.click(await screen.findByRole('button', { name: ticket.subject }));
  const drawer = within(await screen.findByRole('dialog', { name: ticket.subject }));
  expect(drawer.getByRole('link', { name: label })).toHaveAttribute('href',
    '/admin/refunds?bookingId=booking-1&tab=' + refundTab + '&supportTicketId=case-1&refundId=refund-1' +
    (openRefundApproval ? '&openReview=1' : ''));
});
