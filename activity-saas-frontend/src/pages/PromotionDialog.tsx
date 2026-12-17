import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { SharedDatePicker } from '../components/SharedDatePicker';
import { shortDate } from '../components/Ui';
import { fixedPromotion, promotionMoney as amount, promotionTypes, type Promotion } from './vendorPromotion';
import './promotion-dialog.css';

export type PromotionSummary = {
  bookings: number; allBookings: number;
  amounts: { currency: string; funded: number; bookings: number }[];
  best: { name: string; bookings: number } | null;
};

export function PromotionResults({ summary }: { summary?: PromotionSummary }) {
  if (!summary) return <p role="status">Promotion totals are unavailable.</p>;
  const { bookings, allBookings, amounts, best } = summary;
  return <section className="promo-results" aria-label="Promotion results for the last 90 days">
    <article><span>Bookings from promotions · 90 days</span><strong>{bookings.toLocaleString('en-IN')}</strong>
      <small>{allBookings ? Math.round(bookings * 100 / allBookings) : 0}% of all bookings</small></article>
    <article><span>Discount you funded</span>
      <strong>{amounts.map(m => amount(m.funded, m.currency)).join(' · ') || '—'}</strong>
      <small>{amounts.length ? 'Average ' + amounts.map(m => amount(m.funded / m.bookings, m.currency)).join(' · ') + ' per booking' : 'No funded bookings yet'}</small></article>
    <article><span>Best performer</span><strong>{best?.name ?? '—'}</strong>
      <small>{best ? best.bookings + (best.bookings === 1 ? ' booking' : ' bookings') : 'No promotion bookings yet'}</small></article>
  </section>;
}

type LiveProduct = { id: string; experienceName: string; currency: string };
type Plan = { id: string; name: string; versions: {
  status: string; effectiveFrom: string; effectiveTo?: string | null;
  travellerPrices: { travellerType: string; amount: string }[];
}[] };
type Quote = {
  standardPrice: string; discountedPrice: string; commission: string; vendorPayable: string;
  standardVendorPayable: string; currency: string; startTime?: string; promotionApplied: boolean;
};
const weekdays = ['MON','TUE','WED','THU','FRI'];
const weekends = ['SAT','SUN'];
const days = [...weekdays, ...weekends];
const presets = { 'All days': [] as string[], Weekdays: weekdays, Weekends: weekends };
const today = () => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date());

