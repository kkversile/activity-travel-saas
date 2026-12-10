import { useEffect, useState } from 'react';
import { api } from '../../api';
import { ErrorBox, Field, Loading } from '../Ui';
import { activityDate, type PriceOptions } from './VendorRatePlanV2';

type Stock = { serviceDate: string; slotKey: string; capacity: number | null; closed: boolean };
type Price = { serviceDate: string; slotKey: string; prices: Record<string, string> };
type Session = {
  serviceDate: string; sessionKey: string; localStartTime?: string; status: string;
  inventoryState?: { totalCapacity: number; blockedCapacity: number; heldCapacity: number; confirmedCapacity: number };
};
type Calendar = { sessions: Session[]; stock: Stock[]; prices: Price[] };
const iso = (day: Date) => day.toISOString().slice(0, 10);
const amount = (value: string | undefined) => Number(value || 0);
const remaining = (session: Session) => {
  const stock = session.inventoryState;
  return session.status === 'OPEN' && stock ? Math.max(0, stock.totalCapacity - stock.heldCapacity - stock.confirmedCapacity - stock.blockedCapacity) : 0;
};
const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
const dayName = (value: string) => weekday.format(new Date(value + 'T00:00:00Z'));
const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const openStatus = (status: string) => status === 'BLACKOUT' ? 'Blackout' : status === 'OPEN' ? 'Open' : 'Closed';
const title = (key: string) => key[0] + key.slice(1).toLowerCase();

