import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { money } from '../components/Ui';
import './test-payments.css';

type Config = { enabled: boolean; trigger: string; cycle: string; weekday: number };
type Entry = { action: string; reference: string; state: string; createdAt: string; method?: string };
type Order = {
  id: string;
  title: string;
  mode: string;
  booking: string;
  state: string;
  version: number;
  amount: string;
  vendorNet?: string;
  method?: string;
  deadline?: string;
  dueAt?: string;
  createdAt: string;
  actions: string[];
  events: Entry[];
};
type Snapshot = { available: boolean; configure: boolean; create: boolean; config: Config; rows: Order[] };
type Props = {
  role: 'vendor' | 'admin' | 'agent';
  checkout?: () => unknown;
  disabled?: boolean;
  onTesting?: (active: boolean) => void;
};
const words = (s: string) =>
  s
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/^./, (c) => c.toUpperCase());
const options = {
  UPI: 'UPI',
  CARD: 'Credit / debit card',
  NET_BANKING: 'Net banking',
  AGENT_WALLET: 'Agent wallet',
};
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const labels: Record<string, string> = {
  CAPTURE: 'Simulate success',
  FAIL: 'Simulate failure',
  PEND: 'Simulate pending',
  APPROVE: 'Approve booking',
  REJECT: 'Reject & request refund',
  CANCEL_WEATHER: 'Cancel for weather',
  REDEEM: 'Redeem test voucher',
  COMPLETE: 'Complete service',
  EXPIRE: 'Simulate expiry',
  APPROVE_REFUND: 'Approve refund',
  REFUND: 'Send test refund',
  FAIL_REFUND: 'Simulate refund failure',
  ADVANCE_WEEK: 'Simulate due date & prepare',
  PREPARE: 'Prepare settlement',
  APPROVE_PAYOUT: 'Approve payout',
  PAY: 'Simulate bank transfer',
  FAIL_PAYOUT: 'Simulate transfer failure',
  RECONCILE: 'Reconcile transfer',
};
const stamp = (s: string) =>
  new Date(s).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
const code = (o: Order) => o.id.slice(0, 8).toUpperCase();
const enabledHost = () => window.location.origin === 'https://demo.dhisoft.in';
const endpoint = (path = '') =>
  '/payment-sandbox' + path + (api.activeOutletId ? '?outletId=' + encodeURIComponent(api.activeOutletId) : '');
const post = <T,>(path: string, data: unknown, key?: string) =>
  api.request<T>(endpoint(path), {
    method: 'POST',
    body: JSON.stringify(data),
    headers: key ? { 'Idempotency-Key': key } : undefined,
  });
