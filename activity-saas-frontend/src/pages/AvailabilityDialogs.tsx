import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { ErrorBox } from '../components/Ui';
import { commonValue, dateRanges, dayName, priceAfterPercent, slotTitle, ticketTitle, type Draft, type Edit } from '../components/product-wizard/vendorCalendar';
import { details, editFor, pathFor, type Entry, type Product } from './availabilityModel';

type Actions = { cancel: () => void; saved: (message: string) => void };
export type Change = { productId: string; from: string; to: string; reason: string; action: 'BLOCK' | 'REOPEN';
  scheduleId?: string; slot?: string; dates?: string[] };
type Impact = { token: string; slots: number; held: number; confirmed: number;
  products: { id: string; name: string; slots: number }[];
  bookings: { bookingCode: string; status: string; product: string; date: string; time: string }[] };

function Dialog({ title, cancel, busy, children }: { title: string; cancel: () => void; busy: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className="av-dialog" ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); if (!busy) cancel(); }}>
    <div className="av-line"><h2>{title}</h2><button className="btn" aria-label="Dismiss" disabled={busy} onClick={cancel}>×</button></div>
    {children}
  </dialog>;
}

export function BlockDialog({ initial, products, today, cancel, saved }: Actions & {
  initial: Change; products: Product[]; today: string;
}) {
  const [input, setInput] = useState(initial);
  const [impact, setImpact] = useState<Impact>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const blocking = input.action === 'BLOCK';
  const product = products.find(p => p.id === input.productId);
  const plan = product?.plans.find(p => p.schedule.id === input.scheduleId);
  const verb = blocking ? input.slot ? 'Close slot' : 'Block dates' : input.slot ? 'Open slot' : 'Reopen dates';
  function change(patch: Partial<Change>) {
    setInput({ ...input, ...patch });
    setImpact(undefined);
    setError('');
  }
  async function submit() {
    setBusy(true);
    setError('');
    try {
      const result = await api.request<Impact>('/vendor/availability/' + (impact ? 'apply' : 'preview'), {
        method: 'POST', body: JSON.stringify({ ...input, token: impact?.token })
      });
      if (impact) saved(result.slots + (result.slots === 1 ? ' slot ' : ' slots ') + (blocking ? 'closed.' : 'reopened.') + ' Existing bookings are unchanged.');
      else setImpact(result);
    } catch (e) { setImpact(undefined); setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <Dialog title={verb} cancel={cancel} busy={busy}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <fieldset disabled={busy}>
        {input.dates ? <p>{dateRanges(input.dates)} {input.slot && ' · ' + input.slot}</p> :
          <div className="av-pair">
            <label>From<input type="date" required min={today} value={input.from} onChange={e => change({ from: e.target.value, to: e.target.value > input.to ? e.target.value : input.to })} /></label>
            <label>To<input type="date" required min={input.from} value={input.to} onChange={e => change({ to: e.target.value })} /></label>
          </div>}
        {input.scheduleId ? <p>{product?.name} · {plan?.option} · All rates sharing this schedule</p> :
          <label>Products<select value={input.productId} onChange={e => change({ productId: e.target.value })}>
            <option value="ALL">All live products in this workspace</option>
            {products.map(p => <option key={p.id} value={p.id} disabled={!p.plans.length}>{p.name} · {p.code}</option>)}
          </select></label>}
        <label>Reason (private)<select value={input.reason} onChange={e => change({ reason: e.target.value })}>
          {['Holiday', 'Vehicle maintenance', 'Weather', 'Private event', 'Schedule change'].map(r => <option key={r}>{r}</option>)}
        </select></label>
        <p>{blocking ? 'Existing bookings stay active. Contact affected guests before closing. Refunds follow your cancellation policy.'
          : 'Only slots closed in Availability will reopen. Blackouts and separate inventory restrictions stay in place.'}</p>
        {impact && <section className="av-impact" aria-live="polite">
          <strong>{impact.slots} {impact.slots === 1 ? 'slot' : 'slots'} · {impact.confirmed} booked · {impact.held} held</strong>
          {!impact.slots && <p>No matching slots to {blocking ? 'close' : 'reopen'} on these dates.</p>}
          {impact.products.map(p => <div key={p.id}>{p.name} ({p.slots})</div>)}
          <b>{impact.bookings.length ? 'Affected bookings' : 'No affected bookings'}</b>
          {impact.bookings.map(b => <div key={b.bookingCode}>{b.bookingCode} · {b.status.replaceAll('_', ' ')} · {b.product} · {dayName(b.date)} · {b.time}</div>)}
          {blocking && !!(impact.bookings.length || impact.confirmed) && <label><input type="checkbox" required /> I have contacted the affected guests.</label>}
        </section>}
        {error && <ErrorBox error={error} />}
        <div className="av-tools">
          <button className="btn primary" disabled={impact?.slots === 0}>{busy ? 'Checking…' : impact ? 'Confirm ' + verb.toLowerCase() : 'Preview impact'}</button>
          <button className="btn" type="button" onClick={cancel}>Cancel</button>
        </div>
      </fieldset>
    </form>
  </Dialog>;
}

export function EditDialog({ product, entries, cancel, saved }: Actions & { product: Product; entries: Entry[] }) {
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const values = entries.map(details);
  const tickets = [...new Set(values.flatMap(v => Object.keys(v.base)))].sort((a, b) => Number(b === 'ADULT') - Number(a === 'ADULT'));
  const dates = [...new Set(values.map(v => v.date))];
  const one = entries.length === 1;
  const slots = [...new Set(entries.map(e => slotTitle(e.row)))];
  const title = one ? dayName(dates[0]) + ' · ' + slots[0] : 'Edit price & spots';
  const edits = entries.map(e => editFor(e, draft)).filter((e): e is Edit => !!e);
  const unit = entries[0].calendar.capacityUnit === 'PERSON' ? 'Spots' : 'Units';
  function amount(key: string) {
    return draft.prices?.[key] ?? commonValue(values.map(v => {
      if (draft.percent != null) return priceAfterPercent(v.base[key], draft.percent);
      if (draft.prices?.ADULT && Number(v.actual.ADULT) > 0)
        return Math.round(Number(v.actual[key]) * Number(draft.prices.ADULT) / Number(v.actual.ADULT) * 100) / 100;
      return v.actual[key];
    }));
  }
  async function save(reset = false) {
    setBusy(true);
    setError('');
    try {
      const changes = reset ? entries.map((e, i) => ({ date: values[i].date, slot: e.row.sessionKey, prices: {}, capacity: null })) : edits;
      await api.request(pathFor(product, entries[0].plan), { method: 'PATCH', body: JSON.stringify({ published: true, edits: changes }) });
      saved((reset ? 'Normal prices and capacity restored for ' : 'Changes saved for ') + changes.length + (changes.length === 1 ? ' slot.' : ' slots.'));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <Dialog title={title} busy={busy} cancel={cancel}>
    <form onSubmit={e => { e.preventDefault(); void save(); }}>
      <fieldset disabled={busy}>
        <p>{product.name} · {entries[0].plan.option} · {entries[0].plan.name}</p>
        {!one && <strong>{dateRanges(dates)} · {entries.length} slots · {slots.join(', ')}</strong>}
        {tickets.map(t => <label key={t}>{ticketTitle(t, values[0].basis)} price (₹)
          <input type="number" min="0" step="0.01" placeholder="Varies" value={amount(t)}
            onChange={e => setDraft({ ...draft, prices: { ...draft.prices, [t]: e.target.value } })} /></label>)}
        <label>{unit} {one ? 'for this slot' : 'per slot'}<input type="number" min="0" step="1" max="100000" placeholder="Varies"
          value={draft.capacity ?? commonValue(entries.map(e => e.row.inventoryState?.totalCapacity))}
          onChange={e => setDraft({ ...draft, capacity: e.target.value })} /></label>
        {!!tickets.length && <details><summary>Adjust all tickets by percentage</summary>
          <label>Change from normal prices (%)<input type="number" min="-100" step="any" placeholder="e.g. 10 or -5" value={draft.percent ?? ''}
            onChange={e => setDraft({ capacity: draft.capacity, percent: e.target.value === '' ? undefined : Number(e.target.value) })} /></label></details>}
        <p>{one ? 'Only this date and slot.' : 'Only the listed slots.'} Capacity applies to all rates sharing the slot. {tickets.includes('ADULT') && tickets.length > 1 && 'Other tickets follow the adult price proportionally unless edited separately. '}Clear a field to use its normal value.</p>
        {error && <ErrorBox error={error} />}
        <div className="av-tools">
          <button className="btn primary" disabled={!edits.length}>{busy ? 'Saving…' : 'Save'}</button>
          <button className="btn" type="button" onClick={cancel}>Cancel</button>
          {values.some(v => v.changed) && <button type="button" className="btn" onClick={() => void save(true)}>Reset prices &amp; spots</button>}
        </div>
      </fieldset>
    </form>
  </Dialog>;
}
