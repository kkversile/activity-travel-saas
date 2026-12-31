import { useAppUpdateBlock } from '../updates/updateBlockers';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Field, money, Panel } from '../components/Ui';
import './booking-payment.css';

export type Result = 'CAPTURE' | 'FAIL' | 'PEND';
export type Attempt = { state: string; version: number; method: string; reference: string };
const methods = { UPI: 'UPI', CARD: 'Credit / debit card', NET_BANKING: 'Net banking' };

export function Checkout({
  amount,
  attempt,
  busy,
  onSubmit,
  disabled,
}: {
  amount: string;
  attempt?: Attempt;
  busy: boolean;
  onSubmit: (method: string, outcome: Result) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState(attempt?.method ?? 'UPI');
  const pending = attempt?.state === 'PENDING';
  useAppUpdateBlock(open || busy || pending ? 'quiet' : false);
  return (
    <section className="booking-pay" aria-label="Booking payment">
      <div className="bp-row">
        <span className="bp-tag">Test gateway</span>
        <strong>{amount}</strong>
        {!open && (
          <button className="btn primary" type="button" disabled={disabled} onClick={() => setOpen(true)}>
            Proceed to payment
          </button>
        )}
      </div>
      <p>No money moves. A successful payment creates a booking and reserves demo inventory.</p>
      {open && (
        <>
          {attempt && (
            <p role="status">
              {pending
                ? 'Pending verification. Choose the final payment outcome.'
                : 'Payment failed. Retry the same order.'}{' '}
              <small>{attempt.reference}</small>
            </p>
          )}
          <div className="bp-row">
            {Object.entries(methods).map(([key, label]) => (
              <button
                type="button"
                key={key}
                className="btn"
                disabled={busy || pending}
                aria-pressed={method === key}
                onClick={() => setMethod(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="bp-row">
            <button
              type="button"
              className="btn primary"
              disabled={disabled}
              onClick={() => onSubmit(method, 'CAPTURE')}
            >
              {pending ? 'Verify success' : 'Simulate success'}
            </button>
            {!pending && (
              <button type="button" className="btn" disabled={disabled} onClick={() => onSubmit(method, 'PEND')}>
                Simulate pending
              </button>
            )}
            <button type="button" className="btn" disabled={disabled} onClick={() => onSubmit(method, 'FAIL')}>
              Simulate failure
            </button>
          </div>
        </>
      )}
    </section>
  );
}

type Config = {
  autoReject: boolean;
  autoExpiry: boolean;
  autoWeather: boolean;
  autoDirectWeather: boolean;
  autoCustomerFull: boolean;
  autoCustomerPartial: boolean;
  autoRetry: boolean;
  retryLimit: number;
  notifyFinance: boolean;
  enabled: boolean; trigger: string; weekday: number; cycle: string };
export function GatewaySettings() {
  const [config, setConfig] = useState<Config>();
  const [draft, set] = useState<Config>();
  const [busy, working] = useState(false);
  const [msg, notice] = useState('');
  useEffect(() => {
    if (window.location.origin === 'https://demo.dhisoft.in')
      void api
        .request<Config>('/admin/payment-gateway')
        .then((c) => {
          setConfig(c);
          set(c);
        })
        .catch(() => notice('Could not load payment settings.'));
  }, []);
  async function save() {
    working(true);
    notice('');
    try {
      const c = await api.request<Config>('/admin/payment-gateway', {
        method: 'POST',
        body: JSON.stringify(draft),
      });
      setConfig(c);
      set(c);
      notice('Gateway settings saved.');
    } catch (e) {
      notice(String(e));
    } finally {
      working(false);
    }
  }
  if (!config || !draft) return msg ? <p role="alert">{msg}</p> : null;
  return (
    <details className="booking-pay">
      <summary>Payment gateway · {config.enabled ? 'Mock payments and transfers' : 'Disabled'}</summary>
      <div className="bp-row">
        <label>
          Booking payments
          <select
            value={draft.enabled ? 'mock' : 'off'}
            onChange={(e) => set({ ...draft, enabled: e.target.value === 'mock' })}
          >
            <option value="off">Disabled</option>
            <option value="mock">Mock gateway</option>
          </select>
        </label>
        <label>
          Default eligibility
          <select value={draft.trigger} onChange={(e) => set({ ...draft, trigger: e.target.value })}>
            <option value="CONFIRMED">Booking confirmation</option>
            <option value="REDEEMED">Voucher redemption</option>
            <option value="COMPLETED">Service completion</option>
          </select>
        </label>
        <label>
          Batch schedule
          <select value={draft.cycle} onChange={(e) => set({ ...draft, cycle: e.target.value })}>
            <option value="WEEKLY">Weekly</option>
            <option value="IMMEDIATE">When eligible</option>
          </select>
        </label>
        {draft.cycle === 'WEEKLY' && (
          <label>
            Settlement day (IST)
            <select value={draft.weekday} onChange={(e) => set({ ...draft, weekday: Number(e.target.value) })}>
              {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((w, i) => (
                <option key={w} value={i}>
                  {w}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <fieldset className="bp-auto">
        <legend>Automatic refunds</legend>
        <p>Changes apply to future decisions on captured test payments. Partial refunds split the cancellation charge in the original vendor and Voya proportions.</p>
        <div className="bp-row">
          {([['autoReject','Vendor rejects a pending booking'],['autoExpiry','Confirmation expires'],
            ['autoWeather','Guest chooses a full weather refund'],
            ['autoDirectWeather','Vendor cancels under a full weather refund policy'],
            ['autoCustomerFull','Customer cancellation · Full refund'],
            ['autoCustomerPartial','Customer cancellation · Partial refund'],
            ['autoRetry','Retry failed refunds'],['notifyFinance','Alert Finance on final failure']] as const).map(([key,label]) =>
            <label key={key}><input type="checkbox" checked={!!draft[key]} onChange={e=>set({...draft,[key]:e.target.checked})} />{label}</label>)}
          {draft.autoRetry && <label>Maximum retries
            <select value={draft.retryLimit} onChange={e=>set({...draft,retryLimit:Number(e.target.value)})}>
              {[1,2,3,4,5].map(n=><option key={n}>{n}</option>)}
            </select></label>}
        </div>
      </fieldset>
      <div className="bp-row">
        <button className="btn primary" type="button" disabled={busy} onClick={() => void save()}>
          Save gateway settings
        </button>
      </div>
      <p>
        Voya collects simulated INR payments. The vendor policy takes precedence. One payout per outlet per week. A
        different approver must authorize transfers. Bank exports are blocked.
      </p>
      {msg && <p role="status">{msg}</p>}
    </details>
  );
}

type Payment = {
  id: string;
  title: string;
  code?: string;
  amount: string;
  reservation?: { cancellation?: { refund?: { status: string; amount: string } } };
  events: { amount?:string|null; createdAt: string; state: string; reference: string; method: string }[];
};
export function PaymentHistory() {
  const [rows, setRows] = useState<Payment[]>([]);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);

  useEffect(() => {
    let active = true;
    void api.request<Payment[]>('/agent/payment-history').then((result) => {
      if (active && Array.isArray(result)) setRows(result);
    }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { active = false; };
  }, []);

  const entries = rows.flatMap((row) => row.events.map((event) => ({ row, event })));
  const methods = [...new Set(entries.map(({ event }) => event.method))].sort();
  const statuses = [...new Set(entries.map(({ event }) => event.state))].sort();
  const keyword = search.trim().toLowerCase();
  const filtered = entries.filter(({ row, event }) => {
    const date = event.createdAt.slice(0, 10);
    return (!method || event.method === method) && (!status || event.state === status)
      && (!from || date >= from) && (!to || date <= to)
      && [row.code, row.title, event.reference].some((value) => value?.toLowerCase().includes(keyword));
  });
  const last = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, last);
  const label = (value: string) => value.replaceAll('_', ' ');

  return <Panel title="Payment history">
    <div className="agent-booking-filters">
      <Field label="Search payment or booking"><input type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Reference or activity" /></Field>
      <Field label="Payment method"><select value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }}>
        <option value="">All methods</option>{methods.map((item) => <option key={item} value={item}>{label(item)}</option>)}
      </select></Field>
      <Field label="Payment status"><select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
        <option value="">All statuses</option>{statuses.map((item) => <option key={item} value={item}>{label(item)}</option>)}
      </select></Field>
      <Field label="Transaction date from"><input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></Field>
      <Field label="Transaction date to"><input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></Field>
    </div>
    {error && <ErrorBox error={error} />}
    <div className="agent-table-wrap"><table className="agent-table">
      <thead><tr><th>Booking</th><th>Activity</th><th>Method</th><th>Amount</th><th>Status</th><th>Reference</th></tr></thead>
      <tbody>{filtered.slice((current - 1) * size, current * size).map(({ row, event }) => <tr key={event.reference}>
        <td>{row.code || 'No booking'}<br /><small>{new Date(event.createdAt).toLocaleString('en-IN')}</small></td>
        <td>{row.title}</td><td>{label(event.method)}</td>
        <td>{money(event.amount ?? (event.state.includes('REFUND') ? row.reservation?.cancellation?.refund?.amount ?? row.amount : row.amount), 'INR')}</td>
        <td>{label(event.state)} <small>Test</small></td><td>{event.reference}</td>
      </tr>)}</tbody>
    </table></div>
    {!filtered.length && !error && <div className="agent-empty">No payment transactions match these filters.</div>}
    <div className="agent-pagination">
      <label>Rows per page <select value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1); }}>
        {[10, 25, 50].map((item) => <option key={item}>{item}</option>)}
      </select></label>
      <button className="btn small" disabled={current <= 1} onClick={() => setPage(current - 1)}>Previous</button>
      <span role="status">Page {current} of {last} · {filtered.length} transactions</span>
      <button className="btn small" disabled={current >= last} onClick={() => setPage(current + 1)}>Next</button>
    </div>
  </Panel>;
}
