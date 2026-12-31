import { SharedDatePicker } from '../components/SharedDatePicker';
import { bookingVisitLabel } from "../components/Ui";
import { useEffect, useRef, useState } from 'react';
import { api, type AgentBooking } from '../api';
import './booking-payment.css';
import AgentVoucherPanel from '../components/AgentVoucherPanel';
import WeatherReschedulePanel from '../components/WeatherReschedulePanel';
import AgentBookingReschedule from '../components/AgentBookingReschedule';
import { Badge, ErrorBox, Field, Panel, money } from '../components/Ui';
import { AgentQueue, AgentQueuePager } from './AgentQueue';
import { AgentBookingPayment, bookingLeadTraveller, bookingPartySize } from './agent-booking-records';

const cancellable = ['CONFIRMED', 'PENDING_VENDOR_CONFIRMATION', 'PENDING_MANUAL_REVIEW'];
const categories = ['CUSTOMER_REQUEST', 'DUPLICATE', 'OTHER'];
type CancellationResult = Partial<AgentBooking> & { financialState: string; refund?: NonNullable<AgentBooking['cancellation']>['refund'] };
const bookingStatuses = [
  'NEW', 'PENDING_VENDOR_CONFIRMATION', 'PENDING_MANUAL_REVIEW', 'CONFIRMED', 'WEATHER_RESCHEDULING',
  'REDEEMED', 'COMPLETED', 'CANCELLED', 'VENDOR_REJECTED', 'MANUAL_REJECTED', 'EXPIRED',
];
const emptyFilters = { status: '', from: '', to: '', query: '' };
const batchSize = 100;
type BookingFilters = typeof emptyFilters;
type BookingBatch = { rows: AgentBooking[]; next: number; complete: boolean };

function productTitle(booking: AgentBooking) { return (booking.snapshot?.productSnapshot as any)?.productName || '—'; }
function matchesBooking(row: AgentBooking, query: string) {
  return !query || [row.publicCode, row.bookingCode, row.customerName, productTitle(row), ...row.travellers.map(traveller => traveller.fullName)]
    .some(value => typeof value === 'string' && value.toLowerCase().includes(query));
}
function saveCsv(rows: AgentBooking[]) {
  const values = [['Booking', 'Product', 'Service date', 'Amount', 'Currency', 'Mode', 'Status'], ...rows.map((row) => [(row.publicCode || row.bookingCode), productTitle(row), row.serviceDate, row.amount, row.currency, row.bookingMode || 'Legacy', row.status])];
  const csv = values.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = 'agent-bookings.csv'; link.click(); URL.revokeObjectURL(url);
}

