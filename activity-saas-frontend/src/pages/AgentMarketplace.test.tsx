import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_BASE, api } from '../api';
import MarketplacePhoto from '../components/MarketplacePhoto';
import AgentMarketplace, { type AgentSearchState } from './AgentMarketplace';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const photo = { id: 'image', url: '/api/files/public/cover/content', kind: 'IMAGE' as const, description: 'Tea terraces' };
const productName = 'Tea walk';
const testServiceDate = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);

describe('Agent marketplace photos', () => {
  it('bounds a result image, shows a placeholder after errors and keeps the offer clickable', async () => {
    vi.spyOn(api, 'request').mockResolvedValue([]);
    const onView = vi.fn();
    const initial: AgentSearchState = {
      destination: 'Munnar', serviceDate: testServiceDate, travellers: [{ travellerType: 'ADULT', quantity: 2 }],
      category: '', query: '', subType: '', durationMin: '', durationMax: '', priceMin: '', priceMax: '',
      currency: '', bookingMode: '', pickupIncluded: '', minRating: '', privateShared: '', childSuitable: false, sort: 'RELEVANCE',
      results: { count: 2, products: [
        { id: 'p1', name: productName, coverMedia: photo, destination: { city: 'Munnar', state: 'Kerala' },
          variants: [{ id: 'v1', name: 'Walk', offers: [{ ratePlanId: 'plan', serviceDate: testServiceDate }] }] },
        { id: 'p2', name: 'Valley walk', coverMedia: null, destination: { city: 'Munnar', state: 'Kerala' }, variants: [] },
      ] },
    };
    render(<AgentMarketplace initial={initial} onView={onView} />);
    const thumbnail = await screen.findByRole('img', { name: photo.description });
    expect(thumbnail).toHaveAttribute('src', API_BASE + '/files/public/cover/content');
    expect(thumbnail).toHaveAttribute('width', '64');
    expect(thumbnail).toHaveAttribute('height', '56');
    expect(screen.getByRole('img', { name: 'No photo available for Valley walk' })).toBeVisible();
    fireEvent.error(thumbnail);
    expect(screen.getByRole('img', { name: 'No photo available for Tea walk' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'View details for ' + productName }));
    expect(onView).toHaveBeenCalledWith('p1', expect.objectContaining({ serviceDate: initial.serviceDate }), screen.getByRole('button', { name: 'View details for ' + productName }));
  });

  it('keeps bookmarks available after a different search without displaying an old quote', async () => {
    const savedKey = 'marketplace-saved-test';
    const product = {
      id: 'saved-walk', name: productName, coverMedia: photo, destination: { city: 'Munnar' },
      variants: [{ id: 'v1', name: 'Walk', offers: [{
        ratePlanId: 'plan', serviceDate: testServiceDate, price: { currency: 'INR', finalAmount: '270' },
      }] }],
    };
    const initial: AgentSearchState = {
      destination: '', query: '', serviceDate: testServiceDate, travellers: [{ travellerType: 'ADULT', quantity: 2 }],
      category: '', subType: '', durationMin: '', durationMax: '', priceMin: '', priceMax: '', currency: '',
      bookingMode: '', pickupIncluded: '', minRating: '', privateShared: '', childSuitable: false, sort: 'RELEVANCE',
      results: { count: 1, products: [product] },
    };
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce(['INR']).mockResolvedValue({ count: 0, products: [] });
    render(<AgentMarketplace initial={initial} onView={vi.fn()} savedKey={savedKey} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save: ' + productName }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Activity or keyword' }), { target: { value: 'Boat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search activities' }));
    await screen.findByText('No eligible offers match these search filters.');
    fireEvent.click(screen.getByRole('button', { name: /Saved/ }));
    expect(await screen.findByRole('heading', { name: productName })).toBeVisible();
    expect(screen.queryByLabelText('Total price')).not.toBeInTheDocument();
    await waitFor(() => expect(request).toHaveBeenCalledWith('/marketplace/search', expect.objectContaining({
      body: expect.not.stringContaining('Boat'),
    })));
    localStorage.removeItem('voya-agent-saved:' + savedKey);
  });

  it('recovers when a broken gallery photo is replaced', () => {
    const { rerender } = render(<MarketplacePhoto media={photo} productName={productName} gallery />);
    fireEvent.error(screen.getByRole('img'));
    expect(screen.getByText('No photo available')).toBeVisible();
    const replacement = { ...photo, url: 'https://example.org/photo.jpg' };
    rerender(<MarketplacePhoto media={replacement} productName={productName} gallery />);
    expect(screen.getByRole('img')).toHaveAttribute('src', replacement.url);
  });

  it.each([{ ...photo, kind: 'VIDEO' as const }, { ...photo, url: '  ' }, { ...photo, url: null }])(
    'does not issue an image request for missing or non-photo media', media => {
      const { container } = render(<MarketplacePhoto media={media} productName={productName} />);
      expect(container.querySelector('img')).toBeNull();
      expect(screen.getByRole('img', { name: 'No photo available for Tea walk' })).toBeVisible();
    },
  );
});

