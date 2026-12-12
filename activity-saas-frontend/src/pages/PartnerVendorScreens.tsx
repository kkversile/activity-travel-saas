import { useEffect, useState } from 'react';
import { api, type ProductListingResponse } from '../api';
import { ErrorBox, Loading, Panel, shortDate } from '../components/Ui';
import VendorCalendarV2 from '../components/product-wizard/VendorCalendarV2';
import Inventory from './Inventory';
import PartnerSupport from './PartnerSupport';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
export type VendorReview = {
  id: string; reviewerName?: string | null; rating: number; title?: string | null; comment?: string | null;
  reviewedAt: string; vendorReply?: string | null; productName: string; source: string;
};

export function PartnerReviewsPage({ readOnly }: { readOnly: boolean }) {
  const [reviews, setReviews] = useState<VendorReview[]>();
  const [canReply, setCanReply] = useState(false);
  const [onlyUnanswered, setOnlyUnanswered] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([
      api.request<VendorReview[]>('/vendor/reviews'),
      api.request<{ canReply: boolean }>('/vendor/report-capabilities'),
    ]).then(([rows, access]) => {
      if (active) { setReviews(rows); setCanReply(access.canReply); }
    }).catch(cause => { if (active) setError((cause as Error).message); });
    return () => { active = false; };
  }, []);
  async function reply(id: string) {
    const vendorReply = drafts[id]?.trim();
    if (readOnly || !canReply || !vendorReply || busy) return;
    setBusy(id); setError(''); setNotice('');
    try {
      const saved = await api.request<{ vendorReply: string }>('/vendor/reviews/' + encodeURIComponent(id) + '/reply', {
        method: 'PATCH', body: JSON.stringify({ vendorReply }),
      });
      setReviews(rows => rows?.map(review => review.id === id ? { ...review, vendorReply: saved.vendorReply } : review));
      setDrafts(previous => ({ ...previous, [id]: '' }));
      setNotice('Your reply was saved.');
      window.dispatchEvent(new Event('voya:review-replied'));
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(''); }
  }
  const unanswered = reviews?.filter(review => !review.vendorReply) ?? [];
  const shown = onlyUnanswered ? unanswered : (reviews ?? []);
  const average = reviews?.length ? (reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length).toFixed(1) : '—';
  return <>
    <header className="partner-page-header"><div><h1>Reviews</h1><p>See what guests say about your products and reply to their reviews.</p></div></header>
    {error && <ErrorBox error={error} />}
    {notice && <p className="alert success" role="status">{notice}</p>}
    {!reviews && !error && <Loading text="Loading reviews…" />}
    {reviews && <div className="partner-page-grid">
      <Panel>
        <div className="partner-reference-tabs" role="group" aria-label="Review filter">
          <button type="button" aria-pressed={onlyUnanswered} onClick={() => setOnlyUnanswered(true)}>Needs reply <small>{unanswered.length}</small></button>
          <button type="button" aria-pressed={!onlyUnanswered} onClick={() => setOnlyUnanswered(false)}>All <small>{reviews.length}</small></button>
        </div>
        {!shown.length && <p className="empty">{onlyUnanswered && reviews.length ? 'All caught up. No reviews waiting for a reply.' : 'No reviews have been received yet.'}</p>}
        {shown.map(review => {
          const stars = Math.max(0, Math.min(5, Math.round(review.rating)));
          return <article key={review.id} className="partner-review-entry">
            <header>
              <span className="partner-review-rating" role="img" aria-label={review.rating + ' out of 5'}>{'★'.repeat(stars) + '☆'.repeat(5 - stars)}</span>
              <b>{review.reviewerName || 'Traveller'}</b>
              <small className="muted">{review.productName} · {shortDate(review.reviewedAt)}</small>
            </header>
            {review.title && <p><strong>{review.title}</strong></p>}
            {review.comment && <p>{review.comment}</p>}
            {review.vendorReply ? <p className="partner-review-reply"><b>Your reply</b> {review.vendorReply}</p> : !readOnly && canReply &&
              <form onSubmit={event => { event.preventDefault(); void reply(review.id); }}>
                <textarea aria-label={'Reply to ' + (review.reviewerName || 'traveller')} maxLength={2000} rows={2} placeholder="Write a public reply…"
                  value={drafts[review.id] ?? ''} onChange={event => setDrafts(previous => ({ ...previous, [review.id]: event.target.value }))} />
                <button className="btn primary small" disabled={Boolean(busy) || !drafts[review.id]?.trim()}>{busy === review.id ? 'Saving…' : 'Post reply'}</button>
              </form>}
          </article>;
        })}
      </Panel>
      <Panel title="Rating summary">
        <strong className="partner-review-average"><span className="partner-review-rating" aria-hidden="true">★</span> {average}</strong>
        <div className="muted">{reviews.length} {reviews.length === 1 ? 'review' : 'reviews'} · current outlet selection</div>
        <div className="partner-review-distribution">
          {[5, 4, 3, 2, 1].map(stars => {
            const count = reviews.filter(review => Math.round(review.rating) === stars).length;
            return <div key={stars} className="partner-rating-row"><span>{stars}★</span><meter aria-label={stars + ' star reviews'} min="0" max={Math.max(1, reviews.length)} value={count} /><span>{count}</span></div>;
          })}
        </div>
      </Panel>
    </div>}
  </>;
}

