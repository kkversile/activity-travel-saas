import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, Panel } from '../components/Ui';

export type SupportStatus = 'OPEN' | 'WAITING_VENDOR' | 'INVESTIGATING' | 'RESOLVED';
export type SupportSource = 'VENDOR' | 'AGENT' | 'DISPUTE';
export type SupportMessage = { id: string; authorName: string; fromStaff: boolean; body: string; createdAt: string };
type Ticket = {
  id: string; code: string; subject: string; topic: keyof typeof topics; status: SupportStatus; createdAt: string; updatedAt: string;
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

export default function PartnerSupport({ agent = false, readOnly = false, responseHours }: { agent?: boolean; readOnly?: boolean; responseHours?: number }) {
  const path = (agent ? '/agent' : '/vendor') + '/support/tickets';
  const [tickets, setTickets] = useState<Ticket[]>();
  const [ticket, setTicket] = useState<Detail>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(() => ({ ...initial, bookingCode: agent ? '' :
    (new URLSearchParams(window.location.search).get('booking') || '').slice(0, 45) }));
  useEffect(() => {
    if (ticket && !agent && !dialog.current?.open) dialog.current?.showModal();
  }, [ticket, agent]);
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
    setNotice('');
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
      if (!agent) {
        setNotice('Request ' + row.code + ' created.' + (responseHours
          ? ' First reply target is ' + responseHours + (responseHours === 1 ? ' hour.' : ' hours.') : ' Follow replies in Your requests.'));
        const url = new URL(window.location.href);
        if (url.searchParams.has('booking')) {
          url.searchParams.delete('booking');
          window.history.replaceState(window.history.state, '', url);
        }
      }
      if (!agent && filter) setFilter('');
      else await load();
    });
  }
  function send(event: FormEvent) {
    event.preventDefault();
    if (!ticket) return;
    void run(async () => {
      select(await api.request<Detail>(path + '/' + ticket.id + '/replies', {
        method: 'POST', body: JSON.stringify({ body: reply.trim() }),
      }));
      if (!agent) setNotice(ticket.status === 'RESOLVED' ? 'Reply sent. Request reopened.' : 'Reply sent.');
      if (!agent && filter && filter !== 'OPEN') setFilter('');
      else await load();
    });
  }
  function openTicket(row: Ticket) {
    void run(async () => select(await api.request<Detail>(path + '/' + row.id)));
  }
  const conversation = <Panel title={ticket ? ticket.subject : 'Conversation'} action={!agent && <button type="button" className="btn small" onClick={() => dialog.current?.close()}>Close</button>}>
        {!agent && notice && <p className="alert success" role="status">{notice}</p>}
        {!agent && error && <ErrorBox error={error} />}
        {!ticket ? <p className="empty">Select a request to see its messages.</p> : <>
          <p>{ticket.code} · {topics[ticket.topic]} {ticket.bookingId && ' · Booking linked'} <Badge value={ticket.status === 'WAITING_VENDOR' ? 'Waiting for your reply' : supportStatusLabels[ticket.status]} /></p>
          <SupportMessages messages={ticket.messages} source={agent ? 'AGENT' : 'VENDOR'} />
          {!readOnly && <form className="partner-growth-fields" onSubmit={send}>
            <label>{ticket.status === 'RESOLVED' ? 'Reply to reopen' : 'Reply'}<textarea maxLength={4000} rows={3} value={reply} onChange={event => setReply(event.target.value)} /></label>
            <button className="btn primary" disabled={busy || !reply.trim()}>Send reply</button>
          </form>}
        </>}
      </Panel>;
  const formFields = !readOnly && <form className="partner-growth-fields" onSubmit={create}>
          <label>Topic<select value={form.topic} onChange={event => setForm({ ...form, topic: event.target.value })}>
            {Object.entries(topics).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Booking ID (optional)<input placeholder={agent ? undefined : 'VY-…'} maxLength={45} value={form.bookingCode} onChange={event => setForm({ ...form, bookingCode: event.target.value })} /></label>
          <label>Subject<input required minLength={3} maxLength={120} value={form.subject} onChange={event => setForm({ ...form, subject: event.target.value })} /></label>
          <label>What do you need?<textarea required minLength={3} maxLength={4000} placeholder={agent ? undefined : 'Describe the issue'} rows={agent ? 4 : 3} value={form.body} onChange={event => setForm({ ...form, body: event.target.value })} /></label>
          <button className="btn primary" disabled={busy}>Send request</button>
  </form>;
  const history = <>
          <label className="partner-growth-fields">Status<select disabled={busy} value={filter} onChange={event => setFilter(event.target.value as typeof filter)}>
            <option value="">All statuses</option>{Object.entries(supportStatusLabels).map(([key, label]) => <option key={key} value={key}>{key === 'WAITING_VENDOR' ? 'Voya is waiting for your reply' : label}</option>)}
          </select></label>
          {!tickets && !error && <Loading text="Loading requests…" />}
          {tickets?.length === 0 && <p className="empty">No requests match this view.</p>}
          {agent ? (<ul className="support-list">{tickets?.map(row => <li key={row.id}>
            <button type="button" className="btn" aria-pressed={ticket?.id === row.id} disabled={busy}
              onClick={() => openTicket(row)}>
              <span><b>{row.subject}</b><small>{row.code} · {row.tenant?.name || topics[row.topic]}</small></span>
              <Badge value={row.status === 'WAITING_VENDOR' ? 'Waiting for your reply' : supportStatusLabels[row.status]} />
            </button>
          </li>)}</ul>) : !!tickets?.length && <div className="help-history">
            <table><thead><tr><th>ID</th><th>Subject</th><th>Topic</th><th>Raised</th><th>Status</th></tr></thead>
              <tbody>{tickets.map(row => <tr key={row.id} onClick={() => { if (!busy) openTicket(row); }}>
                <td><button type="button" className="help-code" aria-label={'Open request ' + row.code + ' ' + row.subject}
                  disabled={busy} onClick={event => { event.stopPropagation(); openTicket(row); }}>{row.code}</button></td>
                <td>{row.subject}</td><td>{topics[row.topic]}</td>
                <td><time dateTime={row.createdAt} title={time(row.createdAt)}>{new Date(row.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</time></td>
                <td><span className={'help-status ' + row.status}>{supportStatusLabels[row.status]}</span></td>
              </tr>)}</tbody>
            </table>
          </div>}
          {more && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => load(tickets?.at(-1)))}>Older requests</button>}
  </>;
  if (!agent) return <section className="support-workspace">
    <Panel title={readOnly ? 'Your requests' : 'Raise a request'}>
      {!ticket && error && <ErrorBox error={error} />}
      {!ticket && notice && <p className="alert success" role="status">{notice}</p>}
      {formFields}
      {!readOnly && <h3>Your requests</h3>}
      {history}
    </Panel>
    <dialog ref={dialog} className="help-dialog" aria-label="Request conversation" onClose={() => setTicket(undefined)}>
      {ticket && conversation}
    </dialog>
  </section>;
  return <section className="support-workspace">
    {error && <ErrorBox error={error} />}
    <div className="partner-page-grid support-columns">
      <div className="partner-page-column">
        {!readOnly && <Panel title="Raise a request">{formFields}</Panel>}
        <Panel title="Your requests">{history}</Panel>
      </div>
      {conversation}
    </div>
  </section>;
}
