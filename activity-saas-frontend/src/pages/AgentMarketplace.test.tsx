import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_BASE, api } from '../api';
import MarketplacePhoto from '../components/MarketplacePhoto';
import AgentMarketplace, { type AgentSearchState } from './AgentMarketplace';

afterEach(() => vi.restoreAllMocks());

const photo = { id: 'image', url: '/api/files/public/cover/content', kind: 'IMAGE' as const, description: 'Tea terraces' };
const productName = 'Tea walk';

describe('Agent marketplace photos', () => {
  it('bounds a result image, shows a placeholder after errors and keeps the offer clickable', async () => {
    vi.spyOn(api, 'request').mockResolvedValue([]);
    const onView = vi.fn();
    const initial: AgentSearchState = {
      destination: 'Munnar', serviceDate: '2026-12-15', travellers: [{ travellerType: 'ADULT', quantity: 2 }],
      category: '', query: '', subType: '', durationMin: '', durationMax: '', priceMin: '', priceMax: '',
      currency: '', bookingMode: '', pickupIncluded: '', minRating: '', privateShared: '', childSuitable: false, sort: 'RELEVANCE',
      results: { count: 2, products: [
        { id: 'p1', name: productName, coverMedia: photo, destination: { city: 'Munnar', state: 'Kerala' },
          variants: [{ id: 'v1', name: 'Walk', offers: [{ ratePlanId: 'plan', serviceDate: '2026-12-15' }] }] },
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
    fireEvent.click(screen.getByRole('button', { name: 'View details' }));
    expect(onView).toHaveBeenCalledWith('p1', expect.objectContaining({ serviceDate: initial.serviceDate }), screen.getByRole('button', { name: 'View details' }));
  });

  it('keeps bookmarks available after a different search without displaying an old quote', async () => {
    const savedKey = 'marketplace-saved-test';
    const product = {
      id: 'saved-walk', name: productName, coverMedia: photo, destination: { city: 'Munnar' },
      variants: [{ id: 'v1', name: 'Walk', offers: [{
        ratePlanId: 'plan', serviceDate: '2026-12-15', price: { currency: 'INR', finalAmount: '270' },
      }] }],
    };
    const initial: AgentSearchState = {
      destination: '', query: '', serviceDate: '2026-12-15', travellers: [{ travellerType: 'ADULT', quantity: 2 }],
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
