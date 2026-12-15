import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { refreshAdminNavigationCounts } from '../layouts/adminNavigation';
import { Badge, ErrorBox, Loading, money } from '../components/Ui';
import { SupportMessages, supportStatusLabels, type SupportMessage, type SupportSource, type SupportStatus } from './PartnerSupport';
import { bookingDisplayChannel } from './admin-booking-presentation';
import type { RefundReviewState } from './AdminRefundCompletion';

type Priority = 'HIGH' | 'MEDIUM' | 'LOW';
type StaffMember = { id: string; fullName: string };
type Ticket = {
  id: string; code: string; subject: string; source: SupportSource; priority: Priority; status: SupportStatus;
  createdAt: string; updatedAt: string; firstResponseRequestedAt?: string | null; firstResponseAt: string | null; resolvedAt: string | null;
  tenant: { name: string }; assignee: StaffMember | null;
  bookingReference?: string; bookingChannel?: string;
};
type CaseBooking = {
  id: string; code: string; channel: string; canOpen: boolean; refundTab: string | null;
  cancellationId?: string | null; refundId?: string | null; openRefundApproval?: boolean;
  refundReviewState?: RefundReviewState | null;
};
type Detail = Ticket & {
  assignees: StaffMember[]; messages: SupportMessage[];
  booking: CaseBooking | null;
};
type Summary = {
  firstResponseMinutes: number | null; firstResponseTargetMinutes: number;
  firstResponseOverdue?: number;
  resolved: number; openDisputes: number; disputedBookingValue: { amount: string; currency: string }[];
};

const path = '/admin/support/tickets';
const sourceLabels: Record<SupportSource, string> = { VENDOR: 'Vendor', AGENT: 'Agent', DISPUTE: 'Dispute' };
const priorities: Record<Priority, string> = { HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };
const initialForm = { bookingCode: '', subject: '', body: '' };
const formatDuration = (minutes: number) => {
  const whole = Math.max(0, Math.floor(minutes));
  const hours = Math.floor(whole / 60);
  const days = Math.floor(hours / 24);
  return days ? `${days} d${hours % 24 ? ' ' + hours % 24 + ' h' : ''}`
    : hours ? `${hours} h${whole % 60 ? ' ' + whole % 60 + ' m' : ''}` : `${whole} m`;
};
const statusFor = (status: SupportStatus, source: SupportSource) => status === 'WAITING_VENDOR'
  ? `Waiting on ${source === 'AGENT' ? 'agent' : source === 'DISPUTE' ? 'guest' : 'vendor'}` : supportStatusLabels[status];
const guestSource = (channel?: string) => channel ? `Guest (via ${bookingDisplayChannel({ channel })})` : 'Guest';
const responseDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

function firstResponseTiming(ticket: Ticket, now: number, target?: number) {
  const requested = ticket.firstResponseRequestedAt === undefined ? ticket.createdAt : ticket.firstResponseRequestedAt;
  const requestedAt = requested ? Date.parse(requested) : NaN;
  const respondedAt = ticket.firstResponseAt ? Date.parse(ticket.firstResponseAt) : NaN;
  const ended = ticket.resolvedAt ? Date.parse(ticket.resolvedAt) : now;
  const elapsed = Number.isFinite(requestedAt)
    ? ((Number.isFinite(respondedAt) ? respondedAt : ended) - requestedAt) / 60_000 : null;
  const overdue = Boolean(elapsed != null && target && elapsed >= target && !ticket.firstResponseAt && ticket.status !== 'RESOLVED');
  return { requestedAt, respondedAt, elapsed, overdue };
}

