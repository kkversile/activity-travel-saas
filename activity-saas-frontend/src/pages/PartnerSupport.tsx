import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, Panel } from '../components/Ui';

type Status = 'OPEN' | 'WAITING_VENDOR' | 'RESOLVED';
type Ticket = {
  id: string; code: string; subject: string; topic: keyof typeof topics; status: Status; updatedAt: string;
  tenant?: { name: string };
};
type Detail = Ticket & { bookingId?: string | null; messages: { id: string; authorName: string; fromStaff: boolean; body: string; createdAt: string }[] };
const topics = { BOOKING: 'Booking', PAYMENT: 'Payment or payout', PRODUCT: 'Product or listing', AGREEMENT: 'Agreement', TECHNICAL: 'Technical issue' };
const statusLabels: Record<Status, string> = { OPEN: 'Open', WAITING_VENDOR: 'Waiting for vendor', RESOLVED: 'Resolved' };
const time = (value: string) => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const initial = { subject: '', topic: 'BOOKING', bookingCode: '', body: '' };

export default function PartnerSupport({ staff = false, readOnly = false }: { staff?: boolean; readOnly?: boolean }) {
  const path = (staff ? '/admin' : '/vendor') + '/support/tickets';
  const [tickets, setTickets] = useState<Ticket[]>();
  const [ticket, setTicket] = useState<Detail>();
  const [form, setForm] = useState(initial);
  const [reply, setReply] = useState('');
  const [filter, setFilter] = useState<'' | Status>('');
  const [status, setStatus] = useState<Status>('WAITING_VENDOR');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const query = filter ? '?status=' + filter : '';
  async function load(older?: string) {
    const join = query ? '&' : '?';
    const rows = await api.request<Ticket[]>(path + query + (older ? join + 'before=' + encodeURIComponent(older) : ''));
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
    setStatus(row.status === 'OPEN' ? 'WAITING_VENDOR' : row.status);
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
      select(await api.request<Detail>(path + '/' + ticket.id + (staff ? '' : '/replies'), {
        method: staff ? 'PATCH' : 'POST',
        body: JSON.stringify(staff ? { body: reply.trim() || undefined, status } : { body: reply.trim() }),
      }));
      await load();
    });
  }
  return <section className="support-workspace">
    {staff && <header className="admin-hero"><div><h2>Support tickets</h2><p className="muted">Reply to vendor requests and track their resolution.</p></div></header>}
    {error && <ErrorBox error={error} />}
    <div className="partner-page-grid support-columns">
      <div className="partner-page-column">
        {!staff && !readOnly && <Panel title="Raise a request"><form className="partner-growth-fields" onSubmit={create}>
          <label>Topic<select value={form.topic} onChange={event => setForm({ ...form, topic: event.target.value })}>
            {Object.entries(topics).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Booking ID (optional)<input maxLength={45} value={form.bookingCode} onChange={event => setForm({ ...form, bookingCode: event.target.value })} /></label>
          <label>Subject<input required minLength={3} maxLength={120} value={form.subject} onChange={event => setForm({ ...form, subject: event.target.value })} /></label>
          <label>What do you need?<textarea required minLength={3} maxLength={4000} rows={4} value={form.body} onChange={event => setForm({ ...form, body: event.target.value })} /></label>
          <button className="btn primary" disabled={busy}>Send request</button>
        </form></Panel>}
        <Panel title={staff ? 'Request queue' : 'Your requests'}>
          <label className="partner-growth-fields">Status<select value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
            <option value="">All statuses</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          {!tickets && !error && <Loading text="Loading requests…" />}
          {tickets?.length === 0 && <p className="empty">No requests match this view.</p>}
          <ul className="support-list">{tickets?.map(row => <li key={row.id}>
            <button type="button" className="btn" aria-pressed={ticket?.id === row.id} disabled={busy}
              onClick={() => void run(async () => select(await api.request<Detail>(path + '/' + row.id)))}>
              <span><b>{row.subject}</b><small>{row.code} · {row.tenant?.name || topics[row.topic]}</small></span>
              <Badge value={statusLabels[row.status]} />
            </button>
          </li>)}</ul>
          {more && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => load(tickets?.at(-1)?.updatedAt))}>Older requests</button>}
        </Panel>
      </div>
      <Panel title={ticket ? ticket.subject : 'Conversation'}>
        {!ticket ? <p className="empty">Select a request to see its messages.</p> : <>
          <p>{ticket.code} · {topics[ticket.topic]} {ticket.bookingId && ' · Booking linked'} <Badge value={statusLabels[ticket.status]} /></p>
          <ol className="support-messages">{ticket.messages.map(message => <li key={message.id} className={message.fromStaff ? 'support-staff' : ''}>
            <b>{message.authorName}</b> <small>{message.fromStaff ? 'Voya Support' : 'Vendor'} · {time(message.createdAt)}</small>
            <p>{message.body}</p>
          </li>)}</ol>
          {!readOnly && <form className="partner-growth-fields" onSubmit={send}>
            <label>{ticket.status === 'RESOLVED' && !staff ? 'Reply to reopen' : 'Reply'}<textarea maxLength={4000} rows={3} value={reply} onChange={event => setReply(event.target.value)} /></label>
            {staff && <label>Update status<select value={status} onChange={event => setStatus(event.target.value as Status)}>
              {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label>}
            <button className="btn primary" disabled={busy || (!reply.trim() && (!staff || ticket.status === status))}>{staff ? 'Save update' : 'Send reply'}</button>
          </form>}
        </>}
      </Panel>
    </div>
  </section>;
}
