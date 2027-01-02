import { useAppUpdateBlock } from '../updates/updateBlockers';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Field, money, Panel } from '../components/Ui';
import { AgentQueue, AgentQueueDetail, AgentQueuePager } from './AgentQueue';
import { useAgentDateRangeValidation } from './agent-date-range';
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
  events: { amount?: string | null; createdAt: string; state: string; reference: string; method?: string | null }[];
};
type PaymentEntry = { row: Payment; event: Payment['events'][number] };
const emptyPaymentFilters = { query: '', method: '', status: '', from: '', to: '' };
const paymentLabel = (value?: string | null) => value?.replaceAll('_', ' ') || 'Not recorded';
const paymentDate = (value: string) => new Date(value).toLocaleString('en-IN', { timeZone: 'UTC' });
const postedRefund = (state: string) => state === 'REFUNDED' || state === 'PARTIALLY_REFUNDED';
function paymentAmount({ row, event }: PaymentEntry) {
  const refund = row.reservation?.cancellation?.refund;
  const amount = event.amount ?? (postedRefund(event.state) && refund?.status === 'CONFIRMED' ? refund.amount
    : event.state.includes('REFUND') ? null : row.amount);
  return amount == null ? 'Not recorded' : money(amount, 'INR');
}

function postedPaymentTotals(entries: PaymentEntry[]) {
  const totals = { captured: 0, refunded: 0, incomplete: false };
  const counted = new Set<string>();
  for (const { row, event } of entries) {
    const refundEvent = postedRefund(event.state);
    if (counted.has(event.reference) || (!refundEvent && event.state !== 'CAPTURED')) continue;
    counted.add(event.reference);
    const persistedRefund = row.reservation?.cancellation?.refund;
    const amount = event.amount ?? (refundEvent
      ? persistedRefund?.status === 'CONFIRMED' ? persistedRefund.amount : undefined
      : row.amount);
    const paise = amount ? Math.round(Number(amount) * 100) : NaN;
    if (!Number.isSafeInteger(paise) || paise < 0) {
      totals.incomplete = true;
      continue;
    }
    if (refundEvent) totals.refunded += paise;
    else totals.captured += paise;
  }
  return totals;
}