function CaseFirstResponse({ ticket, now, target }: { ticket: Ticket; now: number; target?: number }) {
  const timing = firstResponseTiming(ticket, now, target);
  const responded = Number.isFinite(timing.respondedAt);
  const requested = Number.isFinite(timing.requestedAt);
  const recordedTime = (value: number) => <time dateTime={new Date(value).toISOString()}>{responseDate.format(value)} IST</time>;
  return <section aria-label="Case first response">
    <h4>First response</h4>
    <dl className="platform-settings-facts">
      {requested && <div><dt>Request received</dt><dd>{recordedTime(timing.requestedAt)}</dd></div>}
      {responded && <div><dt>Response recorded</dt><dd>{recordedTime(timing.respondedAt)}</dd></div>}
      {requested && target != null && <div><dt>Current SLA target</dt><dd>{formatDuration(target)}</dd></div>}
      {timing.elapsed != null && <div><dt>{responded ? 'Response time' : ticket.status === 'RESOLVED' ? 'Time before resolution' : 'Waiting for first response'}</dt>
        <dd>{formatDuration(timing.elapsed)}{timing.overdue && <small className="queue-sla overdue">First response overdue</small>}</dd></div>}
    </dl>
    {!requested && !responded && <p className="muted">{ticket.status === 'WAITING_VENDOR' ? 'First-response timing starts when the partner replies.' : 'First-response start unrecorded.'}</p>}
    {ticket.status === 'RESOLVED' && !responded && requested && <p className="muted">First response unrecorded when the case closed.</p>}
  </section>;
}

function SupportMetrics({ data, paymentOnly }: { data: Summary; paymentOnly: boolean }) {
  return <div className={`kpi-row ${paymentOnly ? 'two' : 'three'} support-kpis`}>
    <div className="kpi-card"><span>First response · 7 d</span><strong>{data.firstResponseMinutes == null ? '—' : formatDuration(data.firstResponseMinutes)}</strong>
      <small>Target {formatDuration(data.firstResponseTargetMinutes)}</small></div>
    <div className="kpi-card"><span>Resolved · 7 d</span><strong>{data.resolved}</strong></div>
    {!paymentOnly && <div className="kpi-card"><span>Open disputes</span><strong>{data.openDisputes}</strong>
      {data.disputedBookingValue.length > 0 && <small>{data.disputedBookingValue.map(sale => money(sale.amount, sale.currency)).join(' · ')} in linked bookings</small>}</div>}
  </div>;
}

