import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { PartnerReviewsPage } from './PartnerReviewsPage';

afterEach(() => { vi.restoreAllMocks(); });

const review = { id: 'r1', reviewerName: 'Maya', productName: 'Tea walk', rating: 4, reviewedAt: '2026-12-07', comment: 'Wonderful!' };
const answered = { ...review, id: 'r2', reviewerName: 'Jo', vendorReply: 'Thank you, Jo!' };
const stats = { total: 9, unanswered: 1, count: 3, average: 4.3333, distribution: [0, 0, 0, 2, 1],
  topics: [{ label: 'Check-in wait', concern: true, count: 2 }] };

function mockReviews(summary: Omit<typeof stats, 'average'> & { average: number | null } = stats, canReply = true) {
  let saved = '';
  return vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path === '/vendor/reviews/summary') return summary as never;
    if (path === '/vendor/report-capabilities') return { canReply } as never;
    if (path === '/vendor/reviews?pending=true') return (summary.unanswered && !saved ? [review] : []) as never;
    if (path === '/vendor/reviews?pending=false') return [{ ...review, vendorReply: saved }, answered] as never;
    if (path === '/vendor/reviews?pending=false&offset=2') return [{ ...answered, id: 'r3', reviewerName: 'Jay' }] as never;
    if (path === '/vendor/reviews/r1/reply') {
      saved = JSON.parse(String(options?.body)).vendorReply;
      return { vendorReply: saved } as never;
    }
    throw new Error(path);
  });
}

describe('Reviews', () => {
  it('separates full counts from recent ratings, keeps drafts across filters and loads older reviews', async () => {
    mockReviews();
    render(<PartnerReviewsPage readOnly={false} />);
    const field = await screen.findByLabelText('Reply to Maya');
    expect(screen.getByText(/4\.3/)).toBeVisible();
    expect(screen.getByText('3 reviews · last 90 days')).toBeVisible();
    expect(screen.getByRole('meter', { name: '4 star reviews' })).toHaveAttribute('aria-valuenow', '2');
    expect(screen.getByText('Check-in wait · 2')).toHaveClass('concern');
    expect(screen.getByRole('button', { name: 'Post reply' })).toBeDisabled();
    fireEvent.change(field, { target: { value: 'Thanks!' } });
    fireEvent.click(screen.getByRole('button', { name: 'All 9' }));
    expect(await screen.findByText(/Thank you, Jo!/)).toBeVisible();
    expect(screen.getByLabelText('Reply to Maya')).toHaveValue('Thanks!');
    fireEvent.click(screen.getByRole('button', { name: 'Load more reviews' }));
    expect(await screen.findByText('Jay')).toBeVisible();
  });

  it('updates the queue, badge and saved reply without changing the rating', async () => {
    const request = mockReviews();
    const refresh = vi.fn();
    window.addEventListener('voya:review-replied', refresh, { once: true });
    render(<PartnerReviewsPage readOnly={false} />);
    fireEvent.change(await screen.findByLabelText('Reply to Maya'), { target: { value: '  Thank you!  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post reply' }));
    expect(await screen.findByText(/All caught up/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Needs reply 0' })).toBeVisible();
    expect(refresh).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith('/vendor/reviews/r1/reply', { method: 'PATCH', body: JSON.stringify({ vendorReply: 'Thank you!' }) });
    fireEvent.click(screen.getByRole('button', { name: 'All 9' }));
    await waitFor(() => expect(screen.getByText('Thank you!')).toBeVisible());
    expect(screen.getByText(/4\.3/)).toBeVisible();
  });

  it.each([[true, true], [false, false]])('hides posting controls for readOnly=%s and canReply=%s', async (readOnly, canReply) => {
    mockReviews(stats, canReply);
    render(<PartnerReviewsPage readOnly={readOnly} />);
    expect(await screen.findByText('Maya')).toBeVisible();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('does not invent topics or ratings for an empty outlet', async () => {
    mockReviews({ total: 0, unanswered: 0, count: 0, average: null, distribution: [0, 0, 0, 0, 0], topics: [] });
    render(<PartnerReviewsPage readOnly={false} />);
    expect(await screen.findByText(/No reviews have been received/)).toBeVisible();
    expect(screen.queryByText('What guests mention')).toBeNull();
    expect(screen.getByText(/—/)).toBeVisible();
  });
});