function CalendarGrid({ path, defaults, locked }: { path: string; defaults: Record<string, string>; locked: boolean }) {
  const today = activityDate();
  const [month, setMonth] = useState(new Date(today.slice(0, 7) + '-01T00:00:00Z'));
  const [calendar, setCalendar] = useState<Calendar>();
  const [dates, setDates] = useState<string[]>([]);
  const [slot, setSlot] = useState('');
  const [capacity, setCapacity] = useState('');
  const [status, setStatus] = useState('');
  const [priceInputs, setPriceInputs] = useState<Record<string, string>>({});
  const [percent, setPercent] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0));
  const range = '?from=' + iso(month) + '&to=' + iso(last);
  useEffect(() => {
    let active = true;
    setCalendar(undefined);
    setDates([]); setSlot(''); setCapacity(''); setStatus(''); setPriceInputs({}); setError(''); setNotice('');
    api.request<Calendar>(path + range).then(value => { if (active) setCalendar(value); }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [path, range]);
  const sessions = calendar?.sessions || [];
  const days = new Map<string, Session[]>();
  for (const session of sessions) {
    const key = session.serviceDate.slice(0, 10);
    days.set(key, [...(days.get(key) || []), session]);
  }
  const selected = dates.length === 1 ? days.get(dates[0]) || [] : [];
  const selectable = [...days.keys()].filter(date => date >= today);
  const sharedSlots = dates.length ? (days.get(dates[0]) || []).filter(row => row.sessionKey !== 'DATE' && dates.every(date => days.get(date)?.some(session => session.sessionKey === row.sessionKey))) : [];
  function setSelection(next: string[], newSlot = '') {
    setDates(next); setSlot(newSlot); setNotice(''); setError('');
    const matchingPrice = next.length === 1 && calendar?.prices.find(row => row.serviceDate.startsWith(next[0]) && row.slotKey === (newSlot || '*'));
    const matchingStock = next.length === 1 && calendar?.stock.find(row => row.serviceDate.startsWith(next[0]) && row.slotKey === (newSlot || '*'));
    setPriceInputs(matchingPrice ? matchingPrice.prices : {});
    setCapacity(matchingStock && matchingStock.capacity != null ? String(matchingStock.capacity) : '');
    setStatus(matchingStock && matchingStock.closed ? 'CLOSE' : '');
  }
  async function save(reset = false) {
    setError(''); setNotice('');
    if (!dates.length || saving || locked) return;
    const prices = Object.fromEntries(Object.entries(priceInputs).filter(([, value]) => value !== ''));
    if (!reset && (Object.values(prices).some(value => !/^\d{1,9}(\.\d{1,2})?$/.test(value)) || (capacity !== '' && !/^\d+$/.test(capacity)))) {
      setError('Enter prices with up to two decimal places and a whole number of spots.'); return;
    }
    const edits = dates.map(date => ({
      date, ...(slot ? { slot } : {}),
      ...(reset ? { capacity: null, closed: false, prices: {} } : {
        ...(capacity !== '' ? { capacity: Number(capacity) } : {}),
        ...(status ? { closed: status === 'CLOSE' } : {}),
        ...(Object.keys(prices).length ? { prices: { ...(calendar?.prices.find(row => row.serviceDate.startsWith(date) && row.slotKey === (slot || '*'))?.prices || {}), ...prices } } : {}),
      }),
    }));
    setSaving(true);
    try {
      await api.request(path, { method: 'PATCH', body: JSON.stringify({ edits }) });
      setCalendar(await api.request<Calendar>(path + range));
      if (reset) { setPriceInputs({}); setCapacity(''); setStatus(''); }
      setNotice(reset ? 'Selected overrides cleared.' : 'Calendar overrides saved.');
    } catch (error) { setError((error as Error).message); }
    finally { setSaving(false); }
  }
  const monthText = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(month);
  return <section className="experience-step-card vendor-v2-calendar">
    <div className="experience-card-heading"><div><h3>{monthText}</h3><p>Select dates to change rates or available spots. Dates outside the plan’s schedule are dimmed.</p></div>
      <div className="inline-fields"><button type="button" className="btn small" disabled={saving} aria-label="Previous month" onClick={() => setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1)))}>‹</button>
        <button type="button" className="btn small" disabled={saving} aria-label="Next month" onClick={() => setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1)))}>›</button></div>
    </div>
    {error && <ErrorBox error={error} />}
    {!calendar && !error && <Loading text="Loading selling calendar…" />}
    {calendar && <><div className="inline-fields vendor-calendar-actions">
      <button type="button" className="btn small" disabled={saving || locked} onClick={() => setSelection(selectable.filter(date => [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay())))}>Select weekends</button>
      <button type="button" className="btn small" disabled={saving || locked} onClick={() => setSelection(selectable.filter(date => days.get(date)?.some(session => session.status === 'OPEN')))}>Select open dates</button>
      <button type="button" className="btn small" disabled={saving || !dates.length} onClick={() => setSelection([])}>Clear selection</button>
    </div>
    <div className="vendor-calendar-grid">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(value => <span key={value} className="calendar-weekday">{value}</span>)}
      {Array.from({ length: (month.getUTCDay() + 6) % 7 }, (_, i) => <span key={'blank-' + i} />)}
      {Array.from({ length: last.getUTCDate() }, (_, index) => {
        const date = iso(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), index + 1)));
        const rows = days.get(date) || [];
        const isSelected = dates.includes(date);
        const info = rows.some(row => row.status === 'OPEN') ? rows.reduce((sum, row) => sum + remaining(row), 0) + ' spots'
          : rows.some(row => row.status === 'BLACKOUT') ? 'Blackout' : rows.length ? 'Closed' : '—';
        const price = calendar.prices.find(row => row.serviceDate.startsWith(date) && row.slotKey === '*');
        return <button type="button" className="vendor-calendar-day" data-date={date} aria-pressed={isSelected} aria-label={dayName(date) + ', ' + info}
          disabled={!rows.length || date < today || saving} key={date} onClick={() => setSelection(isSelected ? dates.filter(item => item !== date) : [...dates, date])}>
          <b>{index + 1}</b><small>{info}</small>{price && <small>{Object.keys(price.prices).length} rate changes</small>}
        </button>;
      })}
    </div>
    {dates.length > 0 && <div className="vendor-calendar-editor">
      <h4>{dates.length === 1 ? dayName(dates[0]) : dates.length + ' dates selected'}</h4>
      {selected.length > 0 && <ul className="vendor-calendar-sessions">{selected.map(session => <li key={session.sessionKey}>{session.localStartTime || 'All day'} · {openStatus(session.status)} · {remaining(session)} available</li>)}</ul>}
      {!locked && <fieldset disabled={saving}>
        <div className="experience-form-grid four">
          <Field label="Apply to"><select value={slot} onChange={event => setSelection(dates, event.target.value)}><option value="">Entire day</option>{sharedSlots.map(session => <option key={session.sessionKey} value={session.sessionKey}>{session.localStartTime || session.sessionKey}</option>)}</select></Field>
          <Field label="Spots override"><input type="number" min="0" value={capacity} placeholder="Plan default" onChange={event => setCapacity(event.target.value)} /></Field>
          <Field label="Availability"><select value={status} onChange={event => setStatus(event.target.value)}><option value="">Keep current</option><option value="CLOSE">Close sales</option><option value="OPEN">Clear closure</option></select></Field>
          <Field label="Fill prices by %"><div className="inline-fields"><input type="number" min="-100" value={percent} onChange={event => setPercent(event.target.value)} aria-label="Percentage change" /><button type="button" className="btn small" disabled={!percent || Number(percent) < -100} onClick={() => setPriceInputs(Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, (amount(value) * (1 + Number(percent) / 100)).toFixed(2)])))}>Fill</button></div></Field>
        </div>
        <div className="experience-form-grid four">{Object.entries(defaults).map(([key, value]) => <Field key={key} label={title(key) + ' price override'}><input inputMode="decimal" placeholder={money.format(amount(value))} value={priceInputs[key] || ''} onChange={event => setPriceInputs(old => ({ ...old, [key]: event.target.value }))} /></Field>)}</div>
        <div className="inline-fields"><button type="button" className="btn primary" onClick={() => void save()}>Save overrides</button>
          <button type="button" className="btn" onClick={() => void save(true)}>Reset to plan defaults</button></div>
      </fieldset>}
    </div>}
    </>}
    {notice && <p role="status" className="alert success">{notice}</p>}
  </section>;
}