export default function AdminSupport({ canLogDispute, currentUserId, paymentOnly = false }: {
  canLogDispute: boolean; currentUserId?: string; paymentOnly?: boolean;
}) {
  const inbox = useRef<HTMLDivElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const requests = useRef(0);
  const [bookingId, setBookingId] = useState(() => new URLSearchParams(window.location.search).get('bookingId') || '');
  const [initialTicketId] = useState(() => new URLSearchParams(window.location.search).get('ticketId'));
  const [scopedBookingCode, setScopedBookingCode] = useState('');
  const [tickets, setTickets] = useState<Ticket[]>();
  const [summary, setSummary] = useState<Summary>();
  const [ticket, setTicket] = useState<Detail>();
  const [filter, setFilter] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(() => new URLSearchParams(window.location.search).get('firstResponse') === 'overdue');
  const [search, setSearch] = useState('');
  const [more, setMore] = useState(false);
  const [reply, setReply] = useState('');
  const [priority, setPriority] = useState<Priority>('MEDIUM');
  const [status, setStatus] = useState<SupportStatus>('OPEN');
  const [assigneeId, setAssigneeId] = useState('');
  const [recordFirstResponse, setRecordFirstResponse] = useState(false);
  const [caseChanged, setCaseChanged] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [logging, setLogging] = useState(() => canLogDispute && Boolean(bookingId) &&
    new URLSearchParams(window.location.search).get('action') === 'log-dispute');
  const [report, setReport] = useState(initialForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [drawerError, setDrawerError] = useState('');
  const [drawerNotice, setDrawerNotice] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const open = Boolean(ticket || logging);

  async function load(statusFilter = filter, after?: Ticket) {
    const request = ++requests.current;
    const params = new URLSearchParams();
    if (statusFilter) params.set('status', statusFilter);
    if (overdueOnly) params.set('firstResponse', 'overdue');
    if (search.trim()) params.set('q', search.trim());
    if (bookingId) params.set('bookingId', bookingId);
    if (after) {
      params.set('before', after.updatedAt);
      params.set('beforeId', after.id);
    }
    setError('');
    try {
      const rows = await api.request<Ticket[]>(path + (params.size ? '?' + params : ''));
      if (request !== requests.current) return;
      setTickets(current => after ? [...(current || []), ...rows.filter(row => !(current || []).some(old => old.id === row.id))] : rows);
      setMore(rows.length === 50);
    } catch (cause) {
      if (request === requests.current) setError((cause as Error).message);
    }
  }

  async function refreshSummary() {
    try {
      setSummary(await api.request<Summary>(path + '/summary'));
      setSummaryError('');
    } catch (cause) {
      setSummaryError((cause as Error).message);
    }
  }

  useEffect(() => {
    setTickets(undefined);
    setMore(false);
    setError('');
    const timer = window.setTimeout(() => void load(filter), search ? 250 : 0);
    return () => { window.clearTimeout(timer); requests.current += 1; };
  }, [filter, bookingId, search, overdueOnly]);
  useEffect(() => { void refreshSummary(); }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!initialTicketId || logging) return;
    let active = true;
    setBusy(true);
    api.request<Detail>(path + '/' + encodeURIComponent(initialTicketId)).then(row => {
      if (!active) return;
      if (bookingId && row.booking?.id !== bookingId) { setError('This case belongs to a different booking.'); return; }
      select(row);
    }).catch(cause => { if (active) setError((cause as Error).message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [initialTicketId]);
  useEffect(() => {
    if (!logging || !bookingId) return;
    let active = true;
    setScopedBookingCode('');
    api.request<{ publicCode?: string | null; bookingCode: string; recordType: string }>('/admin/bookings/' + encodeURIComponent(bookingId))
      .then(row => {
        if (!active) return;
        if (row.recordType !== 'CANONICAL') { setDrawerError('Choose a canonical booking to log a dispute here.'); return; }
        setScopedBookingCode(row.publicCode || row.bookingCode);
      }).catch(cause => { if (active) setDrawerError((cause as Error).message); });
    return () => { active = false; };
  }, [logging, bookingId]);
  useEffect(() => {
    const dialog = drawer.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, [open]);

  function select(row: Detail, keepDraft = false) {
    setTicket(row);
    setLogging(false);
    if (!keepDraft) setReply('');
    setCaseChanged(false);
    setRecordFirstResponse(false);
    setStatus(row.status);
    setPriority(row.priority);
    setAssigneeId(row.assignee?.id || '');
    setDrawerNotice('');
  }

  function replaceCaseLink(ticketId?: string) {
    if (!inbox.current) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('action');
    if (ticketId) url.searchParams.set('ticketId', ticketId);
    else url.searchParams.delete('ticketId');
    window.history.replaceState(window.history.state, '', url);
  }

  function toggleOverdue() {
    const url = new URL(window.location.href);
    if (overdueOnly) url.searchParams.delete('firstResponse');
    else url.searchParams.set('firstResponse', 'overdue');
    window.history.replaceState(window.history.state, '', url);
    setOverdueOnly(!overdueOnly);
    if (!overdueOnly && filter === 'RESOLVED') setFilter('');
  }

  function close() {
    if (busy) return;
    setTicket(undefined);
    setLogging(false);
    setDrawerError('');
    replaceCaseLink();
  }

  async function run(action: () => Promise<void>, reportError: (message: string) => void) {
    setBusy(true);
    reportError('');
    try { await action(); }
    catch (cause) { reportError((cause as Error).message); }
    finally { setBusy(false); }
  }

  function submitUpdate(event: FormEvent) {
    event.preventDefault();
    if (!ticket || busy || caseChanged) return;
    void run(async () => {
      let next: Detail;
      try {
        next = await api.request<Detail>(path + '/' + ticket.id, { method: 'PATCH',
          body: JSON.stringify({
            expectedUpdatedAt: ticket.updatedAt,
            body: reply.trim() || undefined, status: status !== ticket.status ? status : undefined,
            priority: priority !== ticket.priority ? priority : undefined,
            assigneeId: assigneeId !== (ticket.assignee?.id || '') ? assigneeId || null : undefined,
            recordFirstResponse: recordFirstResponse || undefined,
          }),
        });
      } catch (cause) {
        if (cause instanceof ApiError && cause.code === 'SUPPORT_TICKET_CHANGED') setCaseChanged(true);
        throw cause;
      }
      select(next);
      refreshAdminNavigationCounts();
      await Promise.all([load(), refreshSummary()]);
    }, setDrawerError);
  }

  function reloadCase() {
    if (!ticket || busy) return;
    void run(async () => {
      const next = await api.request<Detail>(path + '/' + encodeURIComponent(ticket.id));
      select(next, true);
      setDrawerNotice('Case reloaded. Review the current settings before saving.');
      await Promise.all([load(), refreshSummary()]);
    }, setDrawerError);
  }

  function submitDispute(event: FormEvent) {
    event.preventDefault();
    if (bookingId && !scopedBookingCode) return;
    void run(async () => {
      const { subject, body, bookingCode } = report;
      const target = bookingId ? { bookingId } : { bookingCode };
      const next = await api.request<Detail & { alreadyOpen: boolean }>(path + '/disputes', {
        method: 'POST', body: JSON.stringify({ subject, body, ...target }),
      });
      setReport(initialForm);
      replaceCaseLink(next.id);
      select(next);
      refreshAdminNavigationCounts();
      if (next.alreadyOpen) setDrawerNotice('This booking already has an open dispute. Add any new information as a case note.');
      await Promise.all([load(), refreshSummary()]);
    }, setDrawerError);
  }

  const bookingPath = (id: string) => import.meta.env.BASE_URL + 'admin/bookings?' + new URLSearchParams({ bookingId: id });
  function refundPath(booking: CaseBooking, ticketId: string, tab: string) {
    const search = new URLSearchParams({ bookingId: booking.id, tab, supportTicketId: ticketId });
    if (booking.cancellationId) search.set('cancellationId', booking.cancellationId);
    if (booking.refundId) search.set('refundId', booking.refundId);
    if (booking.openRefundApproval) search.set('openReview', '1');
    return import.meta.env.BASE_URL + 'admin/refunds?' + search;
  }
  const changed = ticket && (reply.trim() || status !== ticket.status || priority !== ticket.priority || assigneeId !== (ticket.assignee?.id || ''));
  const target = summary?.firstResponseTargetMinutes;
  return <div className="admin-support" ref={inbox}>
    <header className="admin-hero"><div><h2>{paymentOnly ? 'Payment support' : 'Support & disputes'}</h2>
      <p className="muted">{paymentOnly ? 'Payment requests from vendors and agents.' : 'Requests from vendors and agents, and guest disputes.'}</p></div>
      {canLogDispute && <button type="button" className="btn primary" disabled={busy} onClick={() => { setReport(initialForm); setLogging(true); }}>Log guest dispute</button>}
    </header>
    <div className="admin-support-filters">
      <label className="field admin-support-search"><span>Find a request</span>
        <input type="search" placeholder="Request code, subject or booking reference" maxLength={120}
          value={search} disabled={busy} onChange={event => setSearch(event.target.value)} />
      </label>
      <label className="field"><span>Status</span><select aria-label="Filter by status" value={filter} disabled={busy} onChange={event => setFilter(event.target.value)}>
      <option value="">All statuses</option>{Object.entries(supportStatusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
      <button type="button" className={`btn small${overdueOnly ? ' primary' : ''}`} aria-pressed={overdueOnly}
        disabled={busy} onClick={toggleOverdue}>
        First response overdue{summary?.firstResponseOverdue != null && ` (${summary.firstResponseOverdue})`}
      </button>
      {bookingId && <button type="button" className="btn small" disabled={busy} onClick={() => {
      const url = new URL(window.location.href);
      url.searchParams.delete('bookingId');
      url.searchParams.delete('action');
      url.searchParams.delete('ticketId');
      window.history.replaceState(window.history.state, '', url);
      setBookingId('');
    }}>Clear booking filter</button>}</div>
    {error && <ErrorBox error={error} />}
    <section className="overview-card admin-support-inbox" aria-label="Support inbox">
      {!tickets && !error && <Loading text="Loading requests…" />}
      {tickets && <div className="table-wrap"><table>
        <thead><tr><th>Request</th><th>From</th><th>Type</th><th>Priority</th><th>Waiting</th><th>Assigned</th><th>Status</th></tr></thead>
        <tbody>{tickets.map(row => {
          const requested = row.firstResponseRequestedAt === undefined ? row.createdAt : row.firstResponseRequestedAt;
          const waitingSince = row.firstResponseAt ? row.createdAt : requested ?? row.createdAt;
          const minutes = ((row.resolvedAt ? Date.parse(row.resolvedAt) : now) - Date.parse(waitingSince)) / 60000;
          const { overdue } = firstResponseTiming(row, now, target);
          return <tr key={row.id}>
            <td><button type="button" className="link-button" disabled={busy} onClick={() => void run(async () => {
              const detail = await api.request<Detail>(path + '/' + row.id);
              replaceCaseLink(detail.id);
              select(detail);
            }, setError)}>{row.subject}</button>
              <small>{row.code}{row.bookingReference && ` · Booking ${row.bookingReference}`}</small></td>
            <td>{row.source === 'DISPUTE' ? guestSource(row.bookingChannel) : row.tenant.name}</td>
            <td>{sourceLabels[row.source]}</td>
            <td><span className={'support-priority ' + row.priority.toLowerCase()}>{priorities[row.priority]}</span></td>
            <td>{formatDuration(minutes)}{Boolean(overdue) && <small className="queue-sla overdue">First response overdue</small>}</td>
            <td>{row.assignee?.fullName || 'Unassigned'}</td>
            <td><Badge value={statusFor(row.status, row.source)} /></td>
          </tr>;
        })}{!tickets.length && <tr><td className="empty" colSpan={7}>No requests match this view.</td></tr>}</tbody>
      </table></div>}
      {more && <button type="button" className="btn small" disabled={busy} onClick={() => void run(() => load(filter, tickets?.at(-1)), setError)}>Older requests</button>}
    </section>
    {summaryError && <ErrorBox error={summaryError} />}
    {summary && <SupportMetrics data={summary} paymentOnly={paymentOnly} />}
    {open && <dialog ref={drawer} className="admin-support-drawer" aria-label={ticket?.subject || 'Log guest dispute'}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => {
        if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) close();
      }}>
      <div className="modal-head"><h3>{ticket?.subject || 'Log guest dispute'}</h3><button type="button" className="btn small" disabled={busy} onClick={close}>Close</button></div>
      {drawerError && <ErrorBox error={drawerError} />}
      {caseChanged && <button type="button" className="btn small" disabled={busy} onClick={reloadCase}>Reload case</button>}
      {drawerNotice && <p role="status">{drawerNotice}</p>}
      {logging && <form className="partner-growth-fields" onSubmit={submitDispute}>
        {bookingId ? <label>Booking reference<input readOnly value={scopedBookingCode} placeholder={drawerError ? "Booking unavailable" : "Loading booking reference…"} /></label>
          : <label>Booking reference<input required maxLength={45} value={report.bookingCode} onChange={event => setReport({ ...report, bookingCode: event.target.value })} /></label>}
        <label>Subject<input required minLength={3} maxLength={120} value={report.subject} onChange={event => setReport({ ...report, subject: event.target.value })} /></label>
        <label>What did the guest report?<textarea required minLength={3} maxLength={4000} rows={5} value={report.body} onChange={event => setReport({ ...report, body: event.target.value })} /></label>
        <button className="btn primary" disabled={busy || Boolean(bookingId && !scopedBookingCode)}>Log dispute</button>
      </form>}
      {ticket && <>
        <p className="muted">{ticket.code} · {sourceLabels[ticket.source]} · {ticket.source === 'DISPUTE' ? guestSource(ticket.booking?.channel) : ticket.tenant.name}</p>
        {ticket.booking && <div className="status-actions">
          {ticket.booking.canOpen ? <a className="btn small" href={bookingPath(ticket.booking.id)}>Open booking {ticket.booking.code}</a> : <span>Booking {ticket.booking.code}</span>}
          {ticket.booking.refundTab && <a className="btn small" href={refundPath(ticket.booking, ticket.id, ticket.booking.refundTab)}>
            {ticket.booking.openRefundApproval ? 'Open refund review'
              : ticket.booking.refundTab === 'review' ? 'Open cancellation review'
              : ticket.booking.refundReviewState === 'AUTOMATIC' ? 'Open automatic refund'
              : ticket.booking.refundReviewState === 'CHANNEL_MANAGED' ? 'Open vendor website refund' : 'Open refund record'}
          </a>}
        </div>}
        <CaseFirstResponse ticket={ticket} now={now} target={target} />
        <SupportMessages messages={ticket.messages} source={ticket.source} />
        <form className="partner-growth-fields" onSubmit={submitUpdate}>
          <label>Status<select aria-label="Status" value={status} disabled={busy || caseChanged} onChange={event => setStatus(event.target.value as SupportStatus)}>
            {Object.keys(supportStatusLabels).map(key => <option key={key} value={key}>{statusFor(key as SupportStatus, ticket.source)}</option>)}
          </select></label>
          <label>Priority<select aria-label="Priority" value={priority} disabled={busy || caseChanged} onChange={event => setPriority(event.target.value as Priority)}>
            {Object.entries(priorities).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Assigned to<select aria-label="Assigned to" value={assigneeId} disabled={busy || caseChanged} onChange={event => setAssigneeId(event.target.value)}>
            <option value="">Unassigned</option>
            {ticket.assignee && !ticket.assignees.some(person => person.id === ticket.assignee?.id) && <option value={ticket.assignee.id}>{ticket.assignee.fullName}</option>}
            {ticket.assignees.map(person => <option key={person.id} value={person.id}>{person.fullName}</option>)}
          </select></label>
          {currentUserId && assigneeId !== currentUserId && ticket.assignees.some(person => person.id === currentUserId) &&
            <button type="button" className="btn small" disabled={busy || caseChanged} onClick={() => setAssigneeId(currentUserId)}>Assign to me</button>}
          <label>{ticket.source === 'DISPUTE' ? 'Case note' : 'Reply'}<textarea maxLength={4000} rows={3} value={reply} disabled={busy} onChange={event => setReply(event.target.value)} /></label>
          {ticket.source === 'DISPUTE' && <>
            <p className="muted">Case notes are visible to staff. Contact the guest through the booking channel.</p>
            {!ticket.firstResponseAt && <label className="wizard-check"><input type="checkbox" disabled={busy || caseChanged}
              checked={recordFirstResponse} onChange={event => setRecordFirstResponse(event.target.checked)} /> Record that I responded to the guest</label>}
          </>}
          <button className="btn primary" disabled={busy || caseChanged || !changed || recordFirstResponse && !reply.trim()}>Save update</button>
        </form>
      </>}
    </dialog>}
  </div>;
}

