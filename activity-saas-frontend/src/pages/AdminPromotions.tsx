import { SharedDatePicker } from '../components/SharedDatePicker';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { Badge, ErrorBox, Field, Loading, Panel } from '../components/Ui';
import AdminCouponRedemptions from './AdminCouponRedemptions';
import { promotionDates, promotionTypes } from './vendorPromotion';

type Product = { id: string; name: string; productCode: string; publicCode?: string | null; vendor: { name: string } };
type Promotion = {
  id: string; publicCode?: string | null; name: string; productId: string; productName: string; productCode: string;
  vendorName: string; promotionType: string; discountPercent: number; discountAmount?: number | null;
  conditionValue?: number | null; validWeekdays?: string[]; startsAt: string | null; endsAt: string | null;
  bookingStartsAt?: string | null; bookingEndsAt?: string | null; bookings: number; active: boolean; draft?: boolean;
  maxDiscountedBookings?: number | null; bookingLimitReached?: boolean;
  adminPauseReason?: string | null;
  pauseEmail?: { status: 'PENDING' | 'PROCESSING' | 'PROCESSED' | 'FAILED'; accepted: boolean } | null;
};
type Coupon = {
  id: string;
  publicCode?: string | null;
  code: string;
  name: string;
  discountType: 'FIXED' | 'PERCENT';
  discountValue: string | number;
  discountCap: string | null;
  minimumOrder: string | null;
  budgetAmount: string | null;
  budgetUsed: string | null;
  budgetRemaining?: string | null;
  budgetExhausted?: boolean;
  overBudget?: boolean;
  useLimitReached?: boolean;
  budgetNeedsReconciliation?: boolean;
  firstBookingOnly: boolean;
  startsAt: string | null;
  endsAt: string | null;
  maxRedemptions?: number | null;
  redeemedCount: number;
  bookings?: number;
  verifiedSpend?: string;
  verifiedCount?: number;
  redemptionsWithoutAmount?: number;
  pendingRedemptions?: number;
  decisionReason?: string | null;
  status: 'PENDING_APPROVAL' | 'ACTIVE' | 'PAUSED' | 'REJECTED';
};
type ProductResponse = { items: Product[]; pagination: { totalPages: number } };
type CouponSubmission = Pick<Coupon, 'id' | 'code' | 'publicCode'>;
type PromotionNotice = { coupon: CouponSubmission } | { message: string };
const couponReviewHref = (id: string) => import.meta.env.BASE_URL + 'admin/approvals?' +
  new URLSearchParams({ type: 'PLATFORM_COUPON', couponReview: id });