export function PaymentHistory({ active = true }: { active?: boolean } = {}) {
  const [rows, setRows] = useState<Payment[] | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(emptyPaymentFilters);
  const [filters, setFilters] = useState(emptyPaymentFilters);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [replayAnimation, setReplayAnimation] = useState(false);
  const [selection, setSelection] = useState<PaymentEntry | null>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const dateRange = useAgentDateRangeValidation(draft);

  useEffect(() => { if (!active) setSelection(null); }, [active]);

  useEffect(() => {
    const controller = new AbortController();
    void api.request<Payment[]>('/agent/payment-history', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setRows(Array.isArray(result) ? result : []);
    }).catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => controller.abort();
  }, []);

  const entries = (rows ?? []).flatMap(row => row.events.map(event => ({ row, event })));
  const methods = [...new Set(entries.flatMap(({ event }) => event.method ? [event.method] : []))].sort();
  const statuses = [...new Set(entries.map(({ event }) => event.state))].sort();
  const keyword = filters.query.trim().toLowerCase();
  const filtered = entries.filter(({ row, event }) => {
    const date = event.createdAt.slice(0, 10);
    return (!filters.method || event.method === filters.method) && (!filters.status || event.state === filters.status)
      && (!filters.from || date >= filters.from) && (!filters.to || date <= filters.to)
      && (!keyword || [row.code, row.title, event.reference].some(value => value?.toLowerCase().includes(keyword)));
  });
  const totals = postedPaymentTotals(filtered);

  return <Panel title="Payment history">
    <p className="agent-history-scope">Shows up to 100 recent orders from the test gateway. Date filters use UTC.</p>
    <form ref={dateRange.formRef} className="agent-queue-filters" onSubmit={event => {
      event.preventDefault();
      if (!dateRange.validate()) return;
      setFilters(draft);
      setReplayAnimation(previous => !previous);
      setPage(1);
    }}>
      <Field label="Search payment or booking"><input ref={searchInput} type="search" value={draft.query}
        onChange={event => setDraft({ ...draft, query: event.target.value })} placeholder="Reference or activity" /></Field>
      <Field label="Payment method"><select value={draft.method} onChange={event => setDraft({ ...draft, method: event.target.value })}>
        <option value="">All methods</option>{methods.map(method => <option key={method} value={method}>{paymentLabel(method)}</option>)}
      </select></Field>
      <Field label="Payment status"><select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value })}>
        <option value="">All statuses</option>{statuses.map(status => <option key={status} value={status}>{paymentLabel(status)}</option>)}
      </select></Field>
      <Field label="Transaction date from"><input type="date" value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value })} /></Field>
      <Field label="Transaction date to" error={dateRange.endDateError}><input type="date" value={draft.to}
        onChange={event => setDraft({ ...draft, to: event.target.value })} /></Field>
      <div className="agent-queue-actions">
        <button type="submit" className="btn primary">Apply filters</button>
        <button type="button" className="btn" onClick={() => {
          dateRange.reset();
          setDraft(emptyPaymentFilters);
          setFilters(emptyPaymentFilters);
          setPage(1);
          searchInput.current?.focus();
        }}>Clear</button>
      </div>
    </form>
    {error && <ErrorBox error={error} />}
    {!rows && !error && <p className="agent-empty">Loading transactions…</p>}
    {rows && <div className="agent-kpis agent-history-totals">
      <article><small>Payments collected</small><strong>{money(totals.captured / 100, 'INR')}</strong>
        <span>Captured test payments in this view</span></article>
      <article><small>Refunds issued</small><strong>{money(totals.refunded / 100, 'INR')}</strong>
        <span>{totals.incomplete ? 'Some posted amounts were unavailable' : 'Posted test refunds in this view'}</span></article>
    </div>}
    <h3 ref={resultsHeading} tabIndex={-1}>Payment transactions</h3>
    {rows && !filtered.length && <p className="agent-empty">No payment transactions match these filters.</p>}
    <AgentQueue name="Payment transactions" rows={filtered.slice((page - 1) * size, page * size)}
      replayAnimation={replayAnimation}
      rowKey={({ row, event }) => row.id + ':' + event.reference + ':' + event.state}
      columns={[
        { label: 'Reference', render: ({ event }) => <span className="agent-mono">{event.reference}</span> },
        { label: 'Booking', render: ({ row }) => <>{row.code || 'No booking'}<small>{row.title}</small></> },
        { label: 'Method', render: ({ event }) => <>{paymentLabel(event.method)}<small>{paymentDate(event.createdAt)} UTC</small></> },
        { label: 'Amount', render: paymentAmount },
        { label: 'Status', render: ({ event }) => <><Badge value={event.state} /><small>Test</small></> },
        { label: 'Actions', render: entry => <button type="button" className="btn small" onClick={() => setSelection(entry)}>View details</button> },
      ]} />
    <AgentQueuePager page={page} size={size} count={filtered.length} onPage={setPage} resultsHeading={resultsHeading}
      onSize={next => { setSize(next); setPage(1); }} />
    {active && selection && <AgentQueueDetail title={selection.event.reference} onClose={() => setSelection(null)} fields={[
      ['Booking', selection.row.code || 'No booking'], ['Activity', selection.row.title],
      ['Transaction date', paymentDate(selection.event.createdAt) + ' UTC'], ['Method', paymentLabel(selection.event.method)],
      ['Status', <Badge value={selection.event.state} />], ['Amount', paymentAmount(selection)], ['Gateway', 'Test'],
    ]} />}
  </Panel>;
}
