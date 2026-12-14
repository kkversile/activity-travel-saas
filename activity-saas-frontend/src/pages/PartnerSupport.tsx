import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, Panel } from '../components/Ui';

export type SupportStatus = 'OPEN' | 'WAITING_VENDOR' | 'INVESTIGATING' | 'RESOLVED';
export type SupportSource = 'VENDOR' | 'AGENT' | 'DISPUTE';
export type SupportMessage = { id: string; authorName: string; fromStaff: boolean; body: string; createdAt: string };
type Ticket = {
  id: string; code: string; subject: string; topic: keyof typeof topics; status: SupportStatus; updatedAt: string;
  tenant?: { name: string };
};
type Detail = Ticket & { bookingId?: string | null; messages: SupportMessage[] };
const topics = { BOOKING: 'Booking', PAYMENT: 'Payment or payout', PRODUCT: 'Product or listing', AGREEMENT: 'Agreement', TECHNICAL: 'Technical issue' };
export const supportStatusLabels: Record<SupportStatus, string> = { OPEN: 'Open', WAITING_VENDOR: 'Waiting on reply', INVESTIGATING: 'Investigating', RESOLVED: 'Resolved' };
const time = (value: string) => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const initial = { subject: '', topic: 'BOOKING', bookingCode: '', body: '' };

export function SupportMessages({ messages, source }: { messages: SupportMessage[]; source: SupportSource }) {
  return <ol className="support-messages">{messages.map(message => <li key={message.id} className={message.fromStaff ? 'support-staff' : ''}>
    <b>{message.authorName}</b> <small>{message.fromStaff ? 'Voya Support' : source === 'AGENT' ? 'Travel agent' : source === 'DISPUTE' ? 'Dispute' : 'Vendor'} · {time(message.createdAt)}</small>
    <p>{message.body}</p>
  </li>)}</ol>;
}

export default function PartnerSupport({ agent = false, readOnly = false }: { agent?: boolean; readOnly?: boolean }) {
  const path = (agent ? '/agent' : '/vendor') + '/support/tickets';
  const [tickets, setTickets] = useState<Ticket[]>();
  const [ticket, setTicket] = useState<Detail>();
  const [form, setForm] = useState(initial);
  const [reply, setReply] = useState('');
  const [filter, setFilter] = useState<'' | SupportStatus>('');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const query = filter ? '?status=' + filter : '';
  async function load(older?: Ticket) {
    const join = query ? '&' : '?';
    const rows = await api.request<Ticket[]>(path + query + (older ? join + new URLSearchParams({ before: older.updatedAt, beforeId: older.id }) : ''));
    setTickets(current => older ? [...(current ?? []), ...rows] : rows);
    setMore(rows.length === 50);
  }
  useEffect(() => {
    let active = true;
    setTickets(undefined);
    setError('');
    api.request<Ticket[]>(path + query).then(rows => { if (active) { setTickets(rows); setMore(rows.length === 50); } })
      .catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [path, query]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  const select = (row: Detail) => {
    setTicket(row);
    setReply('');
  };
  function create(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const row = await api.request<Detail>(path, { method: 'POST', body: JSON.stringify(form) });
      setForm(initial);
      select(row);
      await load();
    });
  }
  function send(event: FormEvent) {
    event.preventDefault();
    if (!ticket) return;
    void run(async () => {
      select(await api.request<Detail>(path + '/' + ticket.id + '/replies', {
        method: 'POST', body: JSON.stringify({ body: reply.trim() }),
      }));
      await load();
    });
  }
  return <section className="support-workspace">
    {error && <ErrorBox error={error} />}
    <div className="partner-page-grid support-columns">
      <div className="partner-page-column">
        {!readOnly && <Panel title="Raise a request"><form className="partner-growth-fields" onSubmit={create}>
          <label>Topic<select value={form.topic} onChange={event => setForm({ ...form, topic: event.target.value })}>
            {Object.entries(topics).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Booking ID (optional)<input maxLength={45} value={form.bookingCode} onChange={event => setForm({ ...form, bookingCode: event.target.value })} /></label>
          <label>Subject<input required minLength={3} maxLength={120} value={form.subject} onChange={event => setForm({ ...form, subject: event.target.value })} /></label>
          <label>What do you need?<textarea required minLength={3} maxLength={4000} rows={4} value={form.body} onChange={event => setForm({ ...form, body: event.target.value })} /></label>
          <button className="btn primary" disabled={busy}>Send request</button>
        </form></Panel>}
        <Panel title="Your requests">
          <label className="partner-growth-fields">Status<select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
            <option value="">All statuses</option>{Object.entries(supportStatusLabels).map(([key, label]) => <option key={key} value={key}>{key === 'WAITING_VENDOR' ? 'Voya is waiting for your reply' : label}</option>)}
          </select></label>
          {!tickets && !error && <Loading text="Loading requests…" />}
          {tickets?.length === 0 && <p className="empty">No requests match this view.</p>}
          <ul className="support-list">{tickets?.map(row => <li key={row.id}>
            <button type="button" className="btn" aria-pressed={ticket?.id === row.id} disabled={busy}
              onClick={() => void run(async () => select(await api.request<Detail>(path + '/' + row.id)))}>
              <span><b>{row.subject}</b><small>{row.code} · {row.tenant?.name || topics[row.topic]}</small></span>
              <Badge value={row.status === 'WAITING_VENDOR' ? 'Waiting for your reply' : supportStatusLabels[row.status]} />
            </button>
          </li>)}</ul>
          {more && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => load(tickets?.at(-1)))}>Older requests</button>}
        </Panel>
      </div>
      <Panel title={ticket ? ticket.subject : 'Conversation'}>
        {!ticket ? <p className="empty">Select a request to see its messages.</p> : <>
          <p>{ticket.code} · {topics[ticket.topic]} {ticket.bookingId && ' · Booking linked'} <Badge value={ticket.status === 'WAITING_VENDOR' ? 'Waiting for your reply' : supportStatusLabels[ticket.status]} /></p>
          <SupportMessages messages={ticket.messages} source={agent ? 'AGENT' : 'VENDOR'} />
          {!readOnly && <form className="partner-growth-fields" onSubmit={send}>
            <label>{ticket.status === 'RESOLVED' ? 'Reply to reopen' : 'Reply'}<textarea maxLength={4000} rows={3} value={reply} onChange={event => setReply(event.target.value)} /></label>
            <button className="btn primary" disabled={busy || !reply.trim()}>Send reply</button>
          </form>}
        </>}
      </Panel>
    </div>
  </section>;
}
