import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import BookingWizard from './BookingWizard';
import AgentProductView from './AgentProductView';

afterEach(() => vi.restoreAllMocks());

function enterCustomerName() {
  fireEvent.change(screen.getByRole('textbox', { name: 'Customer name' }), { target: { value: 'Anne Guest' } });
}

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
  enterCustomerName();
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
    enterCustomerName();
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
  enterCustomerName();
  fireEvent.change(screen.getByRole('textbox', { name: 'Pickup address *' }), { target: { value: 'Visitor Centre' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Pickup landmark *' }), { target: { value: 'East gate' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Pickup phone *' }), { target: { value: '9876543210' } });
  fireEvent.change(postalCode, { target: { value: '685561' } });
  fireEvent.click(preview);
  expect(await screen.findByText('Ready to book')).toBeInTheDocument();
  const packed = JSON.parse(String(request.mock.calls[1][1]?.body));
  expect(packed.pickupDetails.postalCode).toBe('685561');
  expect(packed).not.toHaveProperty('pickupOption');
  fireEvent.change(postalCode, { target: { value: '685612' } });
  expect(screen.queryByRole('button', { name: 'Create booking' })).not.toBeInTheDocument();
});

const extras = [{ id: 'photo', name: 'Photo package', price: '200.00' }];
const sessions = [
  { ratePlanId: 'plan', sessionId: 'early', serviceDate: '2027-01-02', localStartTime: '21:30', price: { finalAmount: 1000, currency: 'INR' } },
  { ratePlanId: 'plan', sessionId: 'late', serviceDate: '2027-01-02', localStartTime: '22:30', price: { finalAmount: 1100, currency: 'INR' } },
];
const mixedParty = [{ travellerType: 'ADULT', quantity: 2 }, { travellerType: 'CHILD', quantity: 1 }];
const walk = {
  id: 'walk', _listingRevisionId: 'revision', name: 'Tea Garden Walk', destination: { city: 'Munnar' },
  availableAddOns: extras, variants: [{ id: 'variant', name: 'Walk', offers: sessions }],
};