export function PartnerAvailabilityPage({ readOnly, canEditInventory }: { readOnly: boolean; canEditInventory: boolean }) {
  const [products, setProducts] = useState<ProductListingResponse['items']>();
  const [productId, setProductId] = useState('');
  const [search, setSearch] = useState('');
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ status: 'LIVE', limit: '100', search });
      setError('');
      api.request<ProductListingResponse>('/products/listing?' + params).then(result => {
        if (!active) return;
        setProducts(result.items);
        setProductId(current => result.items.some(product => product.id === current) ? current : result.items[0]?.id || '');
      }).catch(cause => { if (active) setError((cause as Error).message); });
    }, 225);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search]);
  return <>
    <header className="partner-page-header"><div><h1>Availability</h1><p>See available spots, edit slot prices and capacity, or close dates.</p></div>
      <button className="btn" type="button" onClick={() => setAdvanced(open => !open)}>{advanced ? 'Selling calendar' : 'Inventory controls'}</button>
    </header>
    {advanced ? <Inventory /> : <>
      {error && <ErrorBox error={error} />}
      {!products && !error && <Loading text="Loading products…" />}
      {products && <><div className="partner-availability-filters">
        <input type="search" aria-label="Search live products" placeholder="Find a live product…" value={search} onChange={event => setSearch(event.target.value)} />
        <select aria-label="Calendar product" value={productId} disabled={!products.length} onChange={event => setProductId(event.target.value)}>
          {!products.length && <option value="">No live products</option>}
          {products.map(product => <option key={product.id} value={product.id}>{product.experienceName}</option>)}
        </select>
      </div>
      {productId ? <div className="partner-availability-grid"><VendorCalendarV2 key={productId} productId={productId} locked={readOnly || !canEditInventory} standalone /></div>
        : <Panel><p className="empty">{search ? 'No live products match this search.' : 'Publish a product with a schedule to manage its availability.'}</p></Panel>}
      </>}
    </>}
  </>;
}

export function PartnerHelpPage({ canViewAgreement, readOnly }: { canViewAgreement: boolean; readOnly: boolean }) {
  const [manager, setManager] = useState<string | null>(null);
  useEffect(() => {
    if (!canViewAgreement) return;
    let active = true;
    api.request<{ manager: string | null }>('/vendor/agreement').then(value => { if (active) setManager(value.manager); }).catch(() => undefined);
    return () => { active = false; };
  }, [canViewAgreement]);
  return <>
    <header className="partner-page-header"><div><h1>Help &amp; support</h1><p>Find your supply contact and get help with listings, payouts or bookings.</p></div></header>
    <PartnerSupport readOnly={readOnly} />
    <div className="partner-page-grid support-answers">
      <Panel title="Quick answers">
        <details className="partner-help-answer"><summary>When do I get paid?</summary><p>Check the next settlement date and payout status in <a href={base + '/vendor/payouts'}>Payments</a>.</p></details>
        <details className="partner-help-answer"><summary>Where do I see QC feedback?</summary><p>Open a product marked Needs changes in <a href={base + '/vendor/products'}>Products</a> to see the reviewer’s notes.</p></details>
        <details className="partner-help-answer"><summary>Can I change prices for one day?</summary><p>Choose the product, rate plan and date in <a href={base + '/vendor/availability'}>Availability</a>. Edit the selected slot’s price or capacity. To apply peak prices to several dates, use Rates &amp; availability in the product editor.</p></details>
        <details className="partner-help-answer"><summary>A guest didn’t turn up. What do I do?</summary><p>Open the reservation in <a href={base + '/vendor/bookings'}>Bookings</a> and record a no-show when that action is available.</p></details>
      </Panel>
      <Panel title="Your supply manager">
        <p><b>{manager || 'Voya Supply team'}</b></p>
        <p className="muted">Use the contact details provided when your business joined Voya.</p>
        {canViewAgreement && <a href={base + '/vendor/agreement'} className="btn">View agreement</a>}
      </Panel>
    </div>
  </>;
}
