import { useEffect, useState } from 'react';
import { api, type ProductListingResponse } from '../api';
import { ErrorBox, Loading, Panel } from '../components/Ui';
import VendorCalendarV2 from '../components/product-wizard/VendorCalendarV2';
import Inventory from './Inventory';
import PartnerSupport from './PartnerSupport';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
export type VendorReview = {
  verified?: boolean; reported?: boolean; photos?: string[]; topics?: string[];
  id: string; reviewerName?: string | null; rating: number; title?: string | null; comment?: string | null;
  reviewedAt: string; vendorReply?: string | null; productName: string; source: string;
};

export { PartnerReviewsPage } from './PartnerReviewsPage';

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
