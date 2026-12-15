import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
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
  expect(drawer.getByRole('link', { name: 'Open booking VY-261205-118' }))
    .toHaveAttribute('href', '/admin/bookings?bookingId=booking-1&supportTicketId=case-1');
});

it('marks the first response overdue only after the inbound request crosses its target', async () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const base = { source: 'VENDOR', firstResponseAt: null, createdAt: '2026-12-14T12:00:00Z',
    tenant: { name: 'Harbour Trails' }, priority: 'MEDIUM' };
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.endsWith('/summary')) return { firstResponseMinutes: null, firstResponseTargetMinutes: 240, firstResponseOverdue: 1,
      resolved: 0, openDisputes: 0, disputedBookingValue: [] } as never;
    return [
      { ...base, id: 'outbound', code: 'T-OUTBOUND', subject: 'Staff outreach', status: 'WAITING_VENDOR', firstResponseRequestedAt: null },
      { ...base, id: 'recent', code: 'T-RECENT', subject: 'Vendor recently replied', status: 'OPEN', firstResponseRequestedAt: '2026-12-15T11:00:00Z' },
      { ...base, id: 'late', code: 'T-LATE', subject: 'Vendor waiting for a response', status: 'OPEN', firstResponseRequestedAt: '2026-12-15T08:00:00Z' },
    ] as never;
  });
  render(<AdminSupport canLogDispute />);
  const overdue = within(await screen.findByRole('row', { name: /Vendor waiting for a response/ }));
  expect(await overdue.findByText('First response overdue', { exact: true })).toBeVisible();
  expect(overdue.getByText('4 h', { exact: true })).toBeVisible();
  expect(within(screen.getByRole('row', { name: /Vendor recently replied/ })).getByText('1 h', { exact: true })).toBeVisible();
  for (const pattern of [/Staff outreach/, /Vendor recently replied/]) {
    const row = within(screen.getByRole('row', { name: pattern }));
    expect(row.queryByText('First response overdue', { exact: true })).not.toBeInTheDocument();
  }
});

it('shows the recorded first response time and keeps a draft when another reviewer changes the case', async () => {
  const response = '2026-12-15T09:30:00Z';
  const ticket = { id: 'case-1', code: 'T-2055', subject: 'Guide did not arrive', source: 'DISPUTE',
    status: 'OPEN', priority: 'HIGH', tenant: { name: 'Coastal Activities' }, assignees: [], messages: [], booking: null,
    createdAt: '2026-12-15T07:00:00Z', firstResponseRequestedAt: '2026-12-15T08:00:00Z',
    firstResponseAt: response, updatedAt: response };
  const latest = { ...ticket, status: 'INVESTIGATING', updatedAt: '2026-12-15T10:00:00Z' };
  let changed = false;
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
    if (path.endsWith('/summary')) return { firstResponseMinutes: 90, firstResponseTargetMinutes: 240, resolved: 0,
      openDisputes: 1, disputedBookingValue: [] } as never;
    if (path.endsWith('/case-1') && init?.method === 'PATCH') {
      if (changed) return latest as never;
      changed = true;
      throw new ApiError(409, 'This case changed while you were editing. Reload the case before saving.', 'SUPPORT_TICKET_CHANGED');
    }
    if (path.endsWith('/case-1')) return (changed ? latest : ticket) as never;
    return [changed ? latest : ticket] as never;
  });
  render(<AdminSupport canLogDispute />);
  fireEvent.click(await screen.findByRole('button', { name: ticket.subject }));
  const drawer = within(await screen.findByRole('dialog', { name: ticket.subject }));
  const timing = within(drawer.getByRole('region', { name: 'Case first response' }));
  expect(timing.getByText('1 h 30 m')).toBeVisible();
  expect(timing.getByText('Response recorded').nextElementSibling?.querySelector('time')).toHaveAttribute('datetime', new Date(response).toISOString());
  fireEvent.change(drawer.getByRole('combobox', { name: 'Status' }), { target: { value: 'RESOLVED' } });
  const note = drawer.getByRole('textbox', { name: 'Case note' });
  fireEvent.change(note, { target: { value: 'Confirm pickup point.' } });
  fireEvent.click(drawer.getByRole('button', { name: 'Save update' }));
  const reload = await drawer.findByRole('button', { name: 'Reload case' });
  expect(drawer.getByRole('button', { name: 'Save update' })).toBeDisabled();
  fireEvent.click(reload);
  expect(await drawer.findByText(/Case reloaded/)).toBeVisible();
  expect(drawer.getByRole('combobox', { name: 'Status' })).toHaveValue('INVESTIGATING');
  expect(note).toHaveValue('Confirm pickup point.');
  fireEvent.click(drawer.getByRole('button', { name: 'Save update' }));
  expect(request).toHaveBeenCalledWith('/admin/support/tickets/case-1', { method: 'PATCH',
    body: JSON.stringify({ expectedUpdatedAt: latest.updatedAt, body: 'Confirm pickup point.' }) });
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
