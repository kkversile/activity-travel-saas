import { SharedDatePicker } from '../components/SharedDatePicker';
import { bookingVisitLabel } from "../components/Ui";
import { useEffect, useRef, useState } from 'react';
import { api, type AgentBooking } from '../api';
import './booking-payment.css';
import AgentVoucherPanel from '../components/AgentVoucherPanel';
import WeatherReschedulePanel from '../components/WeatherReschedulePanel';
import AgentBookingReschedule from '../components/AgentBookingReschedule';
import { Badge, ErrorBox, Field, Loading, Panel, shortDate, money } from '../components/Ui';

const cancellable = ['CONFIRMED', 'PENDING_VENDOR_CONFIRMATION', 'PENDING_MANUAL_REVIEW'];
const categories = ['CUSTOMER_REQUEST', 'DUPLICATE', 'OTHER'];
type CancellationResult = Partial<AgentBooking> & { financialState: string; refund?: NonNullable<AgentBooking['cancellation']>['refund'] };
function productTitle(booking: AgentBooking) { return (booking.snapshot?.productSnapshot as any)?.productName || '—'; }
function saveCsv(rows: AgentBooking[]) {
  const values = [['Booking', 'Product', 'Service date', 'Amount', 'Currency', 'Mode', 'Status'], ...rows.map((row) => [(row.publicCode || row.bookingCode), productTitle(row), row.serviceDate, row.amount, row.currency, row.bookingMode || 'Legacy', row.status])];
  const csv = values.map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); const link = document.createElement('a'); link.href = url; link.download = 'agent-bookings.csv'; link.click(); URL.revokeObjectURL(url);
}