it('keeps the second session selected when the agent goes back to activity details', async () => {
  vi.spyOn(api, 'request').mockResolvedValue(walk);
  render(<AgentProductView productId={walk.id} context={{ serviceDate: '2027-01-02', travellers: mixedParty }}
    canBook onBack={vi.fn()} />);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Book this offer' }))[1]);
  expect(screen.getByRole('combobox', { name: 'Session' })).toHaveValue('plan:late');
  fireEvent.click(screen.getByRole('button', { name: /Activity details/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Choose an offer' }));
  expect(screen.getByRole('combobox', { name: 'Session' })).toHaveValue('plan:late');
});

it('keeps the adult lead and compatible inputs when a mixed party changes session', async () => {
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
    if (!path.endsWith('/preview')) return walk as never;
    const selection = JSON.parse(String(init?.body));
    return {
      eligible: Boolean(selection.pickupOption),
      requiresPickup: true, pickup: { standardAreas: 'Munnar town', distantFee: '180.00' },
      visitorCategories: ['INDIAN', 'FOREIGN'], availableAddOns: extras,
      questions: [
        { code: 'mobile', label: 'Phone', appliesPerTraveller: false, required: true, type: 'TEXT' },
        { code: 'personal_food', label: 'Meal note', appliesPerTraveller: true, required: false, type: 'TEXT' },
        { code: 'departure', label: 'Departure note', appliesPerTraveller: false, required: false, type: 'TEXT' },
      ],
      price: { finalAmount: 1300, currency: 'INR' },
      cancellationPolicy: [],
      contextFingerprint: selection.sessionId,
    } as never;
  });
  render(<AgentProductView productId={walk.id} context={{ serviceDate: '2027-01-02', travellers: mixedParty }}
    canBook onBack={vi.fn()} />);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Book this offer' }))[0]);
  enterCustomerName();
  const preview = () => screen.getByRole('button', { name: 'Preview current price & policy' });
  fireEvent.click(preview());
  fireEvent.change(await screen.findByRole('combobox', { name: /Pickup area/ }), { target: { value: 'DISTANT' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Pickup address *' }), { target: { value: 'Visitor Centre' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Pickup landmark *' }), { target: { value: 'East gate' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Pickup phone *' }), { target: { value: '9876543210' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Visitor category' }), { target: { value: 'FOREIGN' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: /Photo package/ }), { target: { value: '1' } });
  fireEvent.change(screen.getAllByRole('textbox', { name: 'Full name' })[0], { target: { value: 'Adult lead' } });
  fireEvent.change(screen.getAllByRole('textbox', { name: 'Full name' })[2], { target: { value: 'Child guest' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Phone *' }), { target: { value: '9123456789' } });
  fireEvent.change(screen.getAllByRole('textbox', { name: 'Meal note' })[2], { target: { value: 'No nuts' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Departure note' }), { target: { value: 'Train arrival' } });
  fireEvent.click(preview());
  fireEvent.click(await screen.findByRole('checkbox', { name: /reviewed and accept/ }));
  expect(screen.getByRole('button', { name: 'Create booking' })).toBeEnabled();

  fireEvent.change(screen.getByRole('spinbutton', { name: 'Adults' }), { target: { value: '1' } });
  expect(await screen.findByDisplayValue('Adult lead')).toBeVisible();
  fireEvent.change(screen.getByRole('combobox', { name: 'Session' }), { target: { value: 'plan:late' } });
  const lead = screen.getByText('ADULT 1 · Lead').closest('.rate-card')!;
  expect(within(lead as HTMLElement).getByRole('textbox', { name: 'Phone *' })).toHaveValue('9123456789');
  expect(screen.getByDisplayValue('Child guest')).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'Pickup address *' })).toHaveValue('Visitor Centre');
  expect(screen.queryByRole('button', { name: 'Create booking' })).not.toBeInTheDocument();

  fireEvent.click(preview());
  await screen.findByText('Ready to book');
  expect(screen.getByRole('button', { name: 'Create booking' })).toBeDisabled();
  expect(JSON.parse(String(request.mock.lastCall?.[1]?.body))).toMatchObject({
    sessionId: 'late', visitorCategory: 'FOREIGN', pickupOption: 'DISTANT',
    pickupDetails: { address: 'Visitor Centre', landmark: 'East gate', phone: '9876543210' },
    addOns: [{ id: 'photo', quantity: 1 }], bookingAnswers: { departure: 'Train arrival' },
    travellerDetails: [
      { travellerType: 'ADULT', fullName: 'Adult lead', isLead: true, phone: '9123456789' },
      { travellerType: 'CHILD', fullName: 'Child guest', isLead: false, answers: { personal_food: 'No nuts' } },
    ],
  });
});

it('shows a quote but keeps payment blocked until required customer and activity fields pass validation', async () => {
  const quote = {
    eligible: true, price: { finalAmount: 1000, currency: 'INR' }, paymentProvider: 'TEST',
    cancellationPolicy: [], quoteFingerprint: 'quote', cancellationPolicyFingerprint: 'policy', contextFingerprint: 'context',
    questions: [
      { code: 'traveller_name', label: 'Guest name', type: 'TEXT', appliesPerTraveller: true, required: true },
      { code: 'guest_age', label: 'Guest age', type: 'NUMBER', appliesPerTraveller: true, required: true },
      { code: 'lead_name', label: 'Lead name', type: 'TEXT', appliesPerTraveller: false, required: true },
      { code: 'pickup_hotel', label: 'Pickup hotel', type: 'TEXT', appliesPerTraveller: false, required: true },
      { code: 'snorkel_rental', label: 'Rent snorkel', type: 'BOOLEAN', appliesPerTraveller: false, required: true },
      { code: 'toys', label: 'Number of toys', type: 'NUMBER', appliesPerTraveller: false, required: true },
    ],
  };
  const request = vi.spyOn(api, 'request').mockResolvedValue(quote);
  render(<BookingWizard product={{ name: 'Garden tour' }} offer={{ ratePlanId: 'plan', sessionId: 'slot' }}
    context={{ serviceDate: '2027-01-02', travellers: [{ travellerType: 'ADULT', quantity: 1 }] }}
    onDone={vi.fn()} />);
  const name = screen.getByRole('textbox', { name: 'Customer name' });
  const email = screen.getByRole('textbox', { name: /^Customer email/ });
  expect(name).toHaveValue('');
  expect(email).toHaveValue('');
  const preview = screen.getByRole('button', { name: 'Preview current price & policy' });
  fireEvent.click(preview);
  expect(await screen.findByText('Complete booking details')).toBeVisible();
  expect(screen.getByText('Lead name is required.')).toBeVisible();
  expect(screen.getByText('Pickup hotel is required.')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /reviewed and accept/ }));
  expect(screen.getByRole('button', { name: 'Proceed to payment' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Go to payment' })).toBeDisabled();
  enterCustomerName();
  fireEvent.change(email, { target: { value: 'invalid' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Full name' }), { target: { value: 'Anne Guest' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Age' }), { target: { value: '29' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Lead name *' }), { target: { value: 'Anne Guest' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Pickup hotel *' }), { target: { value: 'Green Hotel' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Rent snorkel *' }), { target: { value: 'No' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Number of toys *' }), { target: { value: '0' } });
  expect(screen.queryByRole('button', { name: 'Proceed to payment' })).not.toBeInTheDocument();
  fireEvent.click(preview);
  expect(await screen.findByText('Enter a valid customer email.')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /reviewed and accept/ }));
  expect(screen.getByRole('button', { name: 'Proceed to payment' })).toBeDisabled();
  fireEvent.change(email, { target: { value: 'anne@example.com' } });
  expect(screen.getByText('Ready to book')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Proceed to payment' })).toBeEnabled();
  expect(request.mock.calls.map(([path]) => path)).toEqual(['/agent/bookings/preview', '/agent/bookings/preview']);
});

it('keeps one submission pending until its result is rendered and ignores a rapid repeat', async () => {
  let complete!: (result: { publicCode: string; status: string }) => void;
  const result = new Promise<{ publicCode: string; status: string }>(resolve => { complete = resolve; });
  const signal = vi.fn();
  const request = vi.spyOn(api, 'request')
    .mockResolvedValueOnce(walk)
    .mockResolvedValueOnce({
      eligible: true, cancellationPolicy: [], price: { finalAmount: 1000, currency: 'INR' },
      quoteFingerprint: 'quote', cancellationPolicyFingerprint: 'policy', contextFingerprint: 'context',
    })
    .mockImplementationOnce(async () => {
      expect(signal.mock.calls).toEqual([[true]]);
      return result as never;
    });
  render(<AgentProductView productId={walk.id} context={{ serviceDate: '2027-01-02', travellers: mixedParty }}
    canBook onBack={vi.fn()} onSubmissionPending={signal} />);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Book this offer' }))[0]);
  enterCustomerName();
  fireEvent.click(screen.getByRole('button', { name: 'Preview current price & policy' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: /reviewed and accept/ }));
  expect(signal).not.toHaveBeenCalled();
  const create = screen.getByRole('button', { name: 'Create booking' });
  act(() => { fireEvent.click(create); fireEvent.click(create); });
  expect(signal.mock.calls).toEqual([[true]]);
  expect(screen.getByRole('textbox', { name: 'Customer name' })).toBeDisabled();
  expect(create).toBeDisabled();
  expect(request.mock.calls.filter(([path]) => path === '/agent/bookings')).toHaveLength(1);
  expect(JSON.parse(String(request.mock.lastCall?.[1]?.body))).toMatchObject({ customerName: 'Anne Guest' });
  expect(JSON.parse(String(request.mock.lastCall?.[1]?.body))).not.toHaveProperty('customerEmail');
  await act(async () => { complete({ publicCode: 'AG-OK', status: 'CONFIRMED' }); await result; });
  expect(signal.mock.calls).toEqual([[true], [false]]);
  expect(screen.getByRole('heading', { name: 'Booking created' })).toHaveFocus();
  expect(screen.getByText(/Tea Garden Walk · 02 Jan 2027 · 21:30/)).toBeVisible();
});
