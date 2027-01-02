import { SharedDatePicker } from '../components/SharedDatePicker';
import { bookingVisitLabel } from "../components/Ui";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { api, type AgentBooking } from '../api';
import './booking-payment.css';
import AgentVoucherPanel from '../components/AgentVoucherPanel';
import WeatherReschedulePanel from '../components/WeatherReschedulePanel';
import AgentBookingReschedule from '../components/AgentBookingReschedule';
import { Badge, ErrorBox, Field, Panel, money } from '../components/Ui';
import { AgentQueue, AgentQueuePager, AgentRecordDialog } from './AgentQueue';
import { useAgentDateRangeValidation } from './agent-date-range';
import { AgentBookingPayment, bookingLeadTraveller, bookingPartySize } from './agent-booking-records';

const cancellable = ['CONFIRMED', 'PENDING_VENDOR_CONFIRMATION', 'PENDING_MANUAL_REVIEW'];
const categories = ['CUSTOMER_REQUEST', 'DUPLICATE', 'OTHER'];
type CancellationResult = Partial<AgentBooking> & { financialState: string; refund?: NonNullable<AgentBooking['cancellation']>['refund'] };
const bookingStatuses = [
  ['NEW', 'New'], ['PENDING', 'Pending'], ['PENDING_VENDOR_CONFIRMATION', 'Pending vendor confirmation'],
  ['PENDING_MANUAL_REVIEW', 'Pending manual review'], ['CONFIRMED', 'Confirmed'],
  ['WEATHER_RESCHEDULING', 'Weather rescheduling'], ['CUSTOMER_CHANGE_REQUESTED', 'Customer change requested'],
  ['FULFILLED', 'Fulfilled'], ['REDEEMED', 'Redeemed'], ['COMPLETED', 'Completed'],
  ['CANCELLED', 'Cancelled'], ['NO_SHOW', 'No show'], ['VENDOR_REJECTED', 'Vendor rejected'],
  ['MANUAL_REJECTED', 'Manual rejected'], ['CONFIRMATION_EXPIRED', 'Expired'],
];
const emptyFilters = { status: '', from: '', to: '', query: '' };
const batchSize = 100;
type BookingFilters = typeof emptyFilters;
type BookingBatch = { rows: AgentBooking[]; next: number; complete: boolean };
export type AgentBookingsViewState = {
  filters: BookingFilters;
  applied: BookingFilters;
  page: number;
  pageSize: number;
  scannedBatches: number;
};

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