export default function AgentBookings({ canBook = false }: { canBook?: boolean }) {
  const [rows, setRows] = useState<AgentBooking[]>([]); const [selected, setSelected] = useState<AgentBooking | null>(null); const [preview, setPreview] = useState<any>(null); const [cancellationKey, setCancellationKey] = useState<string | null>(null);
  const [category, setCategory] = useState(categories[0]); const [reason, setReason] = useState(''); const [acknowledged, setAcknowledged] = useState(false);
  const [status, setStatus] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [query, setQuery] = useState(''); const [page, setPage] = useState(1); const [hasNext, setHasNext] = useState(false);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ bookingId: string; message: string } | null>(null);
  const [pageSize, setPageSize] = useState(10);
  const requestId = useRef(0);
  const notice = feedback && feedback.bookingId === selected?.id ? feedback.message : '';

  async function load(nextPage = page) {
    const id = ++requestId.current;
    setLoading(true); setError('');
    try {
      const params = new URLSearchParams({ page: String(nextPage), limit: String(pageSize) });
      if (status) params.set('status', status); if (from) params.set('from', from); if (to) params.set('to', to); if (query.trim()) params.set('q', query.trim());
      const result = await api.request<AgentBooking[]>(`/agent/bookings?${params}`); if (id !== requestId.current) return;
      setRows(result); setHasNext(result.length === pageSize); setPage(nextPage);
    } catch (e) { if (id === requestId.current) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (id === requestId.current) setLoading(false); }
  }
  useEffect(() => { void load(1); }, [status, from, to, pageSize]);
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
      await load();
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return <div className="agent-page-stack"><div className="agent-section-heading"><div><h2>My bookings</h2><p>Search and follow bookings created by your Agent workspace.</p></div><button className="btn" onClick={() => saveCsv(rows)} disabled={!rows.length}>Export current page</button></div>

    <Panel><div className="agent-booking-filters"><Field label="Search booking or customer"><input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void load(1)} placeholder="Booking code or customer name" /></Field><Field label="Status"><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{['NEW', 'PENDING_VENDOR_CONFIRMATION', 'PENDING_MANUAL_REVIEW', 'CONFIRMED', 'WEATHER_RESCHEDULING', 'REDEEMED', 'COMPLETED', 'CANCELLED', 'VENDOR_REJECTED', 'MANUAL_REJECTED', 'EXPIRED'].map((item) => <option key={item}>{item}</option>)}</select></Field><Field label="Service date from"><SharedDatePicker ariaLabel="Service date from" placeholder="Service date from" clearable value={from} onChange={nextDate => setFrom(nextDate)} /></Field><Field label="Service date to"><SharedDatePicker ariaLabel="Service date to" placeholder="Service date to" clearable value={to} onChange={nextDate => setTo(nextDate)} /></Field><button className="btn primary" disabled={loading} onClick={() => void load(1)}>Search</button></div></Panel>
    {error && !selected && <ErrorBox error={error} />}
    <Panel title={loading ? 'Loading bookings…' : `${rows.length} booking${rows.length === 1 ? '' : 's'} · page ${page}`}><div className="agent-table-wrap"><table className="agent-table"><thead><tr><th>Booking</th><th>Product</th><th>Service date</th><th>Amount</th><th>Mode</th><th>Status</th><th>Actions</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><span className="agent-mono">{(row.publicCode || row.bookingCode)}</span>{row.mockPayment && <small className="booking-test">Test · {row.paymentStatus?.replaceAll('_',' ')||'Paid'}</small>}{row.snapshot?.productSnapshot?.qaOnlyTestFixture && <small className="qa-fixture-tag">QA only</small>}</td><td>{productTitle(row)}</td><td>{bookingVisitLabel(row)}</td><td>{money(row.amount || 0, row.currency)}</td><td>{row.bookingMode?.replaceAll('_', ' ') || 'Legacy'}</td><td><Badge value={row.status} /></td><td><div className="agent-row-actions"><button className="btn small" onClick={() => void open(row)}>{row.status === 'WEATHER_RESCHEDULING' ? 'Weather options' : 'Details'}</button>{canBook && cancellable.includes(row.status) && !row.cancellation && <button className="btn small" onClick={() => void openCancellation(row)}>Cancel</button>}</div></td></tr>)}</tbody></table></div>{!rows.length && <div className="agent-empty">No bookings match these filters.</div>}<div className="agent-pagination"><label>Rows per page <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>{[10, 25, 50].map(size => <option key={size}>{size}</option>)}</select></label><button className="btn small" disabled={page <= 1 || loading} onClick={() => void load(page - 1)}>Previous</button><span>Page {page}</span><button className="btn small" disabled={!hasNext || loading} onClick={() => void load(page + 1)}>Next</button></div></Panel>
    {selected && <div className="modal-backdrop" onClick={closeModal}><div className="voucher-modal booking-detail" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}><div className="modal-head"><div><h3>{(selected.publicCode || selected.bookingCode)}</h3><p><Badge value={selected.status} /> · {selected.bookingMode?.replaceAll('_', ' ') || 'Legacy'} · {bookingVisitLabel(selected)}</p></div><button className="btn small" onClick={closeModal}>Close</button></div>{error && <ErrorBox error={error} />}{notice && <div className="alert success">{notice}</div>}<h4>{productTitle(selected)} · {(selected.snapshot?.variantSnapshot as any)?.name || ''}</h4>{selected.snapshot?.productSnapshot?.qaOnlyTestFixture && <div className="qa-fixture-notice" role="status"><strong>QA only · insurance unverified</strong><span>This booking used an explicitly marked demo document and temporary QA override.</span></div>}<p><b>Price:</b> {money(selected.amount || 0, selected.currency)}</p>{selected.weatherReschedule && <WeatherReschedulePanel key={selected.weatherReschedule.id} bookingId={selected.id} amount={Number(selected.amount)} currency={selected.currency} method={selected.paymentMethod} refundStatus={selected.cancellation?.refund?.status} offer={selected.weatherReschedule} canBook={canBook} onChanged={async (action) => {
      const updated = await api.request<AgentBooking>(`/agent/bookings/${selected.id}`);
      setSelected(current => current?.id === updated.id ? updated : current);
      setFeedback({
        bookingId: updated.id,
        message: action === 'reschedule' ? 'New date confirmed. Check this booking for the replacement voucher.' : updated.cancellation?.refund?.autoReason
          ? 'Full refund selected. Rescheduling is closed.' : 'Full refund requested for Finance review.',
      });
      await load();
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
