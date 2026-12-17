import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import GuestReview from './GuestReview';
import AdminGuestReviews from './AdminGuestReviews';
import { GuestFeedback } from './GuestFeedback';
import { api } from '../api';

const booking = { vendor: 'Hill Walks', product: 'Tea walk', serviceDate: '2026-12-10', reference: '123', topics: ['Friendly guide'] };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

describe('Verified reviews', () => {
  it('requires a private link', async () => {
    render(<GuestReview />);
    expect(await screen.findByRole('alert')).toHaveTextContent('private link');
  });
  it('submits only the guest fields and passes the token outside the request URL', async () => {
    window.history.replaceState({}, '', '/guest-review#test-invite');
    const request = vi.fn().mockResolvedValue({ ok: true, json: async () => booking });
    vi.stubGlobal('fetch', request);
    render(<GuestReview />);
    const submit = await screen.findByRole('button', { name: 'Submit review' });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '4 out of 5' }));
    fireEvent.click(screen.getByRole('button', { name: 'Friendly guide' }));
    fireEvent.change(screen.getByLabelText('Your review'), { target: { value: 'Excellent guide.' } });
    fireEvent.click(submit);
    expect(await screen.findByRole('status')).toHaveTextContent('awaiting approval');
    const [url, init] = request.mock.calls[1];
    expect(url).not.toContain('test-invite');
    expect(init.headers['X-Review-Token']).toBe('test-invite');
    expect(JSON.parse(init.body)).toEqual({ rating: 4, displayName: '', comment: 'Excellent guide.', topics: ['Friendly guide'], photos: [] });
  });
  it('requires a reason before moderating a report', async () => {
    const item = { id: 'review', product: { productCode: 'Walk' }, tenant: { name: 'Hills' }, rating: 4,
      reviewedAt: '2026-12-10', reportReason: 'Check this comment', status: 'PUBLISHED' };
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce([]).mockResolvedValueOnce([item]).mockResolvedValueOnce({}).mockResolvedValue([]);
    render(<AdminGuestReviews />);
    await screen.findByText('No pending reviews here.');
    fireEvent.click(screen.getByRole('button', { name: 'Reported' }));
    const signal = vi.spyOn(Storage.prototype, 'setItem');
    const hide = await screen.findByRole('button', { name: 'Hide review' });
    expect(hide).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for decision'), { target: { value: 'Guest asked for removal' } });
    fireEvent.click(hide);
    expect(await screen.findByRole('status')).toHaveTextContent('Review hidden');
    expect(signal).toHaveBeenCalledWith('voya:review-moderated', expect.stringMatching(/^\d+$/));
    expect(request).toHaveBeenCalledWith('/admin/guest-reviews/review', { method: 'PATCH', body: JSON.stringify({ status: 'HIDDEN', reason: 'Guest asked for removal' }) });
  });
  it('shows public reviews and replies only when supplied', () => {
    const { rerender, container } = render(<GuestFeedback reviews={[]} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<GuestFeedback reviews={[{ rating: 5, reviewedAt: '2026-12-10', comment: 'Nice', vendorReply: 'Thank you' }]} />);
    fireEvent.click(screen.getByText(/Verified guest reviews/));
    expect(screen.getByText('Thank you')).toBeVisible();
  });
});
