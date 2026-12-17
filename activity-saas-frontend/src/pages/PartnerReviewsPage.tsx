import { GuestExtras } from './GuestFeedback';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from '../components/Ui';
import type { VendorReview } from './PartnerVendorScreens';
import './partner-reviews.css';

type Summary = {
  total: number;
  unanswered: number;
  count: number;
  average: number | null;
  distribution: number[];
  topics: { label: string; count: number; concern: boolean }[];
};

const reviewDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function RatingSummary({ summary }: { summary: Summary }) {
  const { average, count, distribution, topics } = summary;
  return <section className="panel review-summary" aria-label="Rating summary">
    <h2>Rating summary</h2>
    <div className="partner-review-average"><span className="partner-review-rating" aria-hidden="true">★</span> {average?.toFixed(1) ?? '—'}</div>
    <div className="review-period">{count} {count === 1 ? 'review' : 'reviews'} · last 90 days</div>
    <div className="partner-review-distribution">
      {[5, 4, 3, 2, 1].map(stars => {
        const value = distribution[stars - 1];
        return <div className="partner-rating-row" key={stars}>
          <span>{stars}★</span>
          <div className="review-track" role="meter" aria-label={stars + ' star reviews'}
            aria-valuemin={0} aria-valuemax={count || 1} aria-valuenow={value} aria-valuetext={value + ' of ' + count}>
            <div style={{ width: (count ? value / count * 100 : 0) + '%' }} />
          </div>
          <span>{value}</span>
        </div>;
      })}
    </div>
    {topics.length > 0 && <>
      <h2>What guests mention</h2>
      <ul className="review-topics">
        {topics.map(topic => <li key={topic.label} className={topic.concern ? 'concern' : ''}>
          {topic.label} · {topic.count}
        </li>)}
      </ul>
    </>}
  </section>;
}