export default function AgentBookings({ canBook = false, viewState }: {
  canBook?: boolean;
  viewState?: RefObject<AgentBookingsViewState | null>;
}) {
  const [restored] = useState(() => viewState?.current);
  const [rows, setRows] = useState<AgentBooking[]>([]); const [selected, setSelected] = useState<AgentBooking | null>(null); const [preview, setPreview] = useState<any>(null); const [cancellationKey, setCancellationKey] = useState<string | null>(null);
  const [category, setCategory] = useState(categories[0]); const [reason, setReason] = useState(''); const [acknowledged, setAcknowledged] = useState(false);
  const [filters, setFilters] = useState<BookingFilters>(restored?.filters ?? emptyFilters);
  const dateRange = useAgentDateRangeValidation(filters);
  const [applied, setApplied] = useState<BookingFilters>(restored?.applied ?? emptyFilters);
  const [page, setPage] = useState(restored?.page ?? 1);
  const [count, setCount] = useState(0);
  const [incomplete, setIncomplete] = useState(false);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ bookingId: string; message: string } | null>(null);
  const [pageSize, setPageSize] = useState(restored?.pageSize ?? 10);
  const pending = useRef<AbortController>(null);
  const pendingDetail = useRef<AbortController>(null);
  const detailTrigger = useRef<HTMLButtonElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const cache = useRef<BookingBatch>({ rows: [], next: 1, complete: false });
  const notice = feedback && feedback.bookingId === selected?.id ? feedback.message : '';

  async function load({ requested = page, query = applied, size = pageSize, refresh = false, more = false, maxBatches = 3 } = {}) {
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
      for (let read = 0; read < maxBatches && !batch.complete && (matches.length <= requested * size || (more && read === 0)); read += 1) {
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
  useLayoutEffect(() => {
    if (viewState) viewState.current = {
      filters, applied, page, pageSize,
      scannedBatches: loading && viewState.current?.applied === applied
        ? viewState.current.scannedBatches : cache.current.next - 1,
    };
  }, [filters, applied, page, pageSize, loading, viewState]);
  useEffect(() => {
    // Recover a deep page by scanning up to the same number of batches the agent
    // had already seen during this visit. New searches remain bounded per action.
    void load({ refresh: true, maxBatches: Math.max(3, restored?.scannedBatches ?? 0) });
    return () => {
      pending.current?.abort();
      pendingDetail.current?.abort();
    };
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
  function closeModal() {
    pendingDetail.current?.abort();
    setSelected(null); setPreview(null); setCancellationKey(null); setFeedback(null); setError('');
  }
  async function open(booking: AgentBooking, trigger: HTMLButtonElement, cancellation = false) {
    pendingDetail.current?.abort();
    const controller = new AbortController();
    pendingDetail.current = controller;
    detailTrigger.current = trigger;
    setSelected(booking); setError(''); setFeedback(null); setPreview(null); setCancellationKey(null);
    setCategory(categories[0]); setReason(''); setAcknowledged(false);
    try {
      const detail = await api.request<AgentBooking>(`/agent/bookings/${booking.id}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setSelected(current => current?.id === booking.id ? detail : current);
      if (cancellation) {
        const cancellationPreview = await api.request(`/agent/bookings/${booking.id}/cancellation/preview`, {
          method: 'POST', signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setCancellationKey(crypto.randomUUID());
        setPreview(cancellationPreview);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    }
  }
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
    <Panel><form ref={dateRange.formRef} className="agent-queue-filters" onSubmit={event => {
      event.preventDefault();
      if (dateRange.validate()) applyFilters(filters);
    }}>
      <Field label="Search booking, activity or traveller"><input ref={searchInput} type="search" value={filters.query}
        onChange={event => setFilters({ ...filters, query: event.target.value })} placeholder="Reference or keyword" /></Field>
      <Field label="Status"><select value={filters.status} onChange={event => setFilters({ ...filters, status: event.target.value })}>
        <option value="">All statuses</option>
        {bookingStatuses.map(([status, label]) => <option key={status} value={status}>{label}</option>)}
      </select></Field>
      <Field label="Service date from"><SharedDatePicker ariaLabel="Service date from" placeholder="Service date from" clearable
        value={filters.from} onChange={from => setFilters({ ...filters, from })} /></Field>
      <Field label="Service date to" error={dateRange.endDateError}><SharedDatePicker ariaLabel="Service date to" placeholder="Service date to" clearable
        value={filters.to} onChange={to => setFilters({ ...filters, to })} /></Field>
      <div className="agent-queue-actions">
        <button className="btn primary" type="submit" disabled={loading}>Apply filters</button>
        <button className="btn" type="button" onClick={() => {
          dateRange.reset();
          setFilters(emptyFilters);
          applyFilters(emptyFilters);
          searchInput.current?.focus();
        }}>Clear</button>
      </div>
    </form></Panel>
    {error && !selected && <ErrorBox error={error} />}
    <Panel>
      <h3 className="agent-queue-heading" ref={resultsHeading} tabIndex={-1}>{loading ? 'Loading bookings…' : 'Booking list'}</h3>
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
          <button className="btn small" onClick={event => void open(row, event.currentTarget)}>{row.status === 'WEATHER_RESCHEDULING' ? 'Weather options' : 'Details'}</button>
          {canBook && cancellable.includes(row.status) && !row.cancellation && <button className="btn small"
            onClick={event => void open(row, event.currentTarget, true)}>Cancel</button>}
        </div> },
      ]} />
      {!rows.length && !loading && !error && <div className="agent-empty">{incomplete
        ? 'No matches in the bookings scanned so far.' : 'No bookings match these filters.'}</div>}
      <AgentQueuePager page={page} size={pageSize} count={count} incomplete={incomplete} busy={loading} resultsHeading={resultsHeading}
        onPage={requested => void load({ requested })}
        onSize={size => { setPageSize(size); void load({ requested: 1, size }); }}
        onMore={() => void load({ more: true })} />
    </Panel>
    {selected && <AgentRecordDialog title={selected.publicCode || selected.bookingCode}
      detail={<p><Badge value={selected.status} /> · {selected.bookingMode?.replaceAll('_', ' ') || 'Legacy'} · {bookingVisitLabel(selected)}</p>}
      className="agent-booking-record" returnFocusTo={detailTrigger.current} closeLabel="Close" closeDisabled={busy}
      onClose={closeModal}>
      {error && <ErrorBox error={error} />}{notice && <div className="alert success">{notice}</div>}<h4>{productTitle(selected)} · {(selected.snapshot?.variantSnapshot as any)?.name || ''}</h4>{selected.snapshot?.productSnapshot?.qaOnlyTestFixture && <div className="qa-fixture-notice" role="status"><strong>QA only · insurance unverified</strong><span>This booking used an explicitly marked demo document and temporary QA override.</span></div>}<p><b>Price:</b> {money(selected.amount || 0, selected.currency)}</p>{selected.weatherReschedule && <WeatherReschedulePanel key={selected.weatherReschedule.id} bookingId={selected.id} amount={Number(selected.amount)} currency={selected.currency} method={selected.paymentMethod} refundStatus={selected.cancellation?.refund?.status} offer={selected.weatherReschedule} canBook={canBook} onChanged={async (action) => {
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
  </div>}<p role="status">Financial status: {selected.cancellation.financialState.replaceAll('_', ' ')}{selected.cancellation.refund && <> · Refund: {selected.cancellation.refund.status}</>}</p>{selected.cancellation.financialState === 'CANCELLED_NO_REFUND' && <p>No refund is due under the booked cancellation policy.</p>}</> : preview && <section><h4>Cancellation preview</h4>{preview.financialState === 'CANCELLED_PENDING_FINANCIAL' ? <p>Finance will review the refund entitlement after cancellation.</p> : <><p>Booking amount: {money(preview.bookingAmount ?? selected.amount ?? 0, preview.currency)}</p><p>Cancellation charge: {money(preview.cancellationCharge || 0, preview.currency)}</p><p>Expected refund: {money(preview.refundEntitlement || 0, preview.currency)}</p>{preview.financialState === 'CANCELLED_NO_REFUND' && <p role="status">No refund will be issued. The full booking amount is the cancellation charge.</p>}</>}{!preview.eligible && <p role="alert">Cancellation is unavailable: {(preview.reasonCodes || []).map((code: string) => code.replaceAll('_', ' ')).join(', ')}</p>}<label className="field"><span>Reason category</span><select value={category} onChange={(e) => setCategory(e.target.value)}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label><label className="field"><span>Reason</span><textarea value={reason} onChange={(e) => setReason(e.target.value)} required /></label><label className="check-row"><input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} /> I understand the cancellation outcome.</label><button className="btn accent" disabled={busy || !preview.eligible || !acknowledged || !reason.trim()} onClick={() => void cancelBooking()}>{busy ? 'Cancelling…' : 'Confirm cancellation'}</button></section>}<h4>Travellers</h4>{selected.travellers.map((traveller, index) => <div key={index}>{traveller.fullName || `Traveller ${index + 1}`} · {traveller.travellerType}</div>)}<h4>Timeline</h4>{selected.timeline.map((event, index) => <div key={index} className="timeline-row"><b>{event.eventType}</b><span>{new Date(event.createdAt).toLocaleString()}</span></div>)}
    </AgentRecordDialog>}
  </div>;
}
