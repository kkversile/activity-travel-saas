import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { dateLabel } from './vendorCalendar';

type Session = { date: string; status?: string; available?: number; unit?: string };
type Ticket = { ticket: string; amount: string | null; currency: string; mrp?: string; band?: string };
type Estimate = { estimate?: { subtotal: string; total: string; savings?: string; currency: string }; issue?: string };
export type GuestData = {
  prices: Ticket[];
  extras?: { id: string; name: string; price: string }[];
  limits?: { min: number; max: number; minAge?: number; maxAge?: number;
    rules: { type: string; minCount: number; maxCount: number }[] };
};

export function GuestCalendar({ month, date, sessions, onMonth, onDate }: {
  month: string; date?: string; sessions: Session[]; onMonth: (value: string) => void; onDate: (value: string) => void;
}) {
  const start = new Date(month + '-01T00:00:00Z');
  const move = (offset: number) => new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth()+offset, 1)).toISOString().slice(0,7);
  const current = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0,7);
  const days = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth()+1, 0)).getUTCDate();
  const states = new Map<string,string>();
  for (const item of sessions) {
    const existing = states.get(item.date);
    const status = item.status ?? 'Available';
    if (!existing || status === 'Available' || (existing !== 'Available' && status === 'Sold out')) states.set(item.date,status);
  }
  return <section className="gp-calendar" aria-label="Select experience date">
    <div className="gp-line">
      <button type="button" disabled={month <= current} aria-label="Previous month" onClick={() => onMonth(move(-1))}>‹</button>
      <strong>{start.toLocaleDateString('en-IN',{ month:'long',year:'numeric',timeZone:'UTC' })}</strong>
      <button type="button" aria-label="Next month" disabled={month >= '2099-12'} onClick={() => onMonth(move(1))}>›</button>
    </div>
    <div className="gp-days">
      {['Mo','Tu','We','Th','Fr','Sa','Su'].map(day => <small key={day}>{day}</small>)}
      {Array.from({length:days}, (_,i) => {
        const key = month + '-' + String(i+1).padStart(2,'0');
        const state = states.get(key) || 'Unavailable';
        return <button type="button" key={key} style={!i ? {gridColumnStart: (start.getUTCDay()+6)%7+1} : undefined}
          aria-label={dateLabel(key) + ' ' + state} title={state} data-day={state} aria-pressed={date===key}
          disabled={state!=='Available'} onClick={() => onDate(key)}>{i+1}</button>;
      })}
    </div>
    <div className="gp-key"><small>Available</small><small>Sold out</small><small>Blackout</small><small>Closed</small></div>
  </section>;
}

type Counts = Record<string,number>;
export function GuestBasket({endpoint, session, band, data, price, names}: {
  endpoint: string; session: Session; band?: string; data: GuestData;
  price: (value: string,currency: string) => string; names: Record<string,string>;
}) {
  const summary = useRef<HTMLDivElement>(null);
  const [height,setHeight] = useState(0);
  const [counts,setCounts] = useState<Counts>({});
  const [extras,setExtras] = useState<Counts>({});
  const [result,setResult] = useState<(Estimate & {key:string})>();
  const total = Object.values(counts).reduce((a,b) => a+b,0);
  const rows = data.prices.filter(row => row.band === band);
  const currency = rows[0]?.currency || 'INR';
  const group = rows.some(row => row.ticket === 'GROUP');
  const max = group ? (session.unit === 'UNIT' ? session.available ?? 1 : 1) :
    Math.min(data.limits?.max ?? 99, session.unit === 'PERSON' ? session.available ?? 99 : 99);
  const basket = JSON.stringify({ counts, band, addOns: Object.entries(extras).map(([id,quantity]) => ({id,quantity})) });
  const request = endpoint + '&basket=' + encodeURIComponent(basket);
  useEffect(() => {
    if (!total) return;
    let live = true;
    const timer = setTimeout(() => {
      api.request<Estimate>(request).then(({estimate,issue}) => {
        if (live) setResult({key:request,estimate,issue:issue || (!estimate ? 'This selection is no longer available.' : undefined)});
      }).catch(() => { if (live) setResult({key:request,issue:'Unable to estimate. Check your selection and try again.'}); });
    },180);
    return () => {live=false; clearTimeout(timer);};
  },[request,total]);
  function stepper(id:string, label:string, limit:number, extra=false) {
    const value = (extra ? extras : counts)[id] || 0;
    function change(next:number) {
      // Keep the controls still while the previous estimate is replaced.
      setHeight(summary.current?.offsetHeight ?? 0);
      setResult(undefined);
      (extra ? setExtras : setCounts)(previous => {
        const copy = {...previous};
        if (next) copy[id] = next; else delete copy[id];
        return copy;
      });
    }
    return <span className="gp-count">
      <button type="button" aria-label={'Remove ' + label} disabled={!value} onClick={() => change(value-1)}>−</button>
      <b>{value}</b>
      <button type="button" aria-label={'Add ' + label} disabled={value >= limit || (!extra && total >= max)} onClick={() => change(value+1)}>+</button>
    </span>;
  }
  const { estimate, issue } = result?.key === request ? result : {};
  return <>
    {data.limits && <small>{group ? 'Guests per group' : 'Guests per booking'} · {data.limits.min}–{data.limits.max}
      {data.limits.minAge != null && ' · Ages ' + data.limits.minAge + (data.limits.maxAge ? '–' + data.limits.maxAge : '+')}</small>}
    {rows.map(row => {
      const name = row.ticket === 'GROUP' && session.unit === 'UNIT' ? 'Unit' : names[row.ticket] || row.ticket;
      const limit = data.limits?.rules.find(r => r.type === row.ticket)?.maxCount ?? max;
      return <div className="gp-line gp-item" key={row.ticket}>
        <span>{name}<br/>{row.amount != null ? <b>{price(row.amount,row.currency)}</b> : <small>Selling price unavailable</small>}
          {row.mrp != null && <small> · MRP {price(row.mrp,row.currency)}</small>}</span>
        {row.amount != null && stepper(row.ticket,name,limit)}
      </div>;
    })}
    {!!rows.length && !!data.extras?.length && <><h3>Optional extras</h3>
      {data.extras.map(item => <div className="gp-line gp-item" key={item.id}>
        <span>{item.name}<br/><b>{price(item.price,currency)}</b></span>
        {stepper(item.id,item.name,25,true)}
      </div>)}</>}
    <div className="gp-summary" ref={summary} aria-live="polite"
      style={{ minHeight: total && !issue && !estimate ? height : undefined }}>
      <strong>Booking summary</strong>
      {!total ? <p>Choose tickets to see an estimate.</p> : issue ? <p>{issue}</p> : !estimate ? <p>Calculating…</p> : <>
        <div className="gp-line"><span>{group ? 'Groups / units' : 'Tickets'} × {total}</span><b>{price(estimate.subtotal,estimate.currency)}</b></div>
        {estimate.savings && Number(estimate.savings)>0 && <small>Includes {price(estimate.savings,estimate.currency)} in promotional savings</small>}
        {data.extras?.map(item => extras[item.id] ? <div key={item.id} className="gp-line">
          <span>{item.name} × {extras[item.id]}</span><b>{price(String(Number(item.price)*extras[item.id]),currency)}</b></div> : null)}
        <div className="gp-line gp-total"><b>Estimated total</b><b>{price(estimate.total,estimate.currency)}</b></div>
      </>}
      <small>Preview only. No booking or inventory hold. Agent-specific terms may vary.</small>
    </div>
  </>;
}