function report(rows: Order[]) {
  const values = rows.flatMap((o) =>
    o.events.map((e) =>
      [
        o.id,
        e.createdAt,
        e.reference,
        e.action,
        e.state,
        e.method || '',
        o.booking,
        o.amount,
        o.vendorNet || '',
      ].join(','),
    ),
  );
  const url = URL.createObjectURL(
    new Blob(
      [
        [
          'Test order,UTC,Mock reference,Action,Result,Method,Current booking,Gross INR,Vendor net INR',
          ...values,
        ].join('\r\n'),
      ],
      { type: 'text/csv' },
    ),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'voya-test-transactions.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ConfigForm({ config, save, busy }: { config: Config; save: (v: Config) => void; busy: boolean }) {
  const [draft, set] = useState(config);
  return (
    <details open={!config.enabled} className="tp-settings">
      <summary>Gateway settings · {config.enabled ? 'Mock enabled' : 'Disabled'}</summary>
      <div className="tp-tools">
        <label>
          Payment provider
          <select
            value={draft.enabled ? 'mock' : 'off'}
            onChange={(e) => set({ ...draft, enabled: e.target.value === 'mock' })}
          >
            <option value="off">Disabled</option>
            <option value="mock">Mock gateway</option>
          </select>
        </label>
        <label>
          Settle after
          <select value={draft.trigger} onChange={(e) => set({ ...draft, trigger: e.target.value })}>
            <option value="CONFIRMED">Confirmation</option>
            <option value="REDEEMED">Redemption</option>
            <option value="COMPLETED">Service completion</option>
          </select>
        </label>
        <label>
          Settlement cycle
          <select value={draft.cycle} onChange={(e) => set({ ...draft, cycle: e.target.value })}>
            <option value="WEEKLY">Weekly</option>
            <option value="IMMEDIATE">On demand</option>
          </select>
        </label>
        {draft.cycle === 'WEEKLY' && (
          <label>
            Day (IST)
            <select value={draft.weekday} onChange={(e) => set({ ...draft, weekday: Number(e.target.value) })}>
              {weekdays.map((w, i) => (
                <option key={w} value={i}>
                  {w}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn primary" disabled={busy} onClick={() => save(draft)}>
          Save test settings
        </button>
      </div>
      <p>
        Voya collects in test mode. Refunds and transfers require approval. Schedule changes apply to new orders.
      </p>
    </details>
  );
}

export default function TestPayments({ role, checkout, disabled, onTesting }: Props) {
  const [data, setData] = useState<Snapshot>();
  const [open, setOpen] = useState(false);
  const [id, select] = useState('');
  const [method, setMethod] = useState('UPI');
  const [mode, setMode] = useState('INSTANT');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState('');
  const key = useRef('');
  const generation = useRef(0);
  const outlet = api.activeOutletId;
  const refresh = useCallback(async () => {
    const token = ++generation.current;
    const result = await api.request<Snapshot>(endpoint());
    if (token === generation.current) setData(result);
  }, [outlet]);
  useEffect(() => {
    if (!enabledHost()) return;
    setData(undefined);
    void refresh().catch(() => {});
    return () => {
      generation.current++;
    };
  }, [refresh]);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh().catch(() => setError('Refresh to reconnect.'));
    }, 12000);
    return () => clearInterval(timer);
  }, [open, refresh]);
  useEffect(() => {
    if (!checkout || !onTesting || !open) return;
    onTesting(true);
    return () => onTesting(false);
  }, [open, onTesting, Boolean(checkout)]);
  if (!data?.available || (checkout && !data.create)) return null;
  const rows = data.rows;
  const current = rows.find((o) => o.id === id) || (!checkout ? rows[0] : undefined);
  const filtered = rows.filter((o) =>
    [o.title, code(o), o.state, o.booking]
      .join(' ')
      .toLowerCase()
      .replaceAll('_', ' ')
      .includes(query.toLowerCase().trim()),
  );
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Refresh to retry.');
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  function start() {
    setOpen(true);
    void run(async () => {
      key.current ||= crypto.randomUUID();
      const result = await post<{ id: string }>(
        checkout ? '/checkout' : '/practice',
        checkout ? checkout() : { mode },
        key.current,
      );
      key.current = '';
      select(result.id);
      setQuery('');
    });
  }
  const sum = (states: string[], net = false) =>
    money(
      rows.reduce((n, o) => n + (states.includes(o.state) ? Number(net ? o.vendorNet : o.amount) : 0), 0),
      'INR',
    );
  return (
    <section className="tp" aria-label="Test payments">
      <div className="tp-bar">
        <span className="tp-tag">TEST MODE</span>
        <strong>{checkout ? 'Try checkout' : 'Test payments'}</strong>
        <span className="tp-sub">
          {checkout ? 'No charge or reservation' : rows.length + ' orders · separate from live balances'}
        </span>
        {checkout && !id && !open ? (
          <button type="button" className="btn" disabled={busy || disabled} onClick={start}>
            Test payment
          </button>
        ) : (
          <button
            type="button"
            className="btn small"
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
              if (!open) void run(async () => {});
            }}
          >
            {open ? (checkout ? 'Exit test checkout' : 'Collapse') : 'Open test payments'}
          </button>
        )}
      </div>
      {open && (
        <div className="tp-body">
          {data.configure && (
            <ConfigForm
              key={JSON.stringify(data.config)}
              config={data.config}
              busy={busy}
              save={(draft) =>
                void run(async () => {
                  await post('/config', draft);
                  setNotice('Test settings saved.');
                })
              }
            />
          )}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          {data.config.enabled && (
            <>
              {!checkout && (
                <div className="tp-tools">
                  {data.create && (
                    <>
                      <label>
                        Practice with last booking price
                        <select
                          value={mode}
                          onChange={(e) => {
                            setMode(e.target.value);
                            key.current = '';
                          }}
                        >
                          <option value="INSTANT">Instant confirmation</option>
                          <option value="VENDOR_CONFIRMATION">Vendor approval</option>
                        </select>
                      </label>
                      <button className="btn primary" disabled={busy} onClick={start}>
                        New test booking
                      </button>
                    </>
                  )}
                  {role !== 'agent' && (
                    <div className="tp-stats">
                      <span>
                        Ready to settle
                        <b>{sum(['ELIGIBLE', 'BATCH_READY', 'PAYOUT_APPROVED', 'PAYOUT_FAILED'], true)}</b>
                      </span>
                      <span>
                        Paid to vendor<b>{sum(['PAID', 'RECONCILED'], true)}</b>
                      </span>
                      <span>
                        Refunds due<b>{sum(['REFUND_REQUESTED', 'REFUND_APPROVED', 'REFUND_FAILED'])}</b>
                      </span>
                    </div>
                  )}
                  <button className="btn small" disabled={busy} onClick={() => void run(async () => {})}>
                    Refresh
                  </button>
                  <button className="btn small" disabled={!rows.length} onClick={() => report(rows)}>
                    Export test CSV
                  </button>
                </div>
              )}
              {!rows.length && !busy && <p>No test payments yet. Start at agent checkout or My bookings.</p>}
              {rows.length >= 100 && !checkout && (
                <p>Showing the 100 most recently updated test orders. Totals and export cover this list.</p>
              )}
              {current && (
                <div className={checkout ? '' : 'tp-layout'}>
                  {!checkout && (
                    <div className="tp-list">
                      <input
                        type="search"
                        placeholder="Search test bookings"
                        aria-label="Search test bookings"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                      {filtered.map((o) => (
                        <button
                          className="tp-item"
                          key={o.id}
                          aria-pressed={o === current}
                          onClick={() => {
                            select(o.id);
                            setNotice('');
                            setError('');
                          }}
                        >
                          <span>
                            TEST-{code(o)} · {money(o.amount, 'INR')}
                          </span>
                          <b>{o.title}</b>
                          <span>
                            {words(o.state)} · {stamp(o.createdAt)}
                          </span>
                        </button>
                      ))}
                      {!filtered.length && <p>No matching orders.</p>}
                    </div>
                  )}
                  <article className="tp-detail" key={current.id}>
                    <div className="tp-top">
                      <div>
                        <small>
                          TEST-{code(current)} · {words(current.mode)}
                        </small>
                        <h3>{current.title}</h3>
                      </div>
                      <div>
                        <strong>{money(current.amount, 'INR')}</strong>
                        {current.vendorNet != null && <small>Vendor net {money(current.vendorNet, 'INR')}</small>}
                      </div>
                    </div>
                    <div className="tp-status" aria-live="polite">
                      <span>{words(current.booking)}</span>
                      <span>{words(current.state)}</span>
                      {current.method && <span>{options[current.method as keyof typeof options]}</span>}
                    </div>
                    {current.deadline && (
                      <p>Respond by {stamp(current.deadline)} IST. Expiry requests a full refund.</p>
                    )}
                    {current.booking === 'CONFIRMED' && (
                      <p>Test voucher · TV-{code(current)} · Valid only in this simulation</p>
                    )}
                    {current.dueAt && (
                      <p>
                        Settlement{' '}
                        {current.state === 'ELIGIBLE'
                          ? 'due ' + stamp(current.dueAt) + ' IST'
                          : 'ST-' + code(current)}
                        {['PAID', 'RECONCILED'].includes(current.state) ? ' · Transfer PO-' + code(current) : ''}
                      </p>
                    )}
                    {current.state.startsWith('REFUND') && (
                      <p>
                        Full refund · RF-{code(current)} · {money(current.amount, 'INR')} to original test method
                      </p>
                    )}
                    {['OPEN', 'FAILED'].includes(current.state) && current.actions.length > 0 && (
                      <div className="tp-methods">
                        {Object.entries(options).map(([v, label]) => (
                          <button className="btn" key={v} aria-pressed={method === v} onClick={() => setMethod(v)}>
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="tp-tools">
                      {current.actions.map((action, i) => (
                        <button
                          className={'btn ' + (i === 0 ? 'primary' : '')}
                          key={action}
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              await post('/' + current.id + '/actions', {
                                version: current.version,
                                action,
                                method,
                              });
                              setNotice('Test transaction recorded.');
                            })
                          }
                        >
                          {labels[action]}
                        </button>
                      ))}
                    </div>
                    <small>No money moves. Test vouchers do not reserve inventory or admit guests.</small>
                    {!!current.events.length && (
                      <details className="tp-log" open>
                        <summary>Transaction history ({current.events.length})</summary>
                        {[...current.events].reverse().map((e) => (
                          <div key={e.reference} title={e.reference}>
                            <span>{stamp(e.createdAt)} IST</span>
                            <b>{words(e.action)}</b>
                            <span>{words(e.state)}</span>
                          </div>
                        ))}
                      </details>
                    )}
                  </article>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
