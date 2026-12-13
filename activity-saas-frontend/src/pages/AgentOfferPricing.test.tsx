import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import AgentOfferRow from '../components/AgentOfferRow';
import { money } from '../components/Ui';
import AgentMarketplace, { type AgentSearchState } from './AgentMarketplace';
import AgentProductView from './AgentProductView';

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
  expect(screen.getByText('Standard price from ' + money(935))).toBeVisible();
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
    expectDiscount();
    fireEvent.click(screen.getByRole('button', { name: 'View details' }));
    expect(onView).toHaveBeenCalledWith(product.id, expect.objectContaining(context));
    search.unmount();
    render(<AgentProductView productId={product.id} context={onView.mock.calls[0][1]} canBook onBack={vi.fn()} />);
    await screen.findByRole('button', { name: 'Book this offer' });
    expect(request).toHaveBeenLastCalledWith('/marketplace/products/product/view',
      { method: 'POST', body: JSON.stringify(context) });
    expectDiscount();
  });

  it('clears stale prices when the traveller selection changes', async () => {
    vi.spyOn(api, 'request').mockResolvedValue([]);
    render(<AgentMarketplace initial={initial} onView={vi.fn()} />);
    await screen.findByText('Diwali discount');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Adults' }), { target: { value: '1' } });
    expect(screen.queryByText('Diwali discount')).not.toBeInTheDocument();
    expect(screen.queryByText('View details')).not.toBeInTheDocument();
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