const catalogue: AgentSearchState = {
  destination: '', query: '', serviceDate: testServiceDate, travellers: [{ travellerType: 'ADULT', quantity: 2 }],
  category: '', subType: '', durationMin: '', durationMax: '', priceMin: '', priceMax: '', currency: '',
  bookingMode: '', pickupIncluded: '', minRating: '', privateShared: '', childSuitable: false, sort: 'RELEVANCE',
  results: { count: 0, products: [] },
};

function listing(id: string, name: string, amount: number) {
  return {
    id, name, destination: { city: 'Munnar' },
    variants: [{ id: 'walk', name: 'Walk', offers: [{
      ratePlanId: 'plan', serviceDate: catalogue.serviceDate, bookingMode: 'INSTANT',
      price: { currency: 'INR', finalAmount: String(amount) },
    }] }],
  };
}

it('disables past service dates on the marketplace calendar', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2027, 0, 8, 12));
  vi.spyOn(api, 'request').mockResolvedValue([]);
  render(<AgentMarketplace initial={{ ...catalogue, serviceDate: '2027-01-09' }} onView={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Service date' }));
  const calendar = screen.getByRole('dialog', { name: 'Service date calendar' });
  expect(calendar.querySelector('[data-day="2027-01-07"]')).toBeDisabled();
  expect(calendar.querySelector('[data-day="2027-01-08"]')).toBeEnabled();
});

it('moves focus to the next shortcut after removing a Saved activity', async () => {
  const storageKey = 'voya-agent-saved:focus-test';
  localStorage.setItem(storageKey, JSON.stringify([{ id: 'one', name: 'First walk' }, { id: 'two', name: 'Second walk' }]));
  vi.spyOn(api, 'request').mockResolvedValueOnce(['INR']).mockResolvedValue({ count: 0, products: [] });
  render(<AgentMarketplace initial={catalogue} onView={vi.fn()} savedView savedKey="focus-test" />);
  await screen.findAllByText('Check current dates and availability.');
  fireEvent.click(screen.getByRole('button', { name: 'Remove from saved: First walk' }));
  const next = screen.getByRole('button', { name: 'Remove from saved: Second walk' });
  expect(next).toHaveFocus();
  fireEvent.click(next);
  expect(screen.getByRole('button', { name: 'Back to marketplace' })).toHaveFocus();
  localStorage.removeItem(storageKey);
});

