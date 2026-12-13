import { SharedDatePicker } from '../components/SharedDatePicker';
import { DateTimePicker } from '../components/DateTimePicker';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { Badge, ErrorBox, Loading, Panel } from '../components/Ui';
import AdminCouponRedemptions from './AdminCouponRedemptions';

type Product = { id: string; name: string; productCode: string; vendor: { name: string } };
type Promotion = {
  id: string; publicCode?: string | null; name: string; productId: string; productName: string; productCode: string;
  vendorName: string; promotionType: string; discountPercent: number; discountAmount?: number | null;
  conditionValue?: number | null; validWeekdays?: string[]; startsAt: string | null; endsAt: string | null;
  bookingStartsAt?: string | null; bookingEndsAt?: string | null; bookings: number; active: boolean; draft?: boolean;
  adminPauseReason?: string | null;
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
type ProductResponse = { items: Product[] };
const initialCoupon = {
  code: '', name: '', discountType: 'PERCENT', discountValue: '', discountCap: '',
  minimumOrder: '', budgetAmount: '', firstBookingOnly: false,
  always: false, startsAt: '', endsAt: '', maxRedemptions: '',
};
const couponMoney = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0 });
const couponMoneyWithPaise = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });
const couponDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const weekdayNames: Record<string, string> = { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun' };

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
  const discount = row.promotionType === 'FLAT_OFF' ? couponMoney.format(row.discountAmount ?? 0) + ' off' : `${row.discountPercent}% off`;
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

export default function AdminPromotions({ showVendorPromotions = true, canEditVendorPromotions = true, canProposeCoupon = true, canManageCoupon = true, canOpenCouponQueue = true, currentUserId = '' }: {
  showVendorPromotions?: boolean; canEditVendorPromotions?: boolean; canProposeCoupon?: boolean; canManageCoupon?: boolean; canOpenCouponQueue?: boolean; currentUserId?: string;
} = {}) {
  const [couponFormOpen, setCouponFormOpen] = useState(false);
  const [vendorFormOpen, setVendorFormOpen] = useState(false);
  const [rows, setRows] = useState<Promotion[]>([]); const [products, setProducts] = useState<Product[]>([]); const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [productId, setProductId] = useState(''); const [name, setName] = useState(''); const [discount, setDiscount] = useState(''); const [startsAt, setStartsAt] = useState(''); const [endsAt, setEndsAt] = useState('');
  const [coupon, setCoupon] = useState(initialCoupon); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true);
  const [pauseTarget, setPauseTarget] = useState<Promotion>();
  const [pauseReason, setPauseReason] = useState('');
  const [pauseError, setPauseError] = useState('');
  const [notice, setNotice] = useState('');
  const [couponLedger, setCouponLedger] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('couponId');
    return id ? { id, recordId: params.get('redemptionId') } : null;
  });
  const ledgerCoupon = coupons.find(row => row.id === couponLedger?.id);
  const pauseDialog = useRef<HTMLDialogElement>(null);
  const updateCoupon = <K extends keyof typeof initialCoupon,>(field: K, value: (typeof initialCoupon)[K]) =>
    setCoupon(current => ({ ...current, [field]: value }));
  async function load() { setLoading(true); setError(''); try { const [nextRows, nextProducts, nextCoupons] = await Promise.all([showVendorPromotions ? api.request<Promotion[]>('/admin/promotions') : Promise.resolve([]), showVendorPromotions && canEditVendorPromotions ? api.request<ProductResponse>('/admin/products?limit=100') : Promise.resolve({ items: [] }), api.request<Coupon[]>('/admin/platform-coupons')]); setRows(nextRows); setProducts(nextProducts.items); setCoupons(nextCoupons); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setLoading(false); } }
  useEffect(() => { void load(); }, []);
  async function createPromotion() { setBusy(true); setError(''); try { await api.request('/admin/promotions', { method: 'POST', body: JSON.stringify({ productId, name, promotionType: 'PERCENTAGE_OFF', discountPercent: Number(discount), startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), validWeekdays: [] }) }); setName(''); setDiscount(''); setStartsAt(''); setEndsAt(''); setVendorFormOpen(false); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function createCoupon(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { always, startsAt, endsAt, maxRedemptions, discountCap, minimumOrder, ...terms } = coupon;
      await api.request('/admin/platform-coupons', { method: 'POST', body: JSON.stringify({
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
    setNotice('');
    try {
      await api.request(`/admin/promotions/${row.id}`, { method: 'PATCH', body: JSON.stringify({ active, reason }) });
      pauseDialog.current?.close();
      setNotice(active ? 'Promotion resumed.' : 'Promotion paused. The vendor can see your reason in their portal.');
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (active) setError(message);
      else setPauseError(message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="admin-products-page">
    <div className="admin-hero">
      <div><h2>Promotions</h2><p className="muted">{showVendorPromotions ? 'Coupons Voya funds, and promotions vendors run on their own products.' : 'Coupons funded by Voya.'}</p></div>
      {canProposeCoupon && <button className="btn primary" aria-expanded={couponFormOpen} onClick={() => setCouponFormOpen(!couponFormOpen)}>{couponFormOpen ? 'Close coupon form' : '+ New coupon'}</button>}
    </div>
    {error && <div role="alert"><ErrorBox error={error} /></div>}
    {notice && <div className="alert success" role="status">{notice}</div>}
    <Panel title="Voya coupons">
      {canProposeCoupon && couponFormOpen && <>
        <p className="muted">A different Super Admin reviews this coupon in the Work queue.</p>
        <form className="form-grid three" onSubmit={event => void createCoupon(event)}>
          <label className="field"><span>Public code</span><input required minLength={3} maxLength={40}
            value={coupon.code} onChange={event => updateCoupon('code', event.target.value.toUpperCase())} placeholder="GOAFEST" /></label>
          <label className="field"><span>Name</span><input required minLength={2} maxLength={160}
            value={coupon.name} onChange={event => updateCoupon('name', event.target.value)} placeholder="Goa festival offer" /></label>
          <label className="field"><span>Discount type</span><select value={coupon.discountType} onChange={event => updateCoupon('discountType', event.target.value)}>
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
        <table><thead><tr><th>Code</th><th>Offer</th><th>Channels</th><th>Valid</th><th>Budget used</th><th>Status</th><th /></tr></thead>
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
              <td className="admin-coupon-budget">{row.budgetUsed == null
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
              </td>
              <td className="status-actions">
                {['ACTIVE', 'PAUSED'].includes(row.status) && <button className="btn small" type="button"
                  aria-label={`Redemptions for ${row.code}`} onClick={() => setCouponLedger({ id: row.id, recordId: null })}>
                  Redemptions{Boolean(row.pendingRedemptions) && ` (${row.pendingRedemptions} to review)`}
                </button>}
                {canOpenCouponQueue && row.status === 'PENDING_APPROVAL' && <a className="btn small"
                  href={import.meta.env.BASE_URL + 'admin/approvals?' + new URLSearchParams({ type: 'PLATFORM_COUPON', couponReview: row.id })}>Review coupon</a>}
                {canManageCoupon && status !== 'Ended' && row.status === 'ACTIVE' && <button className="btn small" disabled={busy} onClick={() => void setCouponStatus(row, 'PAUSED')}>Pause</button>}
                {canManageCoupon && status !== 'Ended' && row.status === 'PAUSED' && <button className="btn small" disabled={busy || Boolean(limit)} onClick={() => void setCouponStatus(row, 'ACTIVE')}>Resume</button>}
              </td>
            </tr>;
          })}</tbody>
        </table>
        {!coupons.length && <div className="empty">No platform coupons found.</div>}
      </div>}
    </Panel>
    {ledgerCoupon && <AdminCouponRedemptions key={ledgerCoupon.id} coupon={ledgerCoupon} initialRecordId={couponLedger?.recordId}
      canReport={canProposeCoupon} canReview={canManageCoupon} currentUserId={currentUserId}
      onClose={() => setCouponLedger(null)} refreshCoupons={async () => setCoupons(await api.request<Coupon[]>('/admin/platform-coupons'))} />}
    {showVendorPromotions && <Panel title="Vendor promotions" action={canEditVendorPromotions && <button className="btn small" aria-expanded={vendorFormOpen} onClick={() => setVendorFormOpen(!vendorFormOpen)}>{vendorFormOpen ? 'Close promotion form' : '+ New vendor promotion'}</button>}>
      {vendorFormOpen && canEditVendorPromotions && <div className="form-grid five"><label className="field"><span>Product</span><select aria-label="Product" value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">Select product</option>{products.map((item) => <option key={item.id} value={item.id}>{item.vendor.name} · {item.name || item.productCode}</option>)}</select></label><label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} /></label><label className="field"><span>Discount %</span><input type="number" min="1" max="100" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label><DateTimePicker label="Starts" required value={startsAt} onChange={setStartsAt} /><DateTimePicker label="Ends" required value={endsAt} onChange={setEndsAt} /><button className="btn primary" disabled={busy || !productId || !name.trim() || !discount || !startsAt || !endsAt} onClick={() => void createPromotion()}>Create</button></div>}{loading ? <Loading /> : <div className="table-wrap"><table><thead><tr><th>Promotion</th><th>Vendor</th><th>Discount</th><th>Valid</th><th>Bookings</th><th>Status</th><th /></tr></thead>
        <tbody>{rows.map((row) => {
          const status = offerStatus(row.draft ? 'Draft' : row.active ? 'Live' : row.adminPauseReason ? 'Paused by Voya' : 'Paused', row.bookingStartsAt ?? null, row.endsAt);
          const displayStatus = status !== 'Draft' && row.bookingEndsAt && Date.parse(row.bookingEndsAt) < Date.now() ? 'Ended' : status;
          return <tr key={row.id}>
            <td><b>{row.name}</b><small>{row.productName} · {row.productCode}</small>
              {row.publicCode && <button className="btn small" aria-label={`Copy ${row.publicCode}`} onClick={() => void navigator.clipboard.writeText(row.publicCode!)}>{row.publicCode} · Copy</button>}
            </td>
            <td>{row.vendorName}</td><td>{vendorDiscount(row)}</td>
            <td>{row.startsAt && row.endsAt ? `${couponDate.format(new Date(row.startsAt))} – ${couponDate.format(new Date(row.endsAt))}` : 'Dates not set'}</td>
            <td>{row.bookings}</td><td><Badge value={displayStatus} />{row.adminPauseReason && <small>{row.adminPauseReason}</small>}</td>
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