const initialCoupon = {
  code: '', name: '', discountType: 'PERCENT', discountValue: '', discountCap: '',
  minimumOrder: '', budgetAmount: '', firstBookingOnly: false,
  always: false, startsAt: '', endsAt: '', maxRedemptions: '',
};
const couponMoney = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0 });
const couponMoneyWithPaise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });
const couponDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const weekdayNames: Record<string, string> = { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun' };
const conditionLabels: Record<string, string> = {
  EARLY_BIRD: 'Minimum days ahead', LAST_MINUTE: 'Maximum hours before departure', GROUP_DISCOUNT: 'Minimum guests',
};
const initialPromotion = { name: '', type: 'PERCENTAGE_OFF', discount: '', condition: '', startsAt: '', endsAt: '',
  weekdays: [] as string[] };

function formatCouponBudget(value?: string) {
  const amount = Number(value ?? 0);
  return (Number.isInteger(amount) ? couponMoney : couponMoneyWithPaise).format(amount);
}

function vendorDiscount(row: Promotion) {
  const value = row.conditionValue;
  const conditions: Record<string, string> = {
    EARLY_BIRD: `booked ${value}+ days ahead`,
    LAST_MINUTE: `booked within ${value} hours of departure`,
    GROUP_DISCOUNT: `${value}+ guests`,
  };
  const weekdays = row.validWeekdays ?? [];
  const when = weekdays.length === 5 && ['MON', 'TUE', 'WED', 'THU', 'FRI'].every(day => weekdays.includes(day))
    ? 'weekdays' : weekdays.map(day => weekdayNames[day]).filter(Boolean).join(', ');
  const discount = row.promotionType === 'FLAT_OFF' || (row.discountAmount != null && Number(row.discountPercent) === 0) ? couponMoney.format(row.discountAmount ?? 0) + ' off' : `${row.discountPercent}% off`;
  return [discount, value && conditions[row.promotionType], when].filter(Boolean).join(' · ');
}

function offerStatus(state: string, start: string | null, end: string | null) {
  if (state === 'Draft') return state;
  const now = Date.now();
  if (end && Date.parse(end) < now) return 'Ended';
  if (state === 'Live' && start && Date.parse(start) > now) return 'Scheduled';
  return state;
}

function couponStatus(row: Coupon) {
  if (row.status === 'PENDING_APPROVAL') return 'Waiting for approval';
  if (row.status === 'REJECTED') return 'Rejected';
  const state = offerStatus(row.status === 'ACTIVE' ? 'Live' : 'Paused', row.startsAt, row.endsAt);
  return row.status === 'ACTIVE' && state !== 'Ended' ? couponLimit(row) || state : state;
}

function couponLimit(row: Coupon) {
  if (row.overBudget) return 'Over budget';
  if (row.budgetExhausted) return 'Budget reached';
  if (row.useLimitReached) return 'Use limit reached';
  if (row.budgetNeedsReconciliation) return 'Reconcile spend';
  return '';
}

function pauseEmailStatus(result: NonNullable<Promotion['pauseEmail']>) {
  if (result.status === 'FAILED') return result.accepted ? 'Some vendor emails accepted before an error' : 'Vendor email failed';
  if (result.status === 'PROCESSED') return result.accepted ? 'Vendor email accepted by mail server' : 'No vendor email receipt';
  return 'Vendor email pending';
}

function PromotionProductField({ selected, onSelect }: { selected?: Product; onSelect: (product?: Product) => void }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<ProductResponse>();
  const [error, setError] = useState('');
  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ search, page: String(page), limit: '25' });
      api.request<ProductResponse>(`/admin/products?${params}`, { signal: request.signal })
        .then(data => { if (!request.signal.aborted) setResults(data); })
        .catch(error => { if (!request.signal.aborted) setError(error instanceof Error ? error.message : String(error)); });
    }, search ? 250 : 0);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [search, page]);

  function changePage(next: number) {
    setResults(undefined);
    setError('');
    setPage(next);
  }

  const matches = results?.items ?? [];
  const products = selected && !matches.some(product => product.id === selected.id) ? [selected, ...matches] : matches;
  const lastPage = results?.pagination.totalPages ?? 0;
  return <div className="admin-promotion-product">
    <Field label="Find a product">
      <input type="search" value={search} placeholder="Product, vendor or code"
        onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
        onChange={event => { setSearch(event.target.value); changePage(1); }} />
    </Field>
    <Field label="Product">
      <select aria-label="Product" required value={selected?.id ?? ''} onChange={event => onSelect(products.find(product => product.id === event.target.value))}>
        <option value="">Select product</option>
        {products.map(product => <option key={product.id} value={product.id}>
          {product.vendor.name} · {product.name || product.productCode} · {product.publicCode || product.productCode}
        </option>)}
      </select>
    </Field>
    {error ? <ErrorBox error={error} /> : <div className="admin-promotion-product-pages">
      <small role="status">{!results ? 'Loading products…' : !matches.length ? 'No matching products.' : lastPage > 1 ? `Page ${page} of ${lastPage}` : ''}</small>
      {lastPage > 1 && <>
        <button type="button" className="btn small" disabled={page <= 1} onClick={() => changePage(page - 1)}>Previous products</button>
        <button type="button" className="btn small" disabled={page >= lastPage} onClick={() => changePage(page + 1)}>Next products</button>
      </>}
    </div>}
  </div>;
}

function couponLedgerLocation() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('couponId');
  return id ? { id, recordId: params.get('redemptionId') } : null;
}