it('queries only valid marketplace fields and retains the search lock for a legacy category alias', async () => {
  const trail = listing('historic-walk', 'Historic walk', 400);
  const ticket = listing('garden-ticket', 'Garden ticket', 300);
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
    if (path === '/marketplace/currencies') return ['INR'] as never;
    const body = JSON.parse(String(init?.body));
    if (body.subType === 'GUIDED_EXPERIENCE') return { count: 1, products: [trail] } as never;
    if (body.subType === 'ATTRACTION') return { count: 1, products: [ticket] } as never;
    return { count: 0, products: [] } as never;
  });
  const searchBodies = () => request.mock.calls
    .filter(([path]) => path === '/marketplace/search')
    .map(([, init]) => JSON.parse(String(init?.body)));
  const onView = vi.fn();
  render(<AgentMarketplace initial={catalogue} onView={onView} />);

  fireEvent.click(screen.getByRole('button', { name: 'Attraction tickets' }));
  const ticketButton = await screen.findByRole('button', { name: 'View details for Garden ticket' });
  expect(screen.getByLabelText('Ticket type')).toHaveValue('open');
  expect(searchBodies().map(({ subType, openDated }) => [subType, openDated])).toEqual([
    ['ATTRACTION', true], ['TICKET_ONLY', true],
  ]);
  expect(screen.getByText('Instant confirmation', { selector: '.badge' })).toBeVisible();
  fireEvent.click(ticketButton);
  expect(onView).toHaveBeenLastCalledWith(ticket.id, expect.objectContaining({
    openDated: true, searchAttemptId: searchBodies()[0].searchAttemptId,
  }), ticketButton);

  fireEvent.click(screen.getByRole('button', { name: 'Guided walks' }));
  const walkButton = await screen.findByRole('button', { name: 'View details for Historic walk' });
  const guidedBodies = searchBodies().slice(2);
  expect(screen.getByLabelText('Ticket type')).toHaveValue('dated');
  expect(guidedBodies.map(({ subType, openDated }) => [subType, openDated])).toEqual([
    ['GUIDED_TOUR', undefined], ['GUIDED_EXPERIENCE', undefined], ['SIGHTSEEING', undefined],
  ]);
  expect(searchBodies().every((body) => !Object.hasOwn(body, 'category'))).toBe(true);
  expect(new Set(searchBodies().map(({ searchAttemptId }) => searchAttemptId)).size).toBe(5);
  fireEvent.click(walkButton);
  expect(onView).toHaveBeenLastCalledWith(trail.id, expect.objectContaining({
    serviceDate: catalogue.serviceDate, searchAttemptId: guidedBodies[1].searchAttemptId,
  }), walkButton);
});

it('requotes a changed traveller count once while immediately hiding the old price', async () => {
  vi.useFakeTimers();
  const oldQuote = listing('guided-walk', 'Guided garden walk', 200);
  const newQuote = listing(oldQuote.id, oldQuote.name, 500);
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce(['INR']).mockResolvedValueOnce({ count: 1, products: [newQuote] });
  render(<AgentMarketplace initial={{ ...catalogue, results: { count: 1, products: [oldQuote] } }} onView={vi.fn()} />);

  expect(screen.getByLabelText('Total price')).toHaveTextContent('200');
  const adults = screen.getByRole('spinbutton', { name: 'Adults' });
  fireEvent.change(adults, { target: { value: '3' } });
  fireEvent.change(adults, { target: { value: '5' } });
  expect(screen.queryByLabelText('Total price')).not.toBeInTheDocument();
  await act(async () => { await vi.advanceTimersByTimeAsync(299); });
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(request.mock.calls[1][1]?.body)).travellers).toEqual([{ travellerType: 'ADULT', quantity: 5 }]);
  expect(screen.getByLabelText('Total price')).toHaveTextContent('500');
});

it('sorts by displayed starting prices within each currency rather than the highest session offer', async () => {
  const terrace = {
    ...listing('tea-terrace', 'Tea terrace', 1100),
    startingPrices: [{ currency: 'INR', amount: '300' }],
  };
  const estate = {
    ...listing('tea-estate', 'Tea estate', 900),
    startingPrices: [{ currency: 'INR', amount: '500' }],
  };
  const overseas = {
    ...listing('tea-journey', 'Tea journey', 800),
    startingPrices: [{ currency: 'USD', amount: '900' }],
  };
  vi.spyOn(api, 'request').mockResolvedValueOnce(['INR', 'USD']).mockResolvedValue({
    count: 3, products: [terrace, estate, overseas],
  });
  render(<AgentMarketplace initial={catalogue} onView={vi.fn()} />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Sort activities' }), { target: { value: 'PRICE_DESC' } });
  await screen.findByRole('heading', { name: 'Tea estate' });
  expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent))
    .toEqual(['Tea estate', 'Tea terrace', 'Tea journey']);
});