function firstDay(start: string, valid: string[]) {
  const date = new Date(start + 'T00:00:00Z');
  for (let i = 0; i < 7; i++) {
    if (!valid.length || valid.includes(days[(date.getUTCDay() + 6) % 7])) return date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return '';
}

function PayoutPreview({ product, start, end, valid, fixed, value, partySize, stacking }: {
  product: LiveProduct; start: string; end: string; valid: string[]; fixed: boolean;
  value: number; partySize: number; stacking: boolean;
}) {
  const [plans, setPlans] = useState<Plan[]>();
  const [result, setResult] = useState<{ input: string; quote?: Quote }>();
  useEffect(() => {
    let current = true;
    api.request<{ options: { ratePlans: Plan[] }[] }>('/products/' + product.id + '/prices-availability')
      .then(data => { if (current) setPlans(data.options.flatMap(o => o.ratePlans)); })
      .catch(() => { if (current) setPlans([]); });
    return () => { current = false; };
  }, [product.id]);
  const from = start || today();
  const sample = plans?.flatMap(plan => plan.versions.flatMap(v => {
    if (v.status !== 'ACTIVE') return [];
    const date = firstDay(v.effectiveFrom.slice(0, 10) > from ? v.effectiveFrom.slice(0, 10) : from, valid);
    if (!date || (end && date > end) || (v.effectiveTo && date >= v.effectiveTo.slice(0, 10))) return [];
    const ticket = v.travellerPrices.find(p => p.travellerType === 'ADULT') || v.travellerPrices[0];
    return [{ plan, date, travellerType: ticket?.travellerType || 'ADULT' }];
  })).sort((a, b) => a.date.localeCompare(b.date))[0];
  const input = sample && value > 0 && (fixed || value <= 100) && Number.isInteger(partySize) && partySize > 0 && partySize <= 99
    ? JSON.stringify({ ratePlanId: sample.plan.id, travellerType: sample.travellerType, serviceDate: sample.date,
      discountType: fixed ? 'FIXED' : 'PERCENT', value, partySize, stackWithPlatform: stacking }) : '';
  useEffect(() => {
    if (!input) return;
    let current = true;
    const timer = window.setTimeout(() => {
      api.request<Quote>('/vendor/promotions/preview', { method: 'POST', body: input })
        .then(quote => { if (current) setResult({ input, quote }); })
        .catch(() => { if (current) setResult({ input }); });
    }, 220);
    return () => { current = false; window.clearTimeout(timer); };
  }, [input]);
  const quote = result?.input === input ? result.quote : undefined;
  const price = (value: string) => amount(Number(value), quote?.currency);
  const shortfall = quote ? Number(quote.vendorPayable) - Number(quote.discountedPrice) : 0;
  return <section className="promo-price" aria-live="polite">
    <b>{product.experienceName}</b>
    {sample && <small>{sample.plan.name} · {shortDate(sample.date)} {quote?.startTime} · {partySize || 1} × {sample.travellerType.toLowerCase()}</small>}
    {!plans ? 'Loading rates…' : !sample ? 'No active rate matches the selected activity dates.'
      : !input ? 'Enter a valid discount and group size for a preview.'
      : result?.input !== input ? 'Calculating checkout preview…'
      : !quote ? 'No checkout quote is available for this ticket and date. Try another date.'
      : <>
        <div><span>Standard price</span><span>{price(quote.standardPrice)}</span></div>
        <div><span>Guests pay with promotion</span><span>{price(quote.discountedPrice)}</span></div>
        <div><span>Voya commission</span><span>{Number(quote.commission) > 0 && '− '}{price(quote.commission)}</span></div>
        <div className="promo-net"><b>You receive</b><b>{price(quote.vendorPayable)}</b></div>
        <small>Without this promotion you receive {price(quote.standardVendorPayable)}. Eligible travel-agent quotes also reflect the discount.</small>
        {shortfall > 0 && <p role="alert">The guest price is {amount(shortfall, quote.currency)} below the quoted payout. Review the discount before publishing.</p>}
        {!quote.promotionApplied && <p role="status">A platform offer applies instead. Enable stacking to include this promotion.</p>}
      </>}
  </section>;
}

type Props = { draft?: Promotion; onClose: () => void; onSaved: () => void };
export function PromotionDialog({ draft, onClose, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [products, setProducts] = useState<LiveProduct[]>();
  const [productError, setProductError] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>(draft ? [draft.productId] : []);
  const [type, setType] = useState(draft?.promotionType || 'PERCENTAGE_OFF');
  const [fixed, setFixed] = useState(!!draft && fixedPromotion(draft));
  const [discount, setDiscount] = useState(draft ? String((fixed ? draft.discountAmount : draft.discountPercent) || '') : '10');
  const [name, setName] = useState(draft?.name || '');
  const [condition, setCondition] = useState(String(draft?.conditionValue ?? ''));
  const [start, setStart] = useState(draft?.startsAt?.slice(0, 10) || '');
  const [end, setEnd] = useState(draft?.endsAt?.slice(0, 10) || '');
  const [bookFrom, setBookFrom] = useState(draft?.bookingStartsAt?.slice(0, 10) || '');
  const [bookUntil, setBookUntil] = useState(draft?.bookingEndsAt?.slice(0, 10) || '');
  const [valid, setValid] = useState(draft?.validWeekdays ?? []);
  const preset = Object.entries(presets).find(([, list]) => list.length === valid.length && list.every(day => valid.includes(day)))?.[0];
  const [custom, setCustom] = useState(!preset);
  const [cap, setCap] = useState(String(draft?.maxDiscountedBookings ?? ''));
  const [stacking, setStacking] = useState(!!draft?.stackWithPlatform);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const windowed = type === 'EARLY_BIRD' || type === 'LAST_MINUTE';
  const conditional = windowed || type === 'GROUP_DISCOUNT';
  const selectedProducts = products?.filter(p => selected.includes(p.id)) ?? [];
  const preview = selectedProducts.find(p => p.id === selected[0]);
  const available = products?.filter(p => p.experienceName.toLowerCase().includes(query.trim().toLowerCase()));
  const missing = !!draft && products && !preview;
  const dayError = custom && !valid.length;
  const dateError = (start && end && end < start) || (windowed && bookFrom && bookUntil && bookUntil < bookFrom);
  const mixed = fixed && selectedProducts.some(p => p.currency !== preview?.currency);
  const disabled = busy || !preview || dayError || !!dateError || mixed;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    let current = true;
    api.request<LiveProduct[]>('/vendor/promotions/products').then(list => { if (current) setProducts(list); })
      .catch(() => { if (current) setProductError(true); });
    return () => { current = false; el.close(); };
  }, []);
  function changeType(next: string) {
    if (next === type) return;
    setType(next);
    setCondition('');
    if (next === 'PERCENTAGE_OFF' || next === 'FLAT_OFF') setFixed(next === 'FLAT_OFF');
  }
  async function save(asDraft: boolean) {
    if (disabled) return;
    setBusy(true);
    setError('');
    const payload = {
      name: name.trim(), productIds: selected, promotionType: type, draft: asDraft,
      discountPercent: fixed ? 0 : Number(discount), discountAmount: fixed ? Number(discount) : undefined,
      conditionValue: conditional && condition ? Number(condition) : undefined,
      startsAt: start, endsAt: end, validWeekdays: valid, stackWithPlatform: stacking,
      maxDiscountedBookings: cap ? Number(cap) : undefined,
      bookingStartsAt: windowed && bookFrom ? bookFrom : undefined, bookingEndsAt: windowed && bookUntil ? bookUntil : undefined,
    };
    try {
      await api.request(draft ? '/vendor/promotions/' + draft.id : '/vendor/promotions', {
        method: draft ? 'PATCH' : 'POST', body: JSON.stringify(payload),
      });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  }
  return <dialog className="promo-dialog" ref={dialog} aria-labelledby="promo-title"
    onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
    onClick={e => { if (!busy && e.target === e.currentTarget) onClose(); }}>
    <form onSubmit={e => { e.preventDefault(); void save(false); }}>
      <header><h3 id="promo-title">{draft ? 'Edit promotion draft' : 'New promotion'}</h3>
        <button type="button" aria-label="Close" disabled={busy} onClick={onClose}>×</button></header>
      <div><span className="promo-label">Type</span>
        <div className="promo-options" role="group" aria-label="Promotion type">
          {promotionTypes.map(([value, title, description]) =>
            <button key={value} type="button" title={description} aria-pressed={type === value} onClick={() => changeType(value)}>{title}</button>)}
        </div>
      </div>
      <div className="promo-pair">
        <div><label htmlFor="promo-value">Discount</label><div className="promo-value">
          <input id="promo-value" type="number" required min="0.01" max={fixed ? 999999999 : 100} step="0.01"
            value={discount} onChange={e => setDiscount(e.target.value)} />
          <select aria-label="Discount unit" value={fixed ? 'fixed' : 'percent'} onChange={e => {
            const next = e.target.value === 'fixed';
            setFixed(next);
            if (!conditional) setType(next ? 'FLAT_OFF' : 'PERCENTAGE_OFF');
          }}><option value="percent">%</option><option value="fixed">{preview && preview.currency !== 'INR' ? preview.currency : '₹'}</option></select>
        </div></div>
        <label>Name (only you see this)<input required maxLength={120} value={name} aria-label="Promotion name" placeholder="Weekday saver" onChange={e => setName(e.target.value)} /></label>
      </div>
      {conditional && <label>{type === 'EARLY_BIRD' ? 'Book at least this many days ahead' : type === 'LAST_MINUTE' ? 'Book within this many hours' : 'Minimum group size'}
        <input type="number" required min={1} step={1} value={condition} onChange={e => setCondition(e.target.value)} /></label>}
      <div><span className="promo-label">Products</span>
        {!draft && <input type="search" aria-label="Search your live products" placeholder="Search your live products" value={query} onChange={e => setQuery(e.target.value)} />}
        {productError ? <p role="alert">Live products could not be loaded. Reopen this dialog to retry.</p>
          : !products ? <small>Loading live products…</small>
          : missing ? <small role="alert">{draft?.productName} is no longer live. Create a new offer for another product.</small>
          : !products.length ? <small>No eligible live products in this outlet.</small>
          : <div className="promo-options promo-products" role="group" aria-label="Products">
            {(draft ? selectedProducts : available)?.map(p => <button key={p.id} type="button" disabled={!!draft}
              aria-pressed={selected.includes(p.id)}
              onClick={() => setSelected(ids => ids.includes(p.id) ? ids.filter(id => id !== p.id) : [...ids, p.id])}>{p.experienceName}</button>)}
          </div>}
        {products?.length && query && !available?.length ? <small>No matching live products.</small> : null}
        {selected.length > 1 && <small>{selected.length} products selected. Previewing {preview?.experienceName}.</small>}
        {mixed && <small role="alert">Choose products in one currency for a fixed discount.</small>}
      </div>
      <div className="promo-pair">
        <div><span className="promo-label">Activity dates from</span><SharedDatePicker ariaLabel="Activity date starts" placeholder="Start date" required value={start} onChange={setStart} /></div>
        <div><span className="promo-label">To</span><SharedDatePicker ariaLabel="Activity date ends" placeholder="End date" required value={end} onChange={setEnd} /></div>
      </div>
      {windowed && <div className="promo-pair">
        <div><span className="promo-label">Bookable from (optional)</span><SharedDatePicker ariaLabel="Bookable from" placeholder="Any date" clearable value={bookFrom} onChange={setBookFrom} /></div>
        <div><span className="promo-label">Bookable until (optional)</span><SharedDatePicker ariaLabel="Bookable until" placeholder="Any date" clearable value={bookUntil} onChange={setBookUntil} /></div>
      </div>}
      {dateError && <small role="alert">End dates must be on or after their start dates.</small>}
      <div><span className="promo-label">Days</span><div className="promo-options" role="group" aria-label="Valid on activity days">
        {Object.entries(presets).map(([title, list]) => <button type="button" key={title} aria-pressed={!custom && preset === title}
          onClick={() => { setCustom(false); setValid(list); }}>{title}</button>)}
        <button type="button" aria-pressed={custom} onClick={() => setCustom(true)}>Custom</button>
      </div>
      {custom && <div className="promo-options">{days.map(day => <label className="promo-check" key={day}>
        <input type="checkbox" checked={valid.includes(day)} onChange={e => setValid(e.target.checked ? [...valid, day] : valid.filter(d => d !== day))} />{day}</label>)}</div>}
      {dayError && <small role="alert">Choose at least one day.</small>}
      </div>
      <details open={draft && (draft.maxDiscountedBookings || draft.stackWithPlatform) ? true : undefined}>
        <summary>More options</summary>
        <label>Max bookings (optional)<input type="number" placeholder="No limit" min={1} step={1} value={cap} onChange={e => setCap(e.target.value)} /></label>
        <label className="promo-check"><input type="checkbox" checked={stacking} onChange={e => setStacking(e.target.checked)} />Stack with platform offers</label>
      </details>
      {preview && !dayError && !dateError && !mixed ? <PayoutPreview key={preview.id} product={preview} start={start} end={end}
        valid={valid} fixed={fixed} value={Number(discount)} partySize={type === 'GROUP_DISCOUNT' ? Number(condition) : 1} stacking={stacking} />
        : <div className="promo-price">Choose a live product and valid days to preview your payout.</div>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="submit" className="btn primary" disabled={disabled}>{busy ? 'Saving…' : draft ? 'Publish promotion' : 'Create promotion'}</button>
        <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn" disabled={disabled} onClick={() => void save(true)}>Save as draft</button>
      </footer>
    </form>
  </dialog>;
}
