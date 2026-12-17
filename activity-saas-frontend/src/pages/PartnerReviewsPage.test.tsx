import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { useReviewRevision } from '../useReviewRevision';
import { PartnerReviewsPage } from './PartnerReviewsPage';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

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
  it('refreshes both counters, ratings and cards on approval and hiding without discarding drafts', async () => {
    let published = false;
    function Inbox() {
      const revision = useReviewRevision(true, 'east');
      return <PartnerReviewsPage readOnly={false} reviewRevision={revision} />;
    }
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/vendor/reviews/revision') return { revision: published ? '10:8:2' : '9:8:1' } as never;
      if (path === '/vendor/report-capabilities') return { canReply: true } as never;
      if (path === '/vendor/reviews/summary') return (published
        ? { ...stats, total: 10, unanswered: 2, count: 4, average: 4.5, distribution: [0, 0, 0, 2, 2] }
        : stats) as never;
      if (path === '/vendor/reviews?pending=true') return (published
        ? [{ ...review, id: 'new', reviewerName: 'Ali', rating: 5 }, review] : [review]) as never;
      throw new Error(path);
    });
    vi.useFakeTimers();
    const { unmount } = render(<Inbox />);
    await act(async () => {});
    const draft = screen.getByLabelText('Reply to Maya');
    fireEvent.change(draft, { target: { value: 'In progress' } });
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(request.mock.calls.filter(([path]) => path === '/vendor/reviews/summary')).toHaveLength(1);
    published = true;
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'voya:review-moderated' })); });
    expect(screen.getByRole('button', { name: 'Needs reply 2' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'All 10' })).toBeVisible();
    expect(screen.getByText('Ali')).toBeVisible();
    expect(screen.getByText(/4\.5/)).toBeVisible();
    expect(screen.getByRole('meter', { name: '5 star reviews' })).toHaveAttribute('aria-valuenow', '2');
    expect(screen.getByLabelText('Reply to Maya')).toHaveValue('In progress');
    published = false;
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(screen.queryByText('Ali')).toBeNull();
    expect(screen.getByRole('button', { name: 'Needs reply 1' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'All 9' })).toBeVisible();
    unmount();
    request.mockClear();
    await vi.advanceTimersByTimeAsync(30000);
    window.dispatchEvent(new Event('focus'));
    expect(request).not.toHaveBeenCalled();
  });

  it('checks again when a hidden tab returns and ignores a stale outlet response', async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    let finish!: (value: { revision: string }) => void;
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce({ revision: 'east' })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ revision: 'west' })
      .mockResolvedValue({ revision: 'west-updated' });
    const { result, rerender } = renderHook((outlet: string) => useReviewRevision(true, outlet), { initialProps: 'east' });
    await act(async () => {});
    hidden.mockReturnValue(true);
    await act(() => vi.advanceTimersByTimeAsync(30000));
    expect(request).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(request).toHaveBeenCalledTimes(2);
    rerender('west');
    await act(async () => { finish({ revision: 'east-updated' }); });
    expect(result.current).toBe(0);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(result.current).toBe(1);
  });

  it('separates full counts from recent ratings, keeps drafts across filters and loads older reviews', async () => {
    mockReviews();
    const { rerender } = render(<PartnerReviewsPage readOnly={false} />);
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
    rerender(<PartnerReviewsPage readOnly={false} reviewRevision={1} />);
    await waitFor(() => expect(api.request).toHaveBeenCalledWith('/vendor/reviews?pending=false&offset=2', expect.objectContaining({ cache: 'no-store' })));
    expect(screen.getByText('Jay')).toBeVisible();
    expect(screen.getByLabelText('Reply to Maya')).toHaveValue('Thanks!');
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
