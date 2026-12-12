import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, Panel } from '../components/Ui';

type Product = { id: string; name: string; productCode: string; vendor: { name: string } };
type Promotion = { id: string; publicCode?: string | null; name: string; productId: string; productName: string; productCode: string; vendorName: string; promotionType: string; discountPercent: number; discountAmount?: number | null; startsAt: string | null; endsAt: string | null; bookings: number; active: boolean; draft?: boolean };
type Coupon = { id: string; publicCode?: string | null; code: string; name: string; discountType: string; discountValue: string | number; startsAt: string; endsAt: string; maxRedemptions?: number | null; redeemedCount: number; bookings: number; status: 'PENDING_APPROVAL' | 'ACTIVE' | 'PAUSED' | 'REJECTED'; createdById: string; approvedById?: string | null; decisionReason?: string | null };
type ProductResponse = { items: Product[] };
const initialCoupon = { code: '', name: '', discountType: 'PERCENT', discountValue: '', startsAt: '', endsAt: '', maxRedemptions: '' };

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
  return offerStatus(row.status === 'ACTIVE' ? 'Live' : 'Paused', row.startsAt, row.endsAt);
}

export default function AdminPromotions({ showVendorPromotions = true, canEditVendorPromotions = true, canProposeCoupon = true, canManageCoupon = true }: { showVendorPromotions?: boolean; canEditVendorPromotions?: boolean; canProposeCoupon?: boolean; canManageCoupon?: boolean } = {}) {
  const [couponFormOpen, setCouponFormOpen] = useState(false);
  const [vendorFormOpen, setVendorFormOpen] = useState(false);
  const [rows, setRows] = useState<Promotion[]>([]); const [products, setProducts] = useState<Product[]>([]); const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [productId, setProductId] = useState(''); const [name, setName] = useState(''); const [discount, setDiscount] = useState(''); const [startsAt, setStartsAt] = useState(''); const [endsAt, setEndsAt] = useState('');
  const [coupon, setCoupon] = useState(initialCoupon); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [loading, setLoading] = useState(true);
  const updateCoupon = (field: keyof typeof initialCoupon, value: string) => setCoupon((current) => ({ ...current, [field]: value }));
  async function load() { setLoading(true); setError(''); try { const [nextRows, nextProducts, nextCoupons] = await Promise.all([showVendorPromotions ? api.request<Promotion[]>('/admin/promotions') : Promise.resolve([]), showVendorPromotions && canEditVendorPromotions ? api.request<ProductResponse>('/admin/products?limit=100') : Promise.resolve({ items: [] }), api.request<Coupon[]>('/admin/platform-coupons')]); setRows(nextRows); setProducts(nextProducts.items); setCoupons(nextCoupons); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setLoading(false); } }
  useEffect(() => { void load(); }, []);
  async function createPromotion() { setBusy(true); setError(''); try { await api.request('/admin/promotions', { method: 'POST', body: JSON.stringify({ productId, name, promotionType: 'PERCENTAGE_OFF', discountPercent: Number(discount), startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString(), validWeekdays: [] }) }); setName(''); setDiscount(''); setStartsAt(''); setEndsAt(''); setVendorFormOpen(false); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function createCoupon() { setBusy(true); setError(''); try { await api.request('/admin/platform-coupons', { method: 'POST', body: JSON.stringify({ ...coupon, code: coupon.code.trim().toUpperCase(), maxRedemptions: coupon.maxRedemptions ? Number(coupon.maxRedemptions) : undefined, startsAt: new Date(coupon.startsAt).toISOString(), endsAt: new Date(coupon.endsAt).toISOString() }) }); setCoupon(initialCoupon); setCouponFormOpen(false); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function setCouponStatus(row: Coupon, status: 'ACTIVE' | 'PAUSED') { setBusy(true); setError(''); try { await api.request(`/admin/platform-coupons/${row.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function toggle(row: Promotion) { setBusy(true); setError(''); try { await api.request(`/admin/promotions/${row.id}`, { method: 'PATCH', body: JSON.stringify({ active: !row.active }) }); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  return <div className="admin-products-page">
    <div className="admin-hero">
      <div><h2>Promotions</h2><p className="muted">Coupons Voya funds, and promotions vendors run on their own products.</p></div>
      {canProposeCoupon && <button className="btn primary" aria-expanded={couponFormOpen} onClick={() => setCouponFormOpen(!couponFormOpen)}>{couponFormOpen ? 'Close coupon form' : '+ New coupon'}</button>}
    </div>
    {error && <ErrorBox error={error} />}
    <Panel title="Voya coupons">{canProposeCoupon && couponFormOpen && <><p className="muted">A different Super Admin reviews this coupon in the Work queue.</p><div className="form-grid five">
      <label className="field"><span>Public code</span><input value={coupon.code} onChange={(e) => updateCoupon('code', e.target.value.toUpperCase())} placeholder="GOAFEST" /></label><label className="field"><span>Name</span><input value={coupon.name} onChange={(e) => updateCoupon('name', e.target.value)} placeholder="Goa festival offer" /></label><label className="field"><span>Discount</span><div className="row"><select aria-label="Discount type" value={coupon.discountType} onChange={(e) => updateCoupon('discountType', e.target.value)}><option value="PERCENT">%</option><option value="FIXED">₹</option></select><input aria-label="Discount value" inputMode="decimal" value={coupon.discountValue} onChange={(e) => updateCoupon('discountValue', e.target.value)} /></div></label><label className="field"><span>Starts</span><input type="date" value={coupon.startsAt} onChange={(e) => updateCoupon('startsAt', e.target.value)} /></label><label className="field"><span>Ends</span><input type="date" value={coupon.endsAt} onChange={(e) => updateCoupon('endsAt', e.target.value)} /></label><label className="field"><span>Max redemptions</span><input type="number" min="1" value={coupon.maxRedemptions} onChange={(e) => updateCoupon('maxRedemptions', e.target.value)} /></label><button className="btn primary" disabled={busy || !coupon.code.trim() || !coupon.name.trim() || !coupon.discountValue || !coupon.startsAt || !coupon.endsAt} onClick={() => void createCoupon()}>Create for approval</button>
    </div></>}{loading ? <Loading /> : <div className="table-wrap"><table><thead><tr><th>Code</th><th>Offer</th><th>Funded by</th><th>Valid</th><th>Redemptions</th><th>Status</th><th /></tr></thead><tbody>{coupons.map((row) => <tr key={row.id}><td><b className="mono">{row.code}</b><small>{row.name}</small>{row.publicCode && <button className="btn small" aria-label={`Copy ${row.publicCode}`} onClick={() => void navigator.clipboard.writeText(row.publicCode!)}>{row.publicCode} · Copy</button>}</td><td>{row.discountType === 'FIXED' ? `₹${row.discountValue}` : `${row.discountValue}% off`}</td><td>Voya</td><td>{new Date(row.startsAt).toLocaleDateString()} – {new Date(row.endsAt).toLocaleDateString()}</td><td>{row.redeemedCount}{row.maxRedemptions ? ` / ${row.maxRedemptions}` : ''}</td><td><Badge value={couponStatus(row)} /></td><td className="status-actions">{row.status === 'PENDING_APPROVAL' && <a className="btn small" href={import.meta.env.BASE_URL + 'admin/approvals?type=PLATFORM_COUPON'}>Open Work Queue</a>}{canManageCoupon && couponStatus(row) !== 'Ended' && row.status === 'ACTIVE' && <button className="btn small" disabled={busy} onClick={() => void setCouponStatus(row, 'PAUSED')}>Pause</button>}{canManageCoupon && couponStatus(row) !== 'Ended' && row.status === 'PAUSED' && <button className="btn small" disabled={busy} onClick={() => void setCouponStatus(row, 'ACTIVE')}>Resume</button>}</td></tr>)}</tbody></table>{!coupons.length && <div className="empty">No platform coupons found.</div>}</div>}</Panel>
    {showVendorPromotions && <Panel title="Vendor promotions" action={canEditVendorPromotions && <button className="btn small" aria-expanded={vendorFormOpen} onClick={() => setVendorFormOpen(!vendorFormOpen)}>{vendorFormOpen ? 'Close promotion form' : '+ New vendor promotion'}</button>}>
      {vendorFormOpen && canEditVendorPromotions && <div className="form-grid five"><label className="field"><span>Product</span><select aria-label="Product" value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">Select product</option>{products.map((item) => <option key={item.id} value={item.id}>{item.vendor.name} · {item.name || item.productCode}</option>)}</select></label><label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} /></label><label className="field"><span>Discount %</span><input type="number" min="1" max="100" value={discount} onChange={(e) => setDiscount(e.target.value)} /></label><label className="field"><span>Starts</span><input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></label><label className="field"><span>Ends</span><input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></label><button className="btn primary" disabled={busy || !productId || !name.trim() || !discount || !startsAt || !endsAt} onClick={() => void createPromotion()}>Create</button></div>}{loading ? <Loading /> : <div className="table-wrap"><table><thead><tr><th>Promotion</th><th>Vendor</th><th>Discount</th><th>Valid</th><th>Bookings</th><th>Status</th><th /></tr></thead>
        <tbody>{rows.map((row) => {
          const status = offerStatus(row.draft ? 'Draft' : row.active ? 'Live' : 'Paused', row.startsAt, row.endsAt);
          return <tr key={row.id}>
            <td><b>{row.name}</b><small>{row.productName} · {row.productCode}</small>
              {row.publicCode && <button className="btn small" aria-label={`Copy ${row.publicCode}`} onClick={() => void navigator.clipboard.writeText(row.publicCode!)}>{row.publicCode} · Copy</button>}
            </td>
            <td>{row.vendorName}</td><td>{row.promotionType === 'FLAT_OFF' ? `₹${row.discountAmount}` : `${row.discountPercent}% off`}</td>
            <td>{row.startsAt && row.endsAt ? `${new Date(row.startsAt).toLocaleDateString()} – ${new Date(row.endsAt).toLocaleDateString()}` : 'Dates not set'}</td>
            <td>{row.bookings}</td><td><Badge value={status} /></td>
            <td>{canEditVendorPromotions && !row.draft && status !== 'Ended' && <button className="btn small" disabled={busy} onClick={() => void toggle(row)}>{row.active ? 'Pause' : 'Resume'}</button>}</td>
          </tr>;
        })}</tbody></table>{!rows.length && <div className="empty">No vendor promotions found.</div>}</div>}</Panel>}
  </div>;
}
