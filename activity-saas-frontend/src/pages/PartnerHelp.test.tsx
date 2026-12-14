import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import { VendorHelpContext } from '../vendorHelp';
import { PartnerHelpPage } from './PartnerVendorScreens';
import PartnerSupport from './PartnerSupport';

afterEach(() => { vi.restoreAllMocks(); window.history.replaceState({}, '', '/'); });
const row = { id: 'one', code: 'T-3921', subject: 'Pickup location', topic: 'BOOKING', status: 'RESOLVED',
  createdAt: '2026-11-12T10:00Z', updatedAt: '2026-12-05T11:00Z', messages: [], bookingId: 'linked' };
const help = { manager: 'Test Manager', teamContact: false, responseHours: 5, qcHours: 36,
  contact: { phone: '+919000000000', whatsapp: '+919111111111', email: 'help@example.org', hours: 'Weekdays' },
  payout: { cycleMode: 'WEEKLY', weeklyDay: 2, settlementDelayDays: 0 } };

it('shows published contacts, policy values and a read-only thread with the original raised date', async () => {
  vi.spyOn(api, 'request').mockResolvedValueOnce([row]).mockResolvedValueOnce(row);
  render(<VendorHelpContext.Provider value={help}><PartnerHelpPage readOnly canViewAgreement /></VendorHelpContext.Provider>);
  expect(screen.getByText(help.contact.phone)).toHaveAttribute('href', 'tel:' + help.contact.phone);
  expect(screen.getByText(help.contact.whatsapp)).toHaveAttribute('href', 'https://wa.me/919111111111');
  expect(screen.getByText(help.contact.email)).toHaveAttribute('href', 'mailto:help@example.org');
  expect(screen.getByText(/36 business hours/)).toBeInTheDocument();
  expect(screen.getByText(/weekly on Tuesday/)).toBeInTheDocument();
  expect(await screen.findByText(/12 Nov/)).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByText(row.subject));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Booking linked');
  expect(screen.queryByText('Send request')).toBeNull();
  expect(screen.queryByText('Send reply')).toBeNull();
});

it('prefills a booking, resets the filter, and opens the ticket with an acknowledgement', async () => {
  window.history.replaceState({}, '', '/vendor/help?booking=VY-101&outletId=a');
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce([]).mockResolvedValueOnce([])
    .mockResolvedValueOnce({ ...row, status: 'OPEN' }).mockResolvedValueOnce([{ ...row, status: 'OPEN' }]);
  render(<PartnerSupport responseHours={5} />);
  await screen.findByText(/No requests/);
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'RESOLVED' } });
  await screen.findByText(/No requests/);
  expect(screen.getByLabelText(/Booking ID/)).toHaveValue('VY-101');
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: row.subject } });
  fireEvent.change(screen.getByLabelText('What do you need?'), { target: { value: 'Check pickup point' } });
  fireEvent.click(screen.getByText('Send request'));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Request T-3921 created. First reply target is 5 hours.');
  expect(screen.getByLabelText('Status')).toHaveValue('');
  expect(window.location.search).toBe('?outletId=a');
  expect(request.mock.calls[2][1]?.body).toContain('VY-101');
});

it('reopens resolved requests and keeps the agent conversation layout', async () => {
  vi.spyOn(api, 'request').mockResolvedValueOnce([row]).mockResolvedValueOnce(row)
    .mockResolvedValueOnce({ ...row, status: 'OPEN' }).mockResolvedValueOnce([]);
  const view = render(<PartnerSupport />);
  fireEvent.click(await screen.findByText(row.code));
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Reply to reopen'), { target: { value: 'More help please' } });
  fireEvent.click(dialog.getByText('Send reply'));
  expect(await dialog.findByText(/Request reopened/)).toBeInTheDocument();
  view.unmount();
  vi.spyOn(api, 'request').mockResolvedValue([]);
  render(<PartnerSupport agent />);
  expect(await screen.findByText('Conversation')).toBeInTheDocument();
  expect(await screen.findByText(/No requests/)).toBeInTheDocument();
});