export default function AdminPromotions({ showVendorPromotions = true, canEditVendorPromotions = true, canProposeCoupon = true, canManageCoupon = true, canOpenCouponQueue = true, currentUserId = '' }: {
  showVendorPromotions?: boolean; canEditVendorPromotions?: boolean; canProposeCoupon?: boolean; canManageCoupon?: boolean; canOpenCouponQueue?: boolean; currentUserId?: string;
} = {}) {
  const [couponFormOpen, setCouponFormOpen] = useState(false);
  const [vendorFormOpen, setVendorFormOpen] = useState(false);
  const [rows, setRows] = useState<Promotion[]>([]); const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [promotion, setPromotion] = useState(initialPromotion);
  const [promotionProduct, setPromotionProduct] = useState<Product>();
  const [coupon, setCoupon] = useState(initialCoupon); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true);
  const [pauseTarget, setPauseTarget] = useState<Promotion>();
  const [pauseReason, setPauseReason] = useState('');
  const [pauseError, setPauseError] = useState('');
  const [notice, setNotice] = useState<PromotionNotice>();
  const [couponLedger, setCouponLedger] = useState(couponLedgerLocation);
  const ledgerCoupon = coupons.find(row => row.id === couponLedger?.id);
  const pauseDialog = useRef<HTMLDialogElement>(null);
  const receipt = useRef<HTMLDivElement>(null);
  const couponStart = useRef<HTMLInputElement>(null);
  const updateCoupon = <K extends keyof typeof initialCoupon,>(field: K, value: (typeof initialCoupon)[K]) =>
    setCoupon(current => ({ ...current, [field]: value }));
  const updatePromotionForm = <K extends keyof typeof initialPromotion,>(field: K, value: (typeof initialPromotion)[K]) =>
    setPromotion(current => ({ ...current, [field]: value }));
  const fixedPromotion = promotion.type === 'FLAT_OFF';
  const conditionLabel = conditionLabels[promotion.type];
  async function load() {
    setLoading(true); setError('');
    try {
      const [nextRows, nextCoupons] = await Promise.all([
        showVendorPromotions ? api.request<Promotion[]>('/admin/promotions') : Promise.resolve([]),
        api.request<Coupon[]>('/admin/platform-coupons'),
      ]);
      setRows(nextRows); setCoupons(nextCoupons);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }
  async function refreshVendorPromotions() {
    setBusy(true);
    setError('');
    try {
      setRows(await api.request<Promotion[]>('/admin/promotions'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    const followLink = () => setCouponLedger(couponLedgerLocation());
    window.addEventListener('popstate', followLink);
    return () => window.removeEventListener('popstate', followLink);
  }, []);

  function openCouponLedger(id: string | null, recordId: string | null = null) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('couponId', id);
    else url.searchParams.delete('couponId');
    if (id && recordId) url.searchParams.set('redemptionId', recordId);
    else url.searchParams.delete('redemptionId');
    window.history.replaceState(window.history.state, '', url);
    setCouponLedger(id ? { id, recordId } : null);
  }

  useEffect(() => {
    if (couponFormOpen) couponStart.current?.focus();
  }, [couponFormOpen]);
  useEffect(() => {
    if (notice && 'coupon' in notice) receipt.current?.focus();
  }, [notice]);
  async function createPromotion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canEditVendorPromotions || !promotionProduct) return;
    const { name, type, discount, condition, startsAt, endsAt, weekdays } = promotion;
    if (!startsAt || !endsAt || endsAt < startsAt) {
      setError('Choose the first and last activity dates in order.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice(undefined);
    try {
      const created = await api.request<{ publicCode: string }>('/admin/promotions', {
        method: 'POST',
        body: JSON.stringify({
          productId: promotionProduct.id, name: name.trim(), promotionType: type,
          discountPercent: fixedPromotion ? undefined : Number(discount),
          discountAmount: fixedPromotion ? Number(discount) : undefined,
          conditionValue: conditionLabel ? Number(condition) : undefined,
          startsAt, endsAt, validWeekdays: weekdays,
        }),
      });
      setNotice({ message: `${name.trim()} (${created.publicCode}) created.` });
      setPromotion(initialPromotion);
      setPromotionProduct(undefined);
      setVendorFormOpen(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function createCoupon(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canProposeCoupon) return;
    if (!coupon.always && (!coupon.startsAt || !coupon.endsAt || coupon.startsAt > coupon.endsAt)) {
      setError('Choose a start and end date in order, or select Always valid.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice(undefined);
    try {
      const { always, startsAt, endsAt, maxRedemptions, discountCap, minimumOrder, ...terms } = coupon;
      const submitted = await api.request<CouponSubmission>('/admin/platform-coupons', { method: 'POST', body: JSON.stringify({
        ...terms,
        code: terms.code.trim().toUpperCase(),
        discountCap: terms.discountType === 'PERCENT' && discountCap ? discountCap : undefined,
        minimumOrder: minimumOrder || undefined,
        maxRedemptions: maxRedemptions ? Number(maxRedemptions) : undefined,
        startsAt: always ? undefined : new Date(startsAt + 'T00:00:00+05:30').toISOString(),
        endsAt: always ? undefined : new Date(endsAt + 'T23:59:59.999+05:30').toISOString(),
      }) });
      setCoupon(initialCoupon);
      setCouponFormOpen(false);
      setNotice({ coupon: submitted });
      window.dispatchEvent(new Event('voya:approvals-changed'));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function setCouponStatus(row: Coupon, status: 'ACTIVE' | 'PAUSED') {
    setBusy(true);
    setError('');
    try {
      await api.request(`/admin/platform-coupons/${row.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) await load();
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  function openPause(row: Promotion) {
    setPauseTarget(row);
    setPauseReason('');
    setPauseError('');
    pauseDialog.current?.showModal();
  }
  async function updatePromotion(row: Promotion, active: boolean, reason?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setPauseError('');
    setNotice(undefined);
    try {
      await api.request(`/admin/promotions/${row.id}`, { method: 'PATCH', body: JSON.stringify({ active, reason }) });
      pauseDialog.current?.close();
      setNotice({ message: active ? 'Promotion resumed.' : 'Promotion paused. The vendor can see your reason in their portal.' });
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (active) setError(message);
      else setPauseError(message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="admin-products-page admin-promotions">
    <div className="admin-hero">
      <div><h2>Promotions</h2><p className="muted">{showVendorPromotions ? 'Coupons Voya funds, and promotions vendors run on their own products.' : 'Coupons funded by Voya.'}</p></div>
      {canProposeCoupon && <button type="button" className="btn primary" aria-expanded={couponFormOpen} disabled={busy}
        onClick={() => setCouponFormOpen(open => !open)}>{couponFormOpen ? 'Close coupon form' : '+ New coupon'}</button>}
    </div>
    {error && <div role="alert"><ErrorBox error={error} /></div>}
    {notice && <div className="alert success coupon-submission-receipt" role="status" ref={receipt} tabIndex={-1}>
      {'coupon' in notice ? <>
        <strong>{notice.coupon.code}</strong>{notice.coupon.publicCode && ` (${notice.coupon.publicCode})`} submitted for approval.
        {canOpenCouponQueue && <> <a href={couponReviewHref(notice.coupon.id)}>View in Work queue</a></>}
      </> : notice.message}
    </div>}
    <Panel title="Voya coupons" className="admin-promotion-panel">
      {canProposeCoupon && couponFormOpen && <>
        <p className="muted">A different Super Admin reviews this coupon in the Work queue.</p>
        <form className="form-grid three" onSubmit={event => void createCoupon(event)}>
          <label className="field"><span>Public code</span><input ref={couponStart} required minLength={3} maxLength={40}
            value={coupon.code} onChange={event => updateCoupon('code', event.target.value.toUpperCase())} placeholder="GOAFEST" /></label>
          <label className="field"><span>Name</span><input required minLength={2} maxLength={160}
            value={coupon.name} onChange={event => updateCoupon('name', event.target.value)} placeholder="Goa festival offer" /></label>
          <label className="field"><span>Discount type</span><select aria-label="Discount type" value={coupon.discountType} onChange={event => updateCoupon('discountType', event.target.value)}>
            <option value="PERCENT">Percent off</option><option value="FIXED">Fixed amount off</option></select></label>
          <label className="field"><span>{coupon.discountType === 'PERCENT' ? 'Discount (%)' : 'Discount (₹)'}</span>
            <input required aria-label="Discount value" type="number" min=".01" step=".01" max={coupon.discountType === 'PERCENT' ? 100 : 9999999999.99}
              value={coupon.discountValue} onChange={event => updateCoupon('discountValue', event.target.value)} /></label>
          {coupon.discountType === 'PERCENT' && <label className="field"><span>Maximum discount (₹)</span>
            <input type="number" min=".01" step=".01" max="9999999999.99" value={coupon.discountCap}
              onChange={event => updateCoupon('discountCap', event.target.value)} /></label>}
          <label className="field"><span>Minimum order (₹)</span><input type="number" min=".01" step=".01" max="9999999999.99"
            value={coupon.minimumOrder} onChange={event => updateCoupon('minimumOrder', event.target.value)} /></label>
          <label className="field"><span>Budget (₹)</span><input required type="number" min=".01" step=".01" max="9999999999.99"
            value={coupon.budgetAmount} onChange={event => updateCoupon('budgetAmount', event.target.value)} /></label>
          <label className="field"><span>Max redemptions</span><input type="number" min="1" max="2147483647"
            value={coupon.maxRedemptions} onChange={event => updateCoupon('maxRedemptions', event.target.value)} /></label>
          <label className="row"><input type="checkbox" checked={coupon.firstBookingOnly}
            onChange={event => updateCoupon('firstBookingOnly', event.target.checked)} /> First booking only</label>
          <label className="row"><input type="checkbox" checked={coupon.always}
            onChange={event => updateCoupon('always', event.target.checked)} /> Always valid</label>
          {!coupon.always && <>
            <label className="field"><span>Starts</span><SharedDatePicker ariaLabel="Starts" placeholder="Starts" required value={coupon.startsAt}
              onChange={nextDate => updateCoupon('startsAt', nextDate)} /></label>
            <label className="field"><span>Ends</span><SharedDatePicker ariaLabel="Ends" placeholder="Ends" required min={coupon.startsAt} value={coupon.endsAt}
              onChange={nextDate => updateCoupon('endsAt', nextDate)} /></label>
          </>}
          <div><button className="btn primary" type="submit" disabled={busy}>Create for approval</button></div>
        </form>
      </>}
      {loading ? <Loading /> : <div className="table-wrap admin-coupon-table">
        <table><thead><tr>
          <th scope="col">Code</th><th scope="col">Offer</th><th scope="col">Channels</th><th scope="col">Valid</th>
          <th scope="col" className="num">Budget used</th><th scope="col">Status</th>
        </tr></thead>
          <tbody>{coupons.map(row => {
            const offer = row.discountType === 'PERCENT' ? row.discountValue + '% off' : couponMoney.format(Number(row.discountValue)) + ' off';
            const cap = row.discountCap != null && 'max ' + couponMoney.format(Number(row.discountCap));
            const minimum = row.minimumOrder != null && 'orders from ' + couponMoney.format(Number(row.minimumOrder));
            const status = couponStatus(row);
            const limit = couponLimit(row);
            return <tr key={row.id}>
              <td><b className="mono">{row.code}</b><small>{row.name}</small>
                {row.publicCode && <button className="btn small" aria-label={`Copy ${row.publicCode}`}
                  onClick={() => void navigator.clipboard.writeText(row.publicCode!)}>{row.publicCode} · Copy</button>}
              </td>
              <td>{[offer, cap, minimum, row.firstBookingOnly && 'first booking'].filter(Boolean).join(' · ')}</td>
              <td>Website &amp; app</td>
              <td>{row.startsAt && row.endsAt ? couponDate.format(new Date(row.startsAt)) + ' – ' + couponDate.format(new Date(row.endsAt)) : 'Always'}</td>
              <td className="admin-coupon-budget num">{row.budgetUsed == null
                ? Number(row.verifiedCount) > 0 ? `${formatCouponBudget(row.verifiedSpend)} verified` : 'Spend unavailable'
                : formatCouponBudget(row.budgetUsed)}
                {row.budgetAmount == null ? <small>Budget not set</small> : ' / ' + formatCouponBudget(row.budgetAmount)}
                {row.budgetRemaining != null && <small>{formatCouponBudget(row.budgetRemaining)} remaining</small>}
                <small>{row.bookings ?? row.redeemedCount}{row.maxRedemptions ? ' / ' + row.maxRedemptions : ''} recorded redemptions</small>
                {Number(row.redemptionsWithoutAmount) > 0 && <small>{row.redemptionsWithoutAmount} without verified spend</small>}
                {limit && status !== limit && <small className="warn">{limit}</small>}
              </td>
              <td>{limit === status ? <span className="badge coupon-limit-status">{status}</span> : <Badge value={status} />}
                {row.status === 'REJECTED' && row.decisionReason && <small>{row.decisionReason}</small>}
                <div className="status-actions promotion-row-actions">
                {['ACTIVE', 'PAUSED'].includes(row.status) && <button className="btn small" type="button"
                  aria-label={`Redemptions for ${row.code}`} onClick={() => openCouponLedger(row.id)}>
                  Redemptions{Boolean(row.pendingRedemptions) && ` (${row.pendingRedemptions} to review)`}
                </button>}
                {canOpenCouponQueue && row.status === 'PENDING_APPROVAL' && <a className="btn small"
                  href={couponReviewHref(row.id)}>Review coupon</a>}
                {canManageCoupon && status !== 'Ended' && row.status === 'ACTIVE' && <button className="btn small" disabled={busy} onClick={() => void setCouponStatus(row, 'PAUSED')}>Pause</button>}
                {canManageCoupon && status !== 'Ended' && row.status === 'PAUSED' && <button className="btn small" disabled={busy || Boolean(limit)} onClick={() => void setCouponStatus(row, 'ACTIVE')}>Resume</button>}
                </div>
              </td>
            </tr>;
          })}</tbody>
        </table>
        {!coupons.length && <div className="empty">No platform coupons found.</div>}
      </div>}
    </Panel>
    {ledgerCoupon && <AdminCouponRedemptions key={ledgerCoupon.id} coupon={ledgerCoupon} recordId={couponLedger?.recordId}
      canReport={canProposeCoupon} canReview={canManageCoupon} currentUserId={currentUserId}
      onRecordChange={recordId => openCouponLedger(ledgerCoupon.id, recordId)}
      onClose={() => openCouponLedger(null)} refreshCoupons={async () => setCoupons(await api.request<Coupon[]>('/admin/platform-coupons'))} />}
    {showVendorPromotions && <Panel title="Vendor promotions" className="admin-promotion-panel" action={<div className="row-actions">
      {rows.some(row => row.pauseEmail) && <button className="btn small" type="button" disabled={busy || loading} onClick={() => void refreshVendorPromotions()}>Refresh vendor email status</button>}
      {canEditVendorPromotions && <button className="btn small" aria-expanded={vendorFormOpen} onClick={() => setVendorFormOpen(!vendorFormOpen)}>{vendorFormOpen ? 'Close promotion form' : '+ New vendor promotion'}</button>}
    </div>}>
      {vendorFormOpen && canEditVendorPromotions && <form className="form-grid four" aria-label="New vendor promotion" onSubmit={event => void createPromotion(event)}>
        <PromotionProductField selected={promotionProduct} onSelect={setPromotionProduct} />
        <label className="field"><span>Name</span><input required value={promotion.name} onChange={e => updatePromotionForm('name', e.target.value)} /></label>
        <label className="field"><span>Promotion type</span><select value={promotion.type} onChange={e =>
          setPromotion(current => ({ ...current, type: e.target.value, condition: '' }))}>
          {promotionTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label className="field"><span>{fixedPromotion ? 'Amount off' : 'Discount %'}</span>
          <input type="number" required min="0.01" max={fixedPromotion ? undefined : 100} step="0.01"
            value={promotion.discount} onChange={e => updatePromotionForm('discount', e.target.value)} />
        </label>
        {conditionLabel && <label className="field"><span>{conditionLabel}</span><input type="number" min={1} step={1} required
          value={promotion.condition} onChange={e => updatePromotionForm('condition', e.target.value)} /></label>}
        <Field label="First activity date"><SharedDatePicker ariaLabel="First activity date" required
          value={promotion.startsAt} onChange={value => updatePromotionForm('startsAt', value)} /></Field>
        <Field label="Last activity date"><SharedDatePicker ariaLabel="Last activity date" required min={promotion.startsAt}
          value={promotion.endsAt} onChange={value => updatePromotionForm('endsAt', value)} /></Field>
        <fieldset className="admin-promotion-weekdays">
          <legend>Activity weekdays (any day if none selected)</legend>
          {Object.entries(weekdayNames).map(([code, label]) => <label key={code}><input type="checkbox" value={code}
            checked={promotion.weekdays.includes(code)} onChange={e => setPromotion(current => ({ ...current,
              weekdays: e.target.checked ? [...current.weekdays, code] : current.weekdays.filter(day => day !== code),
            }))} /> {label}</label>)}
        </fieldset>
        <div><button type="submit" className="btn primary" disabled={busy || !promotionProduct || !promotion.name.trim() || !promotion.startsAt || !promotion.endsAt}>Create promotion</button></div>
      </form>}
      {loading ? <Loading /> : <div className="table-wrap"><table><thead><tr><th scope="col">Promotion</th><th scope="col">Vendor</th><th scope="col">Discount</th><th scope="col" className="num">Bookings</th><th scope="col">Status</th><th scope="col" aria-label="Actions" /></tr></thead>
        <tbody>{rows.map((row) => {
          const status = offerStatus(row.draft ? 'Draft' : row.active ? 'Live' : row.adminPauseReason ? 'Paused by Voya' : 'Paused', row.bookingStartsAt ?? null, row.endsAt);
          const displayStatus = status !== 'Draft' && row.bookingEndsAt && Date.parse(row.bookingEndsAt) < Date.now() ? 'Ended' : status;
          const exhausted = row.active && row.bookingLimitReached && !['Draft', 'Ended'].includes(displayStatus);
          return <tr key={row.id}>
            <td><b>{row.name}</b><small>{row.productName} · {row.productCode}</small>
              {row.publicCode && <button className="btn small" aria-label={`Copy ${row.publicCode}`} onClick={() => void navigator.clipboard.writeText(row.publicCode!)}>{row.publicCode} · Copy</button>}
            </td>
            <td>{row.vendorName}</td><td>{vendorDiscount(row)}
              <small>{promotionDates(row)}</small></td>
            <td className="num">{row.bookings.toLocaleString('en-IN')}
              {row.maxDiscountedBookings != null && <small>Limit {row.maxDiscountedBookings.toLocaleString('en-IN')}</small>}
            </td>
            <td>{exhausted ? <span className="badge promotion-limit-status">Use limit reached</span> : <Badge value={displayStatus} />}
              {row.adminPauseReason && <small>{row.adminPauseReason}</small>}
              {row.pauseEmail && <small>{pauseEmailStatus(row.pauseEmail)}</small>}
            </td>
            <td>{canEditVendorPromotions && !row.draft && displayStatus !== 'Ended' && <button className="btn small" disabled={busy} onClick={() => row.active ? openPause(row) : void updatePromotion(row, true)}>{row.active ? 'Pause' : 'Resume'}</button>}</td>
          </tr>;
        })}</tbody></table>{!rows.length && <div className="empty">No vendor promotions found.</div>}</div>}</Panel>}
    {canEditVendorPromotions && <dialog ref={pauseDialog} className="modal-card admin-vendor-promotion-dialog" aria-labelledby="vendor-promotion-pause-title"
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <h3 id="vendor-promotion-pause-title">Pause vendor promotion</h3>
      <p>{pauseTarget?.name} · {pauseTarget?.vendorName}</p>
      <p className="muted">Voya removes this offer from new quotes. The vendor can see your reason in Promotions.</p>
      {pauseError && <ErrorBox error={pauseError} />}
      <form onSubmit={event => {
        event.preventDefault();
        if (pauseTarget && pauseReason.trim()) void updatePromotion(pauseTarget, false, pauseReason.trim());
      }}>
        <label className="field"><span>Reason for the vendor</span><textarea required maxLength={500} rows={3}
          value={pauseReason} onChange={event => setPauseReason(event.target.value)} autoFocus disabled={busy} /></label>
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => pauseDialog.current?.close()}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !pauseReason.trim()}>Pause promotion</button>
        </div>
      </form>
    </dialog>}
  </div>;
}
