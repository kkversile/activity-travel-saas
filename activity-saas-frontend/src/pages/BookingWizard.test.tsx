import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import BookingWizard from './BookingWizard';

afterEach(() => vi.restoreAllMocks());
it('refreshes the open-dated allowance when another checkout buys the last ticket', async () => {
  const available = {
    eligible: true, openDatedTicketsLeft: 1, price: { finalAmount: 100, currency: 'INR' },
    cancellationPolicy: [], quoteFingerprint: 'quote', cancellationPolicyFingerprint: 'policy', contextFingerprint: 'context',
  };
  const code = 'OPEN_DATED_DAILY_TICKET_SALES_LIMIT_REACHED';
  const message = 'There are too few open-dated tickets left to buy today for this party.';
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce(available)
    .mockRejectedValueOnce(new ApiError(409, message, code))
    .mockResolvedValueOnce({ ...available, eligible: false, openDatedTicketsLeft: 0, gates: [{ status: 'FAIL', code, message }] });
  render(<BookingWizard product={{ name: 'Munnar Tea Garden' }} offer={{ ratePlanId: 'plan', openDated: true }}
    context={{ serviceDate: '2026-12-17', travellers: [{ travellerType: 'ADULT', quantity: 1 }] }} onDone={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Preview current price & policy' }));
  expect(await screen.findByText('1 open-dated ticket left to buy today.')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: 'I have reviewed and accept the cancellation policy.' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create booking' }));
  expect(await screen.findByText('Cannot book yet')).toBeVisible();
  expect(screen.getByText(message)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Create booking' })).toBeDisabled();
  expect(request.mock.calls.map(([path]) => path)).toEqual(['/agent/bookings/preview', '/agent/bookings', '/agent/bookings/preview']);
});

describe('Booking confirmation references', () => {
  it.each([['AG-26110012', 'AG-26110012'], [null, 'VY-INTERNAL']])('shows the public booking reference when available (%s)', async (publicCode, displayed) => {
    vi.spyOn(api, 'request').mockImplementation(async (path: string) => (path.endsWith('/preview') ? { eligible: true, price: { finalAmount: 2000, currency: 'INR' }, cancellationPolicy: [], quoteFingerprint: 'quote', cancellationPolicyFingerprint: 'policy', contextFingerprint: 'context' } : { status: 'CONFIRMED', bookingCode: 'VY-INTERNAL', publicCode }) as never);
    render(<BookingWizard product={{ name: 'Madurai Heritage Walk' }} offer={{ ratePlanId: 'plan', sessionId: 'session', price: { finalAmount: 2000 } }} context={{ serviceDate: '2026-11-15', travellers: [{ travellerType: 'ADULT', quantity: 1 }] }} onDone={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview current price & policy' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'I have reviewed and accept the cancellation policy.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create booking' }));
    expect(await screen.findByRole('heading', { name: displayed })).toBeInTheDocument();
    if (publicCode) expect(screen.queryByRole('heading', { name: 'VY-INTERNAL' })).not.toBeInTheDocument();
  });
});

it('requires a pickup area confirmation and shows the single priced pickup fee after re-quote', async () => {
  const request = vi.spyOn(api, 'request').mockImplementation(async (_path, init) => {
    const selected = JSON.parse(String(init?.body || '{}')).pickupOption === 'DISTANT';
    return {
      eligible: selected, requiresPickup: true, pickup: { standardAreas: 'Munnar town', distantFee: '180.00' },
      questions: [
        { code: 'traveller_name', label: 'Full name of each guest', appliesPerTraveller: true, required: true, type: 'TEXT' },
        { code: 'mobile', label: 'Phone', appliesPerTraveller: false, required: true, type: 'TEXT' },
      ],
      price: { currency: 'INR', finalAmount: selected ? 1180 : 1000,
        addOns: selected ? [{ id: 'distant-pickup', name: 'Distant pickup fee', quantity: 1, amount: '180.00' }] : [] },
    } as never;
  });
  render(<BookingWizard product={{ name: 'Munnar tour' }} offer={{ ratePlanId: 'plan', sessionId: 'session' }}
    context={{ serviceDate: '2026-12-15', travellers: [{ travellerType: 'ADULT', quantity: 2 }] }} onDone={vi.fn()} />);
  const preview = screen.getByRole('button', { name: 'Preview current price & policy' });
  fireEvent.click(preview);
  const select = await screen.findByRole('combobox', { name: /Pickup area/ });
  expect(screen.getByRole('button', { name: 'Create booking' })).toBeDisabled();
  expect(screen.queryByText('Pickup hotel')).not.toBeInTheDocument();
  expect(screen.getAllByRole('textbox', { name: 'Full name' })).toHaveLength(2);
  expect(screen.getByRole('textbox', { name: 'Phone *' })).toBeRequired();
  fireEvent.change(select, { target: { value: 'DISTANT' } });
  fireEvent.click(preview);
  expect(await screen.findByText('Distant pickup fee', { exact: false })).toBeInTheDocument();
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toMatchObject({ pickupOption: 'DISTANT' });
});

it('sends the pickup PIN and invalidates the quote when the address changes', async () => {
  const request = vi.spyOn(api, 'request').mockImplementation(async (_path, init) => {
    const { pickupDetails } = JSON.parse(String(init?.body || '{}'));
    return {
      eligible: pickupDetails?.postalCode === '685561', requiresPickup: true,
      pickup: { standardAreas: 'Munnar town', distantFee: '180.00', pricedByPostalCode: true },
      price: { currency: 'INR', finalAmount: pickupDetails?.postalCode === '685561' ? 1180 : 1000 },
    } as never;
  });
  render(<BookingWizard product={{ name: 'Munnar tour' }} offer={{ ratePlanId: 'plan', sessionId: 'session' }}
    context={{ serviceDate: '2026-12-15', travellers: [{ travellerType: 'ADULT', quantity: 1 }] }} onDone={vi.fn()} />);
  const preview = screen.getByRole('button', { name: 'Preview current price & policy' });
  fireEvent.click(preview);
  const postalCode = await screen.findByRole('textbox', { name: /^Pickup PIN code/ });
  expect(screen.queryByRole('combobox', { name: 'Pickup area' })).not.toBeInTheDocument();
  fireEvent.change(postalCode, { target: { value: '685561' } });
  fireEvent.click(preview);
  expect(await screen.findByText('Ready to book')).toBeInTheDocument();
  const packed = JSON.parse(String(request.mock.calls[1][1]?.body));
  expect(packed.pickupDetails.postalCode).toBe('685561');
  expect(packed).not.toHaveProperty('pickupOption');
  fireEvent.change(postalCode, { target: { value: '685612' } });
  expect(screen.queryByRole('button', { name: 'Create booking' })).not.toBeInTheDocument();
});
