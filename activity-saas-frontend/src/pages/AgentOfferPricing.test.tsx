import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AgentOfferRow from '../components/AgentOfferRow';
import { money } from '../components/Ui';
import AgentMarketplace, { type AgentSearchState } from './AgentMarketplace';
import AgentProductView from './AgentProductView';
import BookingWizard from './BookingWizard';

afterEach(() => vi.restoreAllMocks());

const context = { serviceDate: '2026-12-15', travellers: [{ travellerType: 'ADULT', quantity: 2 }] };
const offer = {
  serviceDate: context.serviceDate, ratePlanId: 'rate', bookingMode: 'INSTANT',
  price: { currency: 'INR', finalAmount: '187.00', ticketMrp: '2200.00',
    promotion: { name: 'Diwali discount', originalAmount: '1870.00', savings: '1683.00', discountPercent: '90' } },
};
const product = {
  id: 'product', name: 'Tea garden walk', destination: { city: 'Munnar', state: 'Kerala', country: 'India' },
  startingPrices: [{ currency: 'INR', amount: '935.00' }],
  variants: [{ id: 'walk', name: 'Walk', offers: [offer] }],
};
const initial: AgentSearchState = {
  ...context, destination: 'Munnar', category: '', query: '', subType: '', durationMin: '', durationMax: '',
  priceMin: '', priceMax: '', currency: '', bookingMode: '', pickupIncluded: '', minRating: '', privateShared: '',
  childSuitable: false, sort: 'RELEVANCE', results: { count: 1, products: [product] },
};

function expectDiscount() {
  expect(screen.getByText('Total for 2 adults')).toBeVisible();
  expect(screen.getByLabelText('Original price')).toHaveTextContent(money(1870));
  expect(screen.getByLabelText('Discounted price')).toHaveTextContent(money(187));
  expect(screen.getByText('90% off')).toBeVisible();
  expect(screen.getByText('Diwali discount')).toBeVisible();
  expect(screen.getByText('You save ' + money(1683))).toBeVisible();
  expect(screen.queryByText(money(2200))).not.toBeInTheDocument();
}

