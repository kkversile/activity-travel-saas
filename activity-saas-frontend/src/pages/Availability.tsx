import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from '../components/Ui';
import { dateOnly, dateRanges, dayName, remaining, rupees, slotTitle, type Calendar } from '../components/product-wizard/vendorCalendar';
import { daySummary, details, monthDays, monthOf, pathFor, planKey, type Entry, type Product } from './availabilityModel';
import { BlockDialog, EditDialog, type Change } from './AvailabilityDialogs';
import Inventory from './Inventory';
import './availability.css';

const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dateIn = (timeZone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(new Date());
const monthLabel = (date: string) => new Date(date).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateLabel = (date: string) => new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  + ' · ' + weekday[(new Date(date).getUTCDay() + 6) % 7];

export function PartnerAvailabilityPage({ readOnly, canEditInventory }: { readOnly: boolean; canEditInventory: boolean }) {
  const [products, setProducts] = useState<Product[]>();
  const [productId, setProductId] = useState('');
  const [filter, setFilter] = useState('');
  const [advanced, setAdvanced] = useState<'inventory' | 'schedules'>();
  const [error, setError] = useState('');
  const [change, setChange] = useState<Change>();
  const [notice, setNotice] = useState('');
  const [refresh, setRefresh] = useState(0);
  const locked = readOnly || !canEditInventory;
  const matching = products?.filter(p => (p.name + ' ' + p.code).toLowerCase().includes(filter.trim().toLowerCase()));
  const product = matching?.find(p => p.id === productId) ?? matching?.[0];
  const today = dateIn(product?.plans[0]?.schedule.timezone || 'Asia/Kolkata');
  const canBlock = products?.some(p => p.plans.length);
  useEffect(() => {
    let active = true;
    api.request<Product[]>('/vendor/availability').then(data => {
      if (active) { setProducts(data); setProductId(data.find(p => p.plans.length)?.id ?? ''); }
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  function range(action: Change['action']) {
    setChange({ productId: product?.plans.length ? product.id : 'ALL', action, from: today, to: today, reason: 'Holiday' });
  }
  useEffect(() => {
    if (canBlock && !locked && window.location.hash === '#block-dates') {
      range('BLOCK');
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
  }, [canBlock, locked]);
  function saved(message: string) { setChange(undefined); setNotice(message); setRefresh(n => n + 1); }
  return <div className="av">
    <header className="partner-page-header"><div><h1>Availability</h1>
      <p>See what’s left, change capacity for a day, or close dates. Changes apply to all agents.</p></div>
      <div className="av-tools">
        {!locked && <button className="btn" onClick={() => { setAdvanced(advanced ? undefined : 'inventory'); setNotice(''); setRefresh(n => n + 1); }}>{advanced ? 'Selling calendar' : 'Inventory controls'}</button>}
        {!locked && !advanced && <button className="btn primary" disabled={!canBlock} onClick={() => range('BLOCK')}>Block dates</button>}
      </div>
    </header>
    {error && <ErrorBox error={error} />}
    {locked && <p role="status">Read-only access. Ask a workspace owner or manager to change availability.</p>}
    {notice && <div className="alert success" role="status">{notice}</div>}
    {!products && !error && <Loading text="Loading products…" />}
    {advanced && !locked ? <Inventory initialFilter={product?.code} initialTab={advanced} /> : products && <>
      <div className="av-filters">
        <select aria-label="Product" value={product?.id ?? ''} onChange={e => { setProductId(e.target.value); setNotice(''); }}>
          {!product && <option value="">No matching products</option>}
          {matching?.map(p => <option key={p.id} value={p.id}>{p.name} · {p.code}</option>)}
        </select>
        <input type="search" aria-label="Search live products" placeholder="Search live products" value={filter} onChange={e => { setFilter(e.target.value); setNotice(''); }} />
      </div>
      {product?.plans.length ? <SellingCalendar key={product.id} product={product} locked={locked} today={today} refresh={refresh}
        saved={saved} change={setChange} reopen={() => range('REOPEN')} setup={() => setAdvanced('schedules')} />
        : <section className="av-card"><p>{!products.length ? 'Publish a product to manage availability.' : !product ? 'No live products match your search.' : 'This product has no active published schedules.'}</p>
          {product && !locked && <button className="btn" onClick={() => setAdvanced('schedules')}>Manage schedules</button>}</section>}
    </>}
    {change && products && !locked && <BlockDialog initial={change} today={today} products={products} cancel={() => setChange(undefined)} saved={saved} />}
  </div>;
}

function SellingCalendar({ product, locked, today, refresh, saved, change, reopen, setup }: {
  product: Product; locked: boolean; today: string; refresh: number; saved: (s: string) => void; change: (value: Change) => void; reopen: () => void; setup: () => void;
}) {
  const start = product.plans.map(p => dateOnly(p.schedule.effectiveFrom)).sort()[0];
  const [month, setMonth] = useState(monthOf(start > today ? start : today));
  const [option, setOption] = useState('');
  const [showPrices, setShowPrices] = useState(false);
  const [multi, setMulti] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [edit, setEdit] = useState<Entry[]>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [data, setData] = useState<Record<string, Calendar[]>>({});
  const days = monthDays(month);
  const plans = product.plans.filter(p => !option || planKey(p) === option);
  const labels = product.plans.map(p => {
    const sameOption = product.plans.filter(other => other.option === p.option);
    return p.option + (sameOption.length > 1 ? ' · ' + p.name + ' · ' + p.code + ' · ' + p.schedule.scheduleCode : '');
  });
  const months = [...new Set([month, ...picked.map(monthOf)])].sort().join(',');
  useEffect(() => {
    let active = true;
    setError('');
    setData({});
    Promise.all(months.split(',').map(async m => {
      const dates = monthDays(m);
      const calendars = await Promise.all(product.plans.map(p => api.request<Calendar>(pathFor(product, p) + '?from=' + dates[0] + '&to=' + dates.at(-1))));
      return [m, calendars] as const;
    })).then(result => { if (active) setData(Object.fromEntries(result)); }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [months, refresh, product, retry]);
  const byDate = new Map<string, Entry[]>();
  const overrides = new Set<string>();
  for (const calendars of Object.values(data)) {
    calendars.forEach((calendar, index) => {
      const plan = product.plans[index];
      if (!plans.includes(plan)) return;
      for (const row of calendar.sessions) {
        const key = dateOnly(row.serviceDate);
        const entries = byDate.get(key) ?? [];
        entries.push({ row, plan, calendar });
        byDate.set(key, entries);
      }
      for (const row of [...calendar.prices, ...calendar.stock]) if (dateOnly(row.serviceDate) >= today) overrides.add(dateOnly(row.serviceDate));
    });
  }
  const available = days.filter(d => d >= today && byDate.has(d));
  const selected = picked.length || multi ? picked : available.slice(0, 1);
  const openDays = available.filter(d => byDate.get(d)?.some(e => e.row.status === 'OPEN'));
  const entries = selected.flatMap(d => byDate.get(d) ?? []);
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = planKey(entry.plan) + '|' + entry.row.sessionKey;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  function pick(date: string) {
    setPicked(!multi ? [date] : picked.includes(date) ? picked.filter(d => d !== date) : [...picked, date].sort());
  }
  function navigate(date: string) { setMonth(monthOf(date)); if (!multi) setPicked([]); }
  function add(dates: string[]) { setPicked([...new Set([...picked, ...dates])].sort()); }
  function block(action: Change['action'], slot?: Entry[]) {
    const dates = slot ? slot.map(e => dateOnly(e.row.serviceDate)) : selected;
    change({ productId: product.id, action, reason: 'Schedule change', dates, from: dates[0], to: dates[dates.length - 1],
      scheduleId: slot?.[0].plan.schedule.id ?? (option ? plans[0].schedule.id : undefined), slot: slot?.[0].row.sessionKey });
  }
  async function resetChanges(plan: Product['plans'][number], dates: string[], slot?: string) {
    const calendar = data[month][product.plans.indexOf(plan)];
    const keys = new Map<string, { date: string; slot: string; prices: {}; capacity: null; closed: boolean }>();
    for (const row of [...calendar.stock, ...calendar.prices]) {
      const date = dateOnly(row.serviceDate);
      if (dates.includes(date) && (!slot || row.slotKey === slot)) {
        keys.set(date + row.slotKey, { date, slot: row.slotKey, prices: {}, capacity: null, closed: false });
      }
    }
    if (!keys.size || !window.confirm('Restore normal prices, capacity and opening status for ' + plan.option + ' · ' + plan.name +
      ' on ' + dateRanges(dates) + (slot ? ' · ' + (slot === '*' ? 'Day-wide changes only' : slot) : ' · All slots') +
      '? Capacity and opening status apply to all rates sharing this schedule.')) return;
    try {
      await api.request(pathFor(product, plan), { method: 'PATCH', body: JSON.stringify({ published: true, edits: [...keys.values()] }) });
      saved('Normal prices, capacity and opening status restored.');
    } catch (e) { setError((e as Error).message); }
  }
  return <>
    <select className="av-option" aria-label="Option and rate plan" value={option} onChange={e => { setOption(e.target.value); setPicked([]); }}>
      <option value="">All options</option>
      {product.plans.map((p, i) => <option key={planKey(p)} value={planKey(p)}>{labels[i]}</option>)}
    </select>
    {error && <div><ErrorBox error={error} /><button className="btn" onClick={() => setRetry(n => n + 1)}>Retry</button></div>}
    <div className="av-split">
      <section className="av-card">
        <div className="av-line"><h2>{monthLabel(days[0])}</h2>
          <div className="av-tools">
            <button className="btn" aria-label="Previous month" onClick={() => navigate(monthDays(month, -1)[0])}>‹</button>
            <button className="btn" onClick={() => { setMonth(monthOf(today)); setMulti(false); setPicked([]); }}>Today</button>
            <button className="btn" aria-label="Next month" onClick={() => navigate(monthDays(month, 1)[0])}>›</button>
          </div>
        </div>
        {data[month] ? <>
          <div className="av-grid">{weekday.map(d => <strong key={d}>{d}</strong>)}
            {days.map((date, i) => {
              const { status, count } = daySummary(byDate.get(date) ?? []);
              const past = date < today;
              const prices = showPrices && !past ? (byDate.get(date) ?? []).filter(e => e.row.status === 'OPEN').flatMap(e => {
                const { actual, base } = details(e);
                const ticket = 'ADULT' in base ? 'ADULT' : Object.keys(base)[0];
                return ticket ? [{ price: Number(actual[ticket]), base: Number(base[ticket]) }] : [];
              }).sort((a,b) => a.price - b.price) : [];
              const best = prices[0];
              return <button key={date} className="av-day" data-state={past ? 'Past' : status} aria-pressed={selected.includes(date)}
                style={i ? undefined : { gridColumnStart: (new Date(date).getUTCDay() + 6) % 7 + 1 }}
                aria-label={dayName(date) + ', ' + (past ? 'Past' : status + ', ' + count + ' slots')} disabled={past || !byDate.has(date)} onClick={() => pick(date)}>
                <b>{i + 1}{overrides.has(date) && <i title="Custom availability or price" />}</b>
                <small>{past ? 'Past' : status}</small>
                {best ? <small className="av-rate">{best.price === best.base ? '' : best.price > best.base ? '↑' : '↓'}{rupees.format(best.price)}</small> :
                  !past && status !== 'No slots' && <small>{count} {count === 1 ? 'slot' : 'slots'}</small>}
              </button>;
            })}
          </div>
          <div className="av-legend"><span>Open</span><span data-state="Full">Full</span><span data-state="Closed">Closed</span><span data-state="Blackout">Blackout</span></div>
          <p>Numbers show remaining capacity across open slots. A dot marks a date with changes.</p>
          {showPrices && <p>Lowest open adult or base price. ↑ Above normal · ↓ Below normal</p>}
          <div className="av-tools">
            <button className="btn" onClick={() => setShowPrices(!showPrices)}>{showPrices ? 'Show slots' : 'Show prices'}</button>
            <button className="btn" aria-pressed={multi} onClick={() => { setMulti(!multi); setPicked([]); }}>{multi ? 'Single date' : 'Select dates'}</button>
            {multi && <>
              <button className="btn" onClick={() => add(openDays.filter(d => [0, 6].includes(new Date(d).getUTCDay())))}>Weekends</button>
              <button className="btn" onClick={() => add(openDays)}>All open days</button>
              <button className="btn" onClick={() => setPicked([])}>Clear</button>
            </>}
            {!locked && <button className="btn" onClick={reopen}>Reopen dates</button>}
          </div>
          {!!overrides.size && <details><summary>Upcoming changes ({overrides.size} dates)</summary><div className="av-tools">
            {[...overrides].sort().map(d => <div className="av-history" key={d}><button className="btn" key={d} onClick={() => { setMonth(monthOf(d)); setPicked([d]); setMulti(false); }}>{dayName(d)}</button>
              {plans.map(p => {
                const c = data[month][product.plans.indexOf(p)];
                const slots = new Set([...c.prices, ...c.stock].filter(r => dateOnly(r.serviceDate) === d).map(r => r.slotKey));
                return [...slots].map(k => {
                  const stock = c.stock.find(r => dateOnly(r.serviceDate) === d && r.slotKey === k);
                  const prices = c.prices.find(r => dateOnly(r.serviceDate) === d && r.slotKey === k)?.prices ?? {};
                  return <div className="av-line" key={planKey(p) + k}>
                    <small>{[p.option, p.name, k === '*' ? 'Whole day' : k, stock?.closed && 'Closed',
                      stock?.capacity != null && stock.capacity + ' capacity', ...Object.entries(prices).map(([t,v]) => t + ' ' + rupees.format(Number(v)))].filter(Boolean).join(' · ')}</small>
                    {!locked && <button className="btn" onClick={() => void resetChanges(p, [d], k)}>Reset</button>}
                  </div>;
                });
              })}
            </div>)}
          </div></details>}
        </> : !error && <Loading text="Loading availability…" />}
      </section>
      <section className="av-card">
        <h2>{selected.length === 1 ? dateLabel(selected[0]) : multi ? selected.length + ' dates selected' : 'Slot availability'}</h2>
        {selected.length > 1 && <p>{dateRanges(selected)}</p>}
        {data[month] && !entries.length && <><p>{available.length ? 'Select a date to see its slots.' : 'No upcoming slots this month. Try another month or check your schedule.'}</p>
          {!available.length && !locked && <button className="btn" onClick={setup}>Manage schedules</button>}</>}
        {plans.map(plan => {
          const items = entries.filter(e => plan === e.plan);
          if (!items.length) return null;
          const first = items[0];
          const hasDay = [...first.calendar.stock, ...first.calendar.prices].some(row => dateOnly(row.serviceDate) === selected[0] && row.slotKey === '*');
          return <div key={planKey(plan)}>
            <p className="av-plan">{labels[product.plans.indexOf(plan)]} · {plan.name}</p>
            {[...groups.values()].filter(g => g[0].plan === plan).map(g => <Slot key={g[0].row.sessionKey} entries={g} locked={locked} edit={() => setEdit(g)} toggle={action => block(action, g)} />)}
            {!locked && <div className="av-tools">
              {multi && selected.some(d => overrides.has(d)) && <button className="btn" onClick={() => void resetChanges(plan, selected)}>Reset to normal</button>}
              {multi && items.length > 1 && <button className="btn" onClick={() => setEdit(items)}>Edit all slots</button>}
              {hasDay && selected.length === 1 && <button className="btn" onClick={() => void resetChanges(plan, selected, '*')}>Reset day-wide changes</button>}
            </div>}
          </div>;
        })}
        {!!entries.length && !locked && <>
          {multi && <div className="av-tools"><button className="btn" onClick={() => block('BLOCK')}>Block selected dates</button>
            <button className="btn" onClick={() => block('REOPEN')}>Reopen selected dates</button></div>}
          <p>Contact guests before closing a booked slot. Existing bookings stay active. Refunds follow your cancellation policy.</p>
        </>}
      </section>
    </div>
    {edit && !locked && <EditDialog entries={edit} product={product} cancel={() => setEdit(undefined)} saved={message => { setEdit(undefined); saved(message); }} />}
  </>;
}

function Slot({ entries, locked, edit, toggle }: { entries: Entry[]; locked: boolean; edit: () => void; toggle: (action: Change['action']) => void }) {
  const first = entries[0];
  const prices = new Set(entries.map(e => { const a = details(e).actual; return a.ADULT ?? Object.values(a)[0]; }));
  const price = prices.size > 1 ? 'Mixed prices' : [...prices][0] == null ? 'No active price' : rupees.format(Number([...prices][0]));
  const total = entries.reduce((n, e) => n + (e.row.inventoryState?.totalCapacity ?? 0), 0);
  const booked = entries.reduce((n, e) => n + (e.row.inventoryState?.confirmedCapacity ?? 0), 0);
  const held = entries.reduce((n, e) => n + (e.row.inventoryState?.heldCapacity ?? 0), 0);
  const open = entries.filter(e => e.row.status === 'OPEN');
  const closed = entries.some(e => e.row.status === 'CLOSED' && details(e).closed && !details(e).wholeDay);
  return <div className="av-slot">
    <div className="av-line"><b>{slotTitle(first.row)}{entries.length > 1 && ' × ' + entries.length}</b>
      <strong>{!open.length ? first.row.status === 'BLACKOUT' ? 'Blackout' : 'Closed' : price} · {booked} booked of {total}</strong></div>
    <progress aria-label="Booked capacity" max={total || 1} value={booked} />
    <small>{entries.reduce((n, e) => n + remaining(e.row), 0)} left · {held} held{open.length < entries.length && entries.length > 1 && ' · ' + open.length + ' open'}</small>
    {!locked && <div className="av-tools">
      <button className="btn" onClick={edit}>Edit price &amp; spots</button>
      {!!open.length && <button className="btn" onClick={() => toggle('BLOCK')}>Close</button>}
      {closed && <button className="btn" onClick={() => toggle('REOPEN')}>Open</button>}
      {!open.length && !closed && <small>{details(first).wholeDay ? 'Closed for the day' : 'Managed in Inventory controls'}</small>}
    </div>}
  </div>;
}