export function PartnerReviewsPage({ readOnly, reviewRevision = 0 }: { readOnly: boolean; reviewRevision?: number }) {
  const [summary, setSummary] = useState<Summary>();
  const [reviews, setReviews] = useState<VendorReview[]>();
  const [canReply, setCanReply] = useState(false);
  const [pending, setPending] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [retry, setRetry] = useState(0);

  const pages = useRef(1);
  const loaded = useRef('');

  useEffect(() => {
    let active = true;
    api.request<{ canReply: boolean }>('/vendor/report-capabilities')
      .then(access => { if (active) setCanReply(access.canReply); })
      .catch(cause => { if (active) setError((cause as Error).message); });
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    // Wait for local writes and pagination so a stale read cannot undo them.
    const key = [pending, retry, reviewRevision].join(':');
    if (busy || loaded.current === key) return;
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: 'no-store' } as const;
    async function readPages() {
      const path = '/vendor/reviews?pending=' + pending;
      const rows = await api.request<VendorReview[]>(path, options);
      // A new review shifts every offset. Rebuild the pages already opened.
      for (let i = 1; i < pages.current; i++) {
        const next = await api.request<VendorReview[]>(path + '&offset=' + rows.length, options);
        if (!next.length) break;
        rows.push(...next);
      }
      return rows;
    }
    Promise.all([api.request<Summary>('/vendor/reviews/summary', options), readPages()])
      .then(([stats, rows]) => {
        if (controller.signal.aborted) return;
        loaded.current = key;
        setRefreshError('');
        setSummary(stats);
        setReviews(rows);
      })
      .catch(cause => { if (!controller.signal.aborted) setRefreshError((cause as Error).message); });
    return () => controller.abort();
  }, [pending, retry, reviewRevision, busy]);

  function filter(next: boolean) {
    if (next === pending || busy) return;
    pages.current = 1;
    loaded.current = '';
    setReviews(undefined);
    setNotice('');
    setError('');
    setPending(next);
  }

  async function loadMore() {
    if (!reviews || busy) return;
    setBusy('more');
    setError('');
    try {
      const rows = await api.request<VendorReview[]>('/vendor/reviews?pending=' + pending + '&offset=' + reviews.length);
      pages.current += 1;
      setReviews([...reviews, ...rows]);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(''); }
  }

  async function report(id: string, reason: string) {
    if (readOnly || !canReply || !reason.trim() || busy) return;
    setBusy(id); setError(''); setNotice('');
    try {
      await api.request('/vendor/reviews/' + encodeURIComponent(id) + '/report', {
        method: 'POST', body: JSON.stringify({ reason: reason.trim() }),
      });
      setReviews(rows => rows?.map(row => row.id === id ? { ...row, reported: true } : row));
      setNotice('Your report was sent to the moderation team.');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(''); }
  }

  async function reply(id: string) {
    const vendorReply = drafts[id]?.trim();
    if (readOnly || !canReply || !vendorReply || busy) return;
    setBusy(id); setError(''); setNotice('');
    try {
      const saved = await api.request<{ vendorReply: string }>('/vendor/reviews/' + encodeURIComponent(id) + '/reply', {
        method: 'PATCH', body: JSON.stringify({ vendorReply }),
      });
      setReviews(rows => pending ? rows?.filter(row => row.id !== id)
        : rows?.map(row => row.id === id ? { ...row, vendorReply: saved.vendorReply } : row));
      setSummary(stats => stats && { ...stats, unanswered: Math.max(0, stats.unanswered - 1) });
      setDrafts(previous => ({ ...previous, [id]: '' }));
      setNotice('Your reply was saved.');
      window.dispatchEvent(new Event('voya:review-replied'));
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(''); }
  }

  const remaining = summary && (pending ? summary.unanswered : summary.total);
  return <>
    <header className="partner-page-header"><div><h1>Reviews</h1><p>Reply to every review: guests and agents read your replies.</p></div></header>
    {error && <ErrorBox error={error} />}
    {refreshError && <ErrorBox error={refreshError} />}
    {(refreshError || (error && (!reviews || !summary))) && <button className="btn" onClick={() => { setRefreshError(''); setError(''); setRetry(n => n + 1); }}>Try again</button>}
    {notice && <p className="alert success" role="status">{notice}</p>}
    {!summary && !error && !refreshError && <Loading text="Loading reviews…" />}
    {summary && <div className="partner-page-grid reviews-grid">
      <section className="panel review-list" aria-label="Guest reviews">
        <div className="partner-reference-tabs" role="group" aria-label="Review filter">
          <button type="button" disabled={!!busy} aria-pressed={pending} onClick={() => filter(true)}>Needs reply <small>{summary.unanswered}</small></button>
          <button type="button" disabled={!!busy} aria-pressed={!pending} onClick={() => filter(false)}>All <small>{summary.total}</small></button>
        </div>
        {!reviews && !error && !refreshError && <Loading text="Loading reviews…" />}
        {reviews && !reviews.length && !remaining && <p className="empty">{pending && summary.total ? 'All caught up. No reviews waiting for a reply.' : 'No reviews have been received yet.'}</p>}
        {reviews?.map(review => {
          const stars = Math.max(0, Math.min(5, Math.round(review.rating)));
          const reviewer = review.reviewerName || 'Traveller';
          return <article key={review.id} className="partner-review-entry">
            <header>
              <span className="partner-review-rating" role="img" aria-label={review.rating + ' out of 5'}>{'★'.repeat(stars) + '☆'.repeat(5 - stars)}</span>
              <b>{reviewer}</b>
              {review.verified && <span className="gr-verified">✓ Verified booking</span>}
              <small>{review.productName} · <time dateTime={review.reviewedAt}>{reviewDate.format(new Date(review.reviewedAt))}</time></small>
              {review.reported ? <small>Reported for moderation</small> : !readOnly && canReply &&
                <details className="gr-report"><summary>Report review</summary>
                  <form onSubmit={event => { event.preventDefault(); void report(review.id, String(new FormData(event.currentTarget).get('reason') || '')); }}>
                    <label>Why are you reporting this review?<input name="reason" required maxLength={400} pattern=".*\S.*" /></label>
                    <button className="btn" disabled={!!busy}>Send report</button>
                  </form>
                </details>}
            </header>
            {review.title && <p><strong>{review.title}</strong></p>}
            {review.comment && <p>{review.comment}</p>}
            <GuestExtras item={review} />
            {review.vendorReply ? <div className="partner-review-reply"><b>Your reply:</b> {review.vendorReply}</div> : !readOnly && canReply &&
              <form onSubmit={event => { event.preventDefault(); void reply(review.id); }}>
                <textarea aria-label={'Reply to ' + reviewer} maxLength={2000} rows={2} placeholder="Write a reply… thank them, and say what you'll fix if needed"
                  disabled={busy === review.id} value={drafts[review.id] ?? ''} onChange={event => setDrafts(previous => ({ ...previous, [review.id]: event.target.value }))} />
                <button className="btn primary small" disabled={Boolean(busy) || !drafts[review.id]?.trim()}>{busy === review.id ? 'Saving…' : 'Post reply'}</button>
              </form>}
          </article>;
        })}
        {reviews && reviews.length < (remaining ?? 0) && <button className="btn" disabled={!!busy} onClick={loadMore}>Load more reviews</button>}
      </section>
      <RatingSummary summary={summary} />
    </div>}
  </>;
}