describe('Selected traveller prices', () => {
  it('shows the same breakdown in search and View details for the same selection', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce(['INR']).mockResolvedValueOnce(product);
    const onView = vi.fn();
    const search = render(<AgentMarketplace initial={initial} onView={onView} />);
    await screen.findByText('Diwali discount');
    expect(screen.getByText('Standard price from ' + money(935))).toBeVisible();
    expectDiscount();
    fireEvent.click(screen.getByRole('button', { name: 'View details for Tea garden walk' }));
    expect(onView).toHaveBeenCalledWith(product.id, expect.objectContaining(context), expect.any(HTMLElement));
    search.unmount();
    render(<AgentProductView productId={product.id} context={onView.mock.calls[0][1]} canBook onBack={vi.fn()} />);
    await screen.findByRole('button', { name: 'Book this offer' });
    expect(request).toHaveBeenLastCalledWith('/marketplace/products/product/view',
      expect.objectContaining({ method: 'POST', body: JSON.stringify(context) }));
    expect(screen.getByText('Standard price from ' + money(935))).toBeVisible();
    expectDiscount();
  });

  it('clears stale prices when the traveller selection changes', async () => {
    vi.spyOn(api, 'request').mockResolvedValue([]);
    render(<AgentMarketplace initial={initial} onView={vi.fn()} />);
    await screen.findByText('Diwali discount');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Adults' }), { target: { value: '1' } });
    expect(screen.queryByText('Diwali discount')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View details for Tea garden walk' })).not.toBeInTheDocument();
  });

  it('shows one total and no discount messaging when no promotion applies', () => {
    const party = { ...context, travellers: [{ travellerType: 'ADULT', quantity: 1 }, { travellerType: 'CHILD', quantity: 2 }] };
    render(<AgentOfferRow context={party} offer={{ ...offer, price: { currency: 'INR', finalAmount: '1200.00' } }}>
      <button>View details</button>
    </AgentOfferRow>);
    expect(screen.getByText('Total for 1 adult, 2 children')).toBeVisible();
    expect(screen.getByLabelText('Total price')).toHaveTextContent(money(1200));
    expect(screen.queryByText(/You save|% off/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Original price')).not.toBeInTheDocument();
  });
});

describe('Agent checkout prices', () => {
  const preview = { eligible: true, bookingMode: 'INSTANT', price: offer.price, cancellationPolicy: [],
    quoteFingerprint: 'quote', cancellationPolicyFingerprint: 'policy', contextFingerprint: 'context' };
  const previewButton = () => screen.getByRole('button', { name: 'Preview current price & policy' });
  const createButton = () => screen.getByRole('button', { name: 'Create booking' });
  const enterCustomerName = () => fireEvent.change(screen.getByRole('textbox', { name: 'Customer name' }), { target: { value: 'Demo Guest' } });

  it('carries the same quote through Book this offer, guest entry, policy review and confirmation', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce(product).mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ status: 'CONFIRMED', publicCode: 'AG-123', amount: 187, currency: 'INR',
        economics: { promotion: offer.price.promotion } });
    render(<AgentProductView productId={product.id} context={context} canBook onBack={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Book this offer' }));
    enterCustomerName();
    expectDiscount();
    const names = screen.getAllByRole('textbox', { name: 'Full name' });
    fireEvent.change(names[0], { target: { value: 'Demo One' } });
    fireEvent.change(names[1], { target: { value: 'Demo Two' } });
    expectDiscount();
    fireEvent.click(previewButton());
    expect(await screen.findByText('Ready to book')).toBeVisible();
    expectDiscount();
    expect(createButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /reviewed and accept/ }));
    fireEvent.click(createButton());
    await screen.findByText('AG-123');
    expectDiscount();
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/marketplace/products/product/view', '/agent/bookings/preview', '/agent/bookings',
    ]);
    expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toMatchObject({
      expectedQuoteFingerprint: 'quote', expectedCancellationPolicyFingerprint: 'policy',
      sourceFinalAmount: '187.00', cancellationPolicyAcknowledged: true,
    });
  });

  it('re-quotes edited parties and sessions and carries over contact details without accepting an old policy', async () => {
    const first = { ...offer, sessionId: 'am-session', localStartTime: '09:00' };
    const second = { ...offer, sessionId: 'pm-session', localStartTime: '14:00' };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
      if (path.endsWith('/preview')) return preview as never;
      const { travellers } = JSON.parse(String(init?.body));
      const price = { currency: 'INR', finalAmount: '390.00' };
      return { ...product, variants: [{ ...product.variants[0], offers: travellers[0].quantity === 2
        ? [first, second] : [{ ...first, price }, { ...second, price: { ...price, finalAmount: '460.00' } }] }] } as never;
    });
    render(<AgentProductView productId={product.id} context={context} canBook onBack={vi.fn()} />);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Book this offer' }))[0]);
    enterCustomerName();
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Full name' })[0], { target: { value: 'Demo Guest' } });
    fireEvent.click(previewButton());
    fireEvent.click(await screen.findByRole('checkbox', { name: /reviewed and accept/ }));
    expect(createButton()).toBeEnabled();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Adults' }), { target: { value: '1' } });
    expect(await screen.findByLabelText('Total price')).toHaveTextContent(money(390));
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveValue('Demo Guest');
    expect(screen.queryByRole('button', { name: 'Create booking' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Session' }), { target: { value: 'rate:pm-session' } });
    expect(screen.getByLabelText('Total price')).toHaveTextContent(money(460));
    fireEvent.click(previewButton());
    await screen.findByText('Ready to book');
    expect(createButton()).toBeDisabled();
    expect(JSON.parse(String(request.mock.lastCall?.[1]?.body))).toMatchObject({
      sessionId: 'pm-session', travellers: [{ travellerType: 'ADULT', quantity: 1 }], sourceFinalAmount: '460.00',
    });
  });

  it('ignores an earlier quote that arrives after the agent edits a guest', async () => {
    let finish!: (quote: typeof preview) => void;
    const pending = new Promise<typeof preview>(resolve => { finish = resolve; });
    vi.spyOn(api, 'request').mockReturnValueOnce(pending);
    render(<BookingWizard product={product} offer={offer} context={context} onDone={vi.fn()} />);
    fireEvent.click(previewButton());
    fireEvent.change(screen.getAllByRole('spinbutton', { name: 'Age' })[0], { target: { value: '10' } });
    await act(async () => { finish(preview); await pending; });
    expect(screen.queryByText('Create booking')).not.toBeInTheDocument();
    expect(previewButton()).toBeEnabled();
  });

  it('uses the repriced ticket mix and drops a promotion that is no longer available', async () => {
    vi.spyOn(api, 'request').mockResolvedValueOnce({
      ...preview, price: { currency: 'INR', finalAmount: '1250.00' }, priceChanged: true, previousPrice: '187.00',
      pricedTravellers: [{ travellerType: 'ADULT', quantity: 1 }, { travellerType: 'CHILD', quantity: 1 }],
    });
    render(<BookingWizard product={product} offer={offer} context={context} onDone={vi.fn()} />);
    expectDiscount();
    enterCustomerName();
    fireEvent.click(previewButton());
    await screen.findByText('Ready to book');
    expect(screen.getByText('Total for 1 adult, 1 child')).toBeVisible();
    expect(screen.queryByText(/Diwali discount|You save|% off/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Total price')).toHaveTextContent(money(1250));
    fireEvent.click(screen.getByRole('checkbox', { name: /reviewed and accept/ }));
    expect(createButton()).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /accept the updated price/ }));
    expect(createButton()).toBeEnabled();
  });

  it('uses the quote including add-ons, marks edits and then uses the saved price at confirmation', async () => {
    const extra = { id: 'photo', name: 'Photo', price: '130.00' };
    const withExtra = { ...preview, availableAddOns: [extra], price: {
      ...offer.price, finalAmount: '317.00', ticketAmount: '187.00',
      promotion: { ...offer.price.promotion, originalAmount: '2000.00', discountPercent: '84.15' },
      addOns: [{ ...extra, quantity: 1, amount: '130.00' }],
    } };
    vi.spyOn(api, 'request').mockResolvedValueOnce({ ...preview, availableAddOns: [extra] })
      .mockResolvedValueOnce(withExtra).mockResolvedValueOnce({ publicCode: 'AG-200', status: 'CONFIRMED',
        amount: 317, currency: 'INR', economics: { promotion: { ...withExtra.price.promotion, name: 'Saved campaign' } } });
    render(<BookingWizard product={product} offer={offer} context={context} onDone={vi.fn()} />);
    enterCustomerName();
    fireEvent.click(previewButton());
    const input = await screen.findByRole('spinbutton', { name: /Photo/ });
    fireEvent.change(input, { target: { value: '1' } });
    expect(screen.getByText('Previous quote')).toBeVisible();
    expect(screen.queryByText('Create booking')).not.toBeInTheDocument();
    fireEvent.click(previewButton());
    expect(await screen.findByText('84.15% off')).toBeVisible();
    expect(screen.getByLabelText('Original price')).toHaveTextContent(money(2000));
    expect(screen.getByLabelText('Discounted price')).toHaveTextContent(money(317));
    expect(screen.getByText('You save ' + money(1683))).toBeVisible();
    expect(screen.getByText('Tickets ' + money(187))).toBeVisible();
    fireEvent.click(screen.getByRole('checkbox', { name: /reviewed and accept/ }));
    fireEvent.click(createButton());
    expect(await screen.findByText('Saved campaign')).toBeVisible();
    expect(screen.getByLabelText('Discounted price')).toHaveTextContent(money(317));
    expect(screen.queryByText('Diwali discount')).not.toBeInTheDocument();
  });
});