export default function AgentBookings({ canBook = false }: { canBook?: boolean }) {
  const [rows, setRows] = useState<AgentBooking[]>([]); const [selected, setSelected] = useState<AgentBooking | null>(null); const [preview, setPreview] = useState<any>(null); const [cancellationKey, setCancellationKey] = useState<string | null>(null);
  const [category, setCategory] = useState(categories[0]); const [reason, setReason] = useState(''); const [acknowledged, setAcknowledged] = useState(false);
  const [filters, setFilters] = useState<BookingFilters>(emptyFilters);
  const [applied, setApplied] = useState<BookingFilters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [incomplete, setIncomplete] = useState(false);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ bookingId: string; message: string } | null>(null);
  const [pageSize, setPageSize] = useState(10);
  const pending = useRef<AbortController>(null);
  const cache = useRef<BookingBatch>({ rows: [], next: 1, complete: false });
  const notice = feedback && feedback.bookingId === selected?.id ? feedback.message : '';

  async function load({ requested = page, query = applied, size = pageSize, refresh = false, more = false } = {}) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true); setError('');
    if (refresh) cache.current = { rows: [], next: 1, complete: false };
    const keyword = query.query.trim().toLowerCase();
    try {
      const params = new URLSearchParams({ limit: String(batchSize) });
      if (query.status) params.set('status', query.status);
      if (query.from) params.set('from', query.from);
      if (query.to) params.set('to', query.to);

      let batch = cache.current;
      let matches = batch.rows.filter(row => matchesBooking(row, keyword));
      // The scoped listing returns an array without a total. Read a lookahead
      // batch for exact-page boundaries and keep searches bounded per action.
      for (let read = 0; read < 3 && !batch.complete && (matches.length <= requested * size || (more && read === 0)); read += 1) {
        params.set('page', String(batch.next));
        const result = await api.request<AgentBooking[]>(`/agent/bookings?${params}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const seen = new Set(batch.rows.map(row => row.id));
        batch = {
          rows: [...batch.rows, ...result.filter(row => !seen.has(row.id))],
          next: batch.next + 1,
          complete: result.length < batchSize,
        };
        cache.current = batch;
        matches = batch.rows.filter(row => matchesBooking(row, keyword));
      }

      const current = Math.min(requested, Math.max(1, Math.ceil(matches.length / size)));
      setRows(matches.slice((current - 1) * size, current * size));
      setCount(matches.length);
      setIncomplete(!batch.complete);
      setPage(current);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    void load({ requested: 1, refresh: true });
    return () => pending.current?.abort();
  }, []);
  useEffect(() => {
    if (!selected || preview || !(selected.status === 'PENDING_VENDOR_CONFIRMATION' ||
        (selected.cancellation?.refund?.autoReason && selected.cancellation.refund.status === 'PENDING'))) return;
    const id = selected.id;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const current = await api.request<AgentBooking>('/agent/bookings/' + id);
        if (!active) return;
        setSelected(prev => prev?.id === id ? current : prev);
        setRows(prev => prev.map(r => r.id === id ? {...r,...current,publicCode:current.publicCode || r.publicCode} : r));
        cache.current.rows = cache.current.rows.map(row => row.id === id ? { ...row, ...current, publicCode: current.publicCode || row.publicCode } : row);
      } catch { /* Leave the current detail visible until refresh succeeds. */ }
    }, 6000);
    return () => { active = false; window.clearInterval(timer); };
  }, [selected?.id, selected?.status, selected?.cancellation?.refund?.status, preview]);
  function closeModal() { setSelected(null); setPreview(null); setCancellationKey(null); setFeedback(null); }
  async function open(booking: AgentBooking) {
    setSelected(booking); setError(''); setFeedback(null);
    try {
      const detail = await api.request<AgentBooking>(`/agent/bookings/${booking.id}`);
      setSelected(current => current?.id === booking.id ? detail : current);
    } catch (e) { setError((e as Error).message); }
  }
  async function openCancellation(booking: AgentBooking) { await open(booking); setPreview(null); setCancellationKey(crypto.randomUUID()); setCategory(categories[0]); setReason(''); setAcknowledged(false); try { setPreview(await api.request(`/agent/bookings/${booking.id}/cancellation/preview`, { method: 'POST' })); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }
  async function cancelBooking() {
    if (!selected || !preview?.eligible || !cancellationKey || !acknowledged || !reason.trim()) return;
    setBusy(true); setError('');
    try {
      const result = await api.request<CancellationResult>(`/agent/bookings/${selected.id}/cancellation`, { method: 'POST', headers: { 'Idempotency-Key': cancellationKey }, body: JSON.stringify({ expectedCancellationFingerprint: preview.cancellationFingerprint, reasonCategory: category, reason, acknowledged }) });
      // Cancellation returns a partial projection, not the complete booking detail.
      const updated = { ...selected, ...result, cancellation: result.cancellation ? { ...result.cancellation, financialState: result.financialState, refund: result.refund } : selected.cancellation };
      setSelected(current => current?.id === selected.id ? updated : current);
      setRows((current) => current.map((row) => row.id === selected.id ? updated : row));
      setPreview(null); setCancellationKey(null);
      setFeedback({ bookingId: selected.id, message: result.refund?.autoReason
        ? 'Cancellation recorded. Your refund will be processed automatically.'
        : result.refund?.status==='PENDING' ? 'Cancellation recorded. Refund awaiting Finance review.' : 'Cancellation recorded.' });
      const detail = await api.request<AgentBooking>(`/agent/bookings/${selected.id}`);
      setSelected(current => current?.id === selected.id ? detail : current);
      await load({ refresh: true });
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  function applyFilters(next: BookingFilters) {
    setApplied(next);
    setRows([]);
    setCount(0);
    setIncomplete(false);
    setPage(1);
    void load({ requested: 1, query: next, refresh: true });
  }

  return <div className="agent-page-stack">
    <div className="agent-section-heading">
      <div><h2>My bookings</h2><p>Search and follow bookings created by your Agent workspace.</p></div>
      <button className="btn" onClick={() => saveCsv(rows)} disabled={loading || !rows.length}>Export current page</button>
    </div>
    <Panel><form className="agent-queue-filters" onSubmit={event => { event.preventDefault(); applyFilters(filters); }}>
      <Field label="Search booking, activity or traveller"><input type="search" value={filters.query}
        onChange={event => setFilters({ ...filters, query: event.target.value })} placeholder="Reference or keyword" /></Field>
      <Field label="Status"><select value={filters.status} onChange={event => setFilters({ ...filters, status: event.target.value })}>
        <option value="">All statuses</option>
        {bookingStatuses.map(status => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}
      </select></Field>
      <Field label="Service date from"><SharedDatePicker ariaLabel="Service date from" placeholder="Service date from" clearable
        value={filters.from} onChange={from => setFilters({ ...filters, from })} /></Field>
      <Field label="Service date to"><SharedDatePicker ariaLabel="Service date to" placeholder="Service date to" clearable
        value={filters.to} onChange={to => setFilters({ ...filters, to })} /></Field>
      <div className="agent-queue-actions">
        <button className="btn primary" type="submit" disabled={loading}>Apply filters</button>
        <button className="btn" type="button" onClick={() => { setFilters(emptyFilters); applyFilters(emptyFilters); }}>Clear</button>
      </div>
    </form></Panel>
    {error && !selected && <ErrorBox error={error} />}
    <Panel title={loading ? 'Loading bookings…' : 'Booking list'}>
      <AgentQueue name="Booking list" rows={rows} rowKey={row => row.id} columns={[
        { label: 'Booking', render: row => <><span className="agent-mono">{row.publicCode || row.bookingCode}</span>
          {row.snapshot?.productSnapshot?.qaOnlyTestFixture && <small className="qa-fixture-tag">QA only</small>}</> },
        { label: 'Product', render: row => productTitle(row) },
        { label: 'Lead traveller', render: row => bookingLeadTraveller(row) || '—' },
        { label: 'Party size', render: row => bookingPartySize(row) ?? '—' },
        { label: 'Service date', render: bookingVisitLabel },
        { label: 'Amount', render: row => money(row.amount || 0, row.currency) },
        { label: 'Mode', render: row => row.bookingMode?.replaceAll('_', ' ') || 'Legacy' },
        { label: 'Status', render: row => <Badge value={row.status} /> },
        { label: 'Payment', render: row => <AgentBookingPayment booking={row} /> },
        { label: 'Actions', render: row => <div className="agent-row-actions">
          <button className="btn small" onClick={() => void open(row)}>{row.status === 'WEATHER_RESCHEDULING' ? 'Weather options' : 'Details'}</button>
          {canBook && cancellable.includes(row.status) && !row.cancellation && <button className="btn small"
            onClick={() => void openCancellation(row)}>Cancel</button>}
        </div> },
      ]} />
      {!rows.length && !loading && !error && <div className="agent-empty">{incomplete
        ? 'No matches in the bookings scanned so far.' : 'No bookings match these filters.'}</div>}
      <AgentQueuePager page={page} size={pageSize} count={count} incomplete={incomplete} busy={loading}
        onPage={requested => void load({ requested })}
        onSize={size => { setPageSize(size); void load({ requested: 1, size }); }}
        onMore={() => void load({ more: true })} />
    </Panel>
    {selected && <div className="modal-backdrop" onClick={closeModal}><div className="voucher-modal booking-detail" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}><div className="modal-head"><div><h3>{(selected.publicCode || selected.bookingCode)}</h3><p><Badge value={selected.status} /> · {selected.bookingMode?.replaceAll('_', ' ') || 'Legacy'} · {bookingVisitLabel(selected)}</p></div><button className="btn small" onClick={closeModal}>Close</button></div>{error && <ErrorBox error={error} />}{notice && <div className="alert success">{notice}</div>}<h4>{productTitle(selected)} · {(selected.snapshot?.variantSnapshot as any)?.name || ''}</h4>{selected.snapshot?.productSnapshot?.qaOnlyTestFixture && <div className="qa-fixture-notice" role="status"><strong>QA only · insurance unverified</strong><span>This booking used an explicitly marked demo document and temporary QA override.</span></div>}<p><b>Price:</b> {money(selected.amount || 0, selected.currency)}</p>{selected.weatherReschedule && <WeatherReschedulePanel key={selected.weatherReschedule.id} bookingId={selected.id} amount={Number(selected.amount)} currency={selected.currency} method={selected.paymentMethod} refundStatus={selected.cancellation?.refund?.status} offer={selected.weatherReschedule} canBook={canBook} onChanged={async (action) => {
      const updated = await api.request<AgentBooking>(`/agent/bookings/${selected.id}`);
      setSelected(current => current?.id === updated.id ? updated : current);
      setFeedback({
        bookingId: updated.id,
        message: action === 'reschedule' ? 'New date confirmed. Check this booking for the replacement voucher.' : updated.cancellation?.refund?.autoReason
          ? 'Full refund selected. Rescheduling is closed.' : 'Full refund requested for Finance review.',
      });
      await load({ refresh: true });
    }} />}<AgentBookingReschedule key={selected.id} booking={selected} canBook={canBook}
      onChange={request => setSelected(current => current?.id === selected.id ? { ...current, rescheduleRequest: request } : current)} />
    {selected.status !== 'WEATHER_RESCHEDULING' && <AgentVoucherPanel key={selected.id + selected.serviceDate} booking={selected} canBook={canBook} />}{selected.cancellation ? <><h4>Cancellation</h4><p>{selected.cancellation.initiator} · {selected.cancellation.reasonCategory.replaceAll('_', ' ')}</p><p>{selected.cancellation.reason}</p>{selected.cancellation.financialState === 'CANCELLED_PENDING_FINANCIAL' ? <p>Finance review is pending. Cancellation charge and refund entitlement have not been decided.</p> : <p>Cancellation charge: {money(selected.cancellation.cancellationCharge, selected.currency)} · Refund entitlement: {money(selected.cancellation.refundEntitlement, selected.currency)}</p>}{selected.cancellation.refund?.autoReason && <div className="booking-pay" role="status">
    <strong>{selected.cancellation.refund.status === 'CONFIRMED' ? (['QA_CUSTOMER_PARTIAL','CUSTOMER_PARTIAL'].includes(selected.cancellation.refund.autoReason)?'Partial refund processed automatically':'Full refund processed automatically') :
      selected.cancellation.refund.status === 'FAILED' ? 'Refund needs Finance attention' : 'Automatic refund in progress'}</strong>
    <p>{money(selected.cancellation.refund.amount,selected.currency)} · Original payment · {selected.paymentMethod?.replaceAll('_',' ')}</p>
    {selected.cancellation.refund.externalReference && <small>Gateway reference {selected.cancellation.refund.externalReference}</small>}
  </div>}<p role="status">Financial status: {selected.cancellation.financialState.replaceAll('_', ' ')}{selected.cancellation.refund && <> · Refund: {selected.cancellation.refund.status}</>}</p>{selected.cancellation.financialState === 'CANCELLED_NO_REFUND' && <p>No refund is due under the booked cancellation policy.</p>}</> : preview && <section><h4>Cancellation preview</h4>{preview.financialState === 'CANCELLED_PENDING_FINANCIAL' ? <p>Finance will review the refund entitlement after cancellation.</p> : <><p>Booking amount: {money(preview.bookingAmount ?? selected.amount ?? 0, preview.currency)}</p><p>Cancellation charge: {money(preview.cancellationCharge || 0, preview.currency)}</p><p>Expected refund: {money(preview.refundEntitlement || 0, preview.currency)}</p>{preview.financialState === 'CANCELLED_NO_REFUND' && <p role="status">No refund will be issued. The full booking amount is the cancellation charge.</p>}</>}{!preview.eligible && <p role="alert">Cancellation is unavailable: {(preview.reasonCodes || []).map((code: string) => code.replaceAll('_', ' ')).join(', ')}</p>}<label className="field"><span>Reason category</span><select value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label><label className="field"><span>Reason</span><textarea value={reason} onChange={(e) => setReason(e.target.value)} required /></label><label className="check-row"><input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} /> I understand the cancellation outcome.</label><button className="btn accent" disabled={busy || !preview.eligible || !acknowledged || !reason.trim()} onClick={() => void cancelBooking()}>{busy ? 'Cancelling…' : 'Confirm cancellation'}</button></section>}<h4>Travellers</h4>{selected.travellers.map((traveller, index) => <div key={index}>{traveller.fullName || `Traveller ${index + 1}`} · {traveller.travellerType}</div>)}<h4>Timeline</h4>{selected.timeline.map((event, index) => <div key={index} className="timeline-row"><b>{event.eventType}</b><span>{new Date(event.createdAt).toLocaleString()}</span></div>)}</div></div>}
  </div>;
}