export default function VendorCalendarV2({ productId, locked }: { productId?: string; locked: boolean }) {
  const [options, setOptions] = useState<PriceOptions['options']>();
  const [offerId, setOfferId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!productId) return;
    let active = true;
    api.request<PriceOptions>(`/products/${productId}/prices-availability`).then(response => { if (active) setOptions(response.options); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [productId]);
  if (error) return <ErrorBox error={error} />;
  if (productId && !options) return <Loading text="Loading rate plans…" />;
  const plans = options?.flatMap(option => option.ratePlans.filter(plan => plan.editable && plan.schedules?.length).map(plan => ({ ...plan, name: option.name }))) || [];
  const plan = plans.find(item => item.id === offerId) || plans[0];
  const schedule = plan?.schedules?.[0];
  if (!productId || !plan || !schedule) return <div className="experience-step-card">Save a rate plan and its schedule to edit individual dates. You can also skip this step.</div>;
  const version = plan.versions?.find(item => item.status === 'DRAFT') ?? plan.versions?.find(item => item.status === 'ACTIVE');
  const defaults = version?.pricingUnit === 'PER_PERSON'
    ? Object.fromEntries((version.travellerPrices || []).map(row => [row.travellerType, row.amount]))
    : version?.supplierBaseAmount != null ? { GROUP: version.supplierBaseAmount } : {};
  return <><Field label="Rate plan"><select value={plan.id} onChange={event => setOfferId(event.target.value)}>{plans.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
    <CalendarGrid key={plan.id + schedule.id} path={`/products/${productId}/rate-plans/${plan.id}/calendar/${schedule.id}`} defaults={defaults} locked={locked} /></>;
}
