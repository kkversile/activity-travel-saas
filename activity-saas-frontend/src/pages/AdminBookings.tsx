import AdminPartnerVoucher from './AdminPartnerVoucher';
import AdminBookingBackup from './AdminBookingBackup';
import AdminBookingAmendment from './AdminBookingAmendment';
import AdminBookingReschedule from './AdminBookingReschedule';
import AdminBookingVendorContact from './AdminBookingVendorContact';
import { rescheduleDayLabel } from '../components/BookingRescheduleDetails';
import AdminBookingSummary from './AdminBookingSummary';
import { bookingVisitLabel } from "../components/Ui";
import { useEffect, useRef, useState } from 'react';
import { api, type AdminBooking, type AdminBookingNote, type AdminBookingPage, type BookingView, type BookingFilterOptions } from '../api';
import { refreshAdminNavigationCounts } from '../layouts/adminNavigation';
import { Badge, ErrorBox, Loading, Panel, shortDate, money } from '../components/Ui';

const queues = [['ALL', 'All'], ['PENDING_MANUAL_REVIEW', 'Manual Review'], ['PENDING_VENDOR_CONFIRMATION', 'Vendor Pending'], ['CONFIRMED', 'Confirmed'], ['REDEEMED', 'Redeemed'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled'], ['REJECTED', 'Rejected'], ['CONFIRMATION_EXPIRED', 'Expired'], ['LEGACY', 'Legacy']] as const;
const views: [BookingView, string][] = [['ATTENTION', 'Needs attention'], ['TODAY', 'Today'], ['UPCOMING', 'Upcoming'], ['PAST', 'Past'], ['ALL', 'All']];
const channels = [['ALL', 'All channels'], ['WEBSITE', 'Website & app'], ['AGENT', 'Agent portal'], ['API', 'API partners']] as const;
const timelineLabels: Record<string, string> = {
  VENDOR_CONFIRMATION_REMINDER_SENT: 'Vendor confirmation reminder sent',
  BOOKING_FAILOVER_SELECTED: 'Reassigned to a backup vendor',
  CONFIRMATION_EXPIRED: 'Booking confirmation expired',
};

function channelLabel(row: AdminBooking) {
  const value = String(row.channel || row.bookingMode || '').toUpperCase();
  const type = String(row.snapshot?.channelSnapshot?.type || '').toUpperCase();
  if (type === 'INTERNAL_MARKETPLACE' || value.includes('AGENT')) return 'Agents';
  if (type === 'PARTNER_API' || value.includes('API')) return 'API';
  if (type === 'DIRECT' || ['VOYA_WEB', 'DIRECT - VOYA', 'VENDOR_WEBSITE'].includes(value)) return 'Website & app';
  return row.snapshot?.channelSnapshot?.name || row.channel || 'Channel unknown';
}

function channelDisplay(row: AdminBooking) {
  const label = channelLabel(row);
  const channel = row.snapshot?.channelSnapshot;
  return label === 'API' && channel?.publicCode
    ? `${label} · ${channel.publicCode}${channel.name ? ` · ${channel.name}` : ''}`
    : label;
}

export function adminBookingsCsv(rows: AdminBooking[]) {
  const header = ['Booking', 'Channel', 'Activity', 'Vendor', 'Date', 'Customer paid', 'Our margin', 'Currency', 'Status'];
  const escape = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const lines = rows.map((row) => [row.publicCode || row.bookingCode, channelDisplay(row), row.snapshot?.productSnapshot?.productName || row.product?.publicCode || row.product?.productCode || 'Legacy', row.vendorTenant?.name || '', row.serviceDate, row.amount || 0, row.economicsSnapshot?.voyaRevenue ?? '', row.currency || '', row.status].map(escape).join(','));
  return [header.map(escape).join(','), ...lines].join('\n');
}

function downloadCsv(rows: AdminBooking[]) {
  const blob = new Blob([adminBookingsCsv(rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = 'admin-bookings.csv'; link.click(); URL.revokeObjectURL(url);
}

function refundReviewPath(booking: AdminBooking) {
  const cancellation = booking.cancellation;
  const status = cancellation?.refund?.status;
  const tab = cancellation?.financialState === 'CANCELLED_PENDING_FINANCIAL' ? 'review'
    : status === 'PENDING' ? 'pending' : status === 'FAILED' ? 'failed' : status === 'CONFIRMED' ? 'refunded' : null;
  return tab ? import.meta.env.BASE_URL + 'admin/refunds?' + new URLSearchParams({ bookingId: booking.id, tab }) : null;
}

export default function AdminBookings({ canOperate = true, canOpenRefunds = true, canOpenSupport = false }: { canOperate?: boolean; canOpenRefunds?: boolean; canOpenSupport?: boolean }) {
  const [rows, setRows] = useState<AdminBooking[]>([]);
  const [dueSoon, setDueSoon] = useState(() => new URLSearchParams(location.search).get('section') === 'confirmation-due');
  const [view, setView] = useState<BookingView>(() => dueSoon || new URLSearchParams(location.search).get('view') === 'all' ? 'ALL' : 'ATTENTION');
  const [vendor, setVendor] = useState(() => new URLSearchParams(location.search).get('vendorId') || '');
  const [counts, setCounts] = useState<AdminBookingPage['counts']>();
  const [options, setOptions] = useState<BookingFilterOptions>();
  const requestId = useRef(0);
  const [queue, setQueue] = useState('ALL');
  const [channel, setChannel] = useState('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 0 });
  const [selected, setSelected] = useState<AdminBooking | null>(null);
  const bookingDialog = useRef<HTMLDialogElement>(null);
  const bookingOpen = selected !== null;
  const [cancelPreview, setCancelPreview] = useState<any | null>(null);
  const [cancelCategory, setCancelCategory] = useState('OTHER');
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [cancelNotice, setCancelNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const dialog = bookingDialog.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [bookingOpen]);

  function closeBooking() {
    if (cancelBusy) return;
    bookingDialog.current?.close();
    setSelected(null);
  }

  function bookingParams(page: number, limit: number) {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    params.set('view', view);
    if (dueSoon) params.set('confirmationDueSoon', '1');
    if (vendor) params.set('vendorTenantId', vendor);
    if (search.trim()) params.set('q', search.trim());
    if (queue === 'LEGACY') params.set('recordType', 'LEGACY');
    else if (queue === 'REJECTED') params.set('statusGroup', 'REJECTED');
    else if (queue !== 'ALL') params.set('status', queue);
    if (channel.startsWith('source:')) params.set('channel', channel.slice(7));
    else if (channel === 'API') params.set('channelType', 'PARTNER_API');
    else if (channel === 'AGENT') params.set('channelType', 'INTERNAL_MARKETPLACE');
    else if (channel === 'WEBSITE') params.set('channelType', 'DIRECT');
    return params;
  }

  async function load() {
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const params = bookingParams(page, 25);
      params.set('counts', '1');
      if (!options) params.set('filterOptions', '1');
      const result = await api.request<AdminBookingPage>(`/admin/bookings?${params}`);
      if (id !== requestId.current) return;
      setCounts(result.counts);
      if (result.filterOptions) setOptions(result.filterOptions);
      setRows(result.items);
      setPagination(result.pagination);
    } catch (e) {
      if (id === requestId.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => { window.clearTimeout(timer); requestId.current++; };
  }, [search, queue, channel, vendor, view, page, dueSoon]);

  useEffect(() => {
    function followAlert() {
      const params = new URLSearchParams(location.search);
      const selected = params.get('section') === 'confirmation-due';
      setDueSoon(selected);
      if (selected || dueSoon) {
        setView(selected || params.get('view') === 'all' ? 'ALL' : 'ATTENTION');
        setVendor(params.get('vendorId') || '');
        setQueue('ALL');
        setChannel('ALL');
        setSearch('');
        setPage(1);
      }
    }
    window.addEventListener('popstate', followAlert);
    return () => window.removeEventListener('popstate', followAlert);
  }, [dueSoon]);

  function changeView(key: BookingView) {
    if (dueSoon) {
      const url = new URL(location.href);
      url.searchParams.delete('section');
      window.history.replaceState(window.history.state, '', url);
      setDueSoon(false);
    }
    setView(key);
    setPage(1);
  }

  async function exportAll() {
    setExporting(true);
    setError('');
    try {
      const first = await api.request<AdminBookingPage>(`/admin/bookings?${bookingParams(1, 100)}`);
      const allRows = [...first.items];
      for (let currentPage = 2; currentPage <= first.pagination.totalPages; currentPage += 1) {
        const result = await api.request<AdminBookingPage>(`/admin/bookings?${bookingParams(currentPage, 100)}`);
        allRows.push(...result.items);
      }
      downloadCsv(allRows);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  }

  async function decide(id: string, action: 'confirm' | 'reject') {
    const reason = action === 'reject' ? window.prompt('Rejection reason') : '';
    if (action === 'reject' && !reason?.trim()) return;
    try {
      const endpointAction = action === 'confirm' ? 'manual-confirm' : 'manual-reject';
      await api.request(`/admin/bookings/${id}/${endpointAction}`, { method: 'POST', body: action === 'reject' ? JSON.stringify({ reason }) : undefined });
      refreshAdminNavigationCounts();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function previewCancellation() {
    if (!selected) return;
    setCancelBusy(true);
    setCancelError('');
    setCancelNotice('');
    try {
      const result = await api.request<any>(`/admin/bookings/${selected.id}/cancellation/preview`, { method: 'POST' });
      setCancelPreview(result);
      if (!result.eligible) setCancelError(`Cancellation unavailable: ${(result.reasonCodes || []).join(', ') || 'booking is not cancellable'}.`);
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : String(e));
    } finally {
      setCancelBusy(false);
    }
  }

  async function cancelAsAdmin() {
    if (!selected || !cancelPreview?.eligible || !cancelReason.trim()) return;
    setCancelBusy(true);
    setCancelError('');
    setCancelNotice('');
    try {
      await api.request(`/admin/bookings/${selected.id}/cancellation`, {
        method: 'POST',
        body: JSON.stringify({ reasonCategory: cancelCategory, reason: cancelReason.trim() }),
      });
      refreshAdminNavigationCounts();
      const updated = await api.request<AdminBooking>(`/admin/bookings/${selected.id}`);
      setSelected(updated);
      setCancelPreview(null);
      setCancelReason('');
      setCancelNotice('Booking cancelled. Finance must resolve the customer charge and refund before recording refund completion.');
      await load();
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : String(e));
    } finally {
      setCancelBusy(false);
    }
  }

  async function openBooking(id: string) {
    try {
      const detail = await api.request<AdminBooking>(`/admin/bookings/${id}`);
      setCancelPreview(null);
      setCancelReason('');
      setCancelCategory('OTHER');
      setCancelError('');
      setCancelNotice('');
      setSelected(detail);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  useEffect(() => {
    function openLinkedBooking() {
      const linkedId = new URLSearchParams(window.location.search).get('bookingId');
      if (linkedId) void openBooking(linkedId);
    }
    openLinkedBooking();
    window.addEventListener('popstate', openLinkedBooking);
    return () => window.removeEventListener('popstate', openLinkedBooking);
  }, []);

  async function refreshAfterReschedule(id: string) {
    refreshAdminNavigationCounts();
    try {
      const detail = await api.request<AdminBooking>(`/admin/bookings/${id}`);
      setSelected(current => current?.id === id ? detail : current);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reload the updated booking.');
    }
    await load();
  }

  function saveBookingNote(id: string, note: AdminBookingNote) {
    setSelected(current => current?.id === id
      ? { ...current, notes: [...(current.notes ?? []).filter(row => row.id !== note.id), note] }
      : current);
  }

  const refundReview = selected && canOpenRefunds ? refundReviewPath(selected) : null;
  const pages = Math.max(1, pagination.totalPages);
  return <>{error && <ErrorBox error={error} />}
    <div className="admin-hero"><div><h2>Bookings</h2><p className="muted">Every booking on every channel. Problems first.</p></div>
      <button className="btn" disabled={loading || exporting || pagination.total === 0} onClick={() => void exportAll()}>{exporting ? 'Exporting…' : 'Export'}</button>
    </div>
    <div className="admin-tabs booking-view-tabs" aria-label="Booking views">{views.map(([key, label]) =>
      <button key={key} aria-label={counts ? `${label} ${counts[key]}` : label} aria-pressed={view === key} className={view === key ? 'active' : ''} onClick={() => changeView(key)}>
        {label}{counts && <span className="booking-view-count">{counts[key]}</span>}
      </button>)}</div>
    {dueSoon && <div className="toolbar" aria-label="Alert filter">
      <strong>Vendor confirmation due in the next 2 hours</strong>
      <button type="button" className="btn small" onClick={() => changeView('ALL')}>Clear alert filter</button>
    </div>}
    <div className="toolbar booking-toolbar">
      <input className="search" aria-label="Search bookings" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Booking ID, voucher code, guest, phone" />
      <select aria-label="Channel" value={channel} onChange={e => { setChannel(e.target.value); setPage(1); }}>
        {channels.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        {options && <optgroup label="Recorded booking sources">{options.channels.map(code => <option key={code} value={'source:' + code}>{code}</option>)}</optgroup>}
      </select>
      <select aria-label="Vendor" value={vendor} onChange={e => { setVendor(e.target.value); setPage(1); }}>
        <option value="">All vendors</option>{options?.vendors.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <select aria-label="Booking status" value={queue} onChange={e => { setQueue(e.target.value); setPage(1); }}>
        {queues.map(([key, label]) => <option key={key} value={key}>{key === 'ALL' ? 'All statuses' : label}</option>)}
      </select>
    </div>
    {loading ? <Loading /> : <Panel className="booking-list-panel">
      <div className="table-wrap"><table><thead><tr><th>Booking</th><th>Channel</th><th>Activity · vendor</th><th>Activity date</th><th>Customer paid</th><th>Voya margin</th><th>Status</th><th /></tr></thead><tbody>
        {rows.map((row) => <tr key={row.id}>
          <td className="mono">{row.publicCode || row.bookingCode}<small>{row.status === 'CANCELLED' ? 'Voucher voided' : row.voucherCode || 'Voucher pending'}</small></td>
          <td>{channelLabel(row)}{row.snapshot?.channelSnapshot?.publicCode && <small>{row.snapshot.channelSnapshot.publicCode}{row.snapshot.channelSnapshot.name ? ` · ${row.snapshot.channelSnapshot.name}` : ''}</small>}</td>
          <td><b>{row.snapshot?.productSnapshot?.productName || row.product?.publicCode || row.product?.productCode || 'Legacy'}</b><small>{row.vendorTenant?.name || '—'}</small></td>
          <td>{bookingVisitLabel(row)}</td>
          <td>{money(row.amount || 0)} {row.currency || ''}</td>
          <td>{row.status === 'CANCELLED' || row.economicsSnapshot?.voyaRevenue == null ? '—' : money(Number(row.economicsSnapshot.voyaRevenue))}</td>
          <td><Badge value={row.status} />{row.attentionReasons?.map(reason => {
            const request = row.rescheduleRequest;
            return <small key={reason}>{reason === 'Reschedule request pending' && request?.status === 'PENDING'
              ? `Reschedule request · ${rescheduleDayLabel(request.originalSession)} → ${rescheduleDayLabel(request.requestedSession)}`
              : reason}</small>;
          })}</td>
          <td><button className="btn small" onClick={() => void openBooking(row.id)}>View</button>{canOperate && row.status === 'PENDING_MANUAL_REVIEW' && <><button className="btn accent small" onClick={() => void decide(row.id, 'confirm')}>Manual confirm</button><button className="btn small" onClick={() => void decide(row.id, 'reject')}>Manual reject</button></>}</td>
        </tr>)}
      </tbody></table>{!rows.length && <div className="empty">No bookings match these filters.</div>}</div>
      <div className="experience-footer-actions"><small>Page {page} of {pages} · {pagination.total} results</small><button className="btn" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Previous</button><button className="btn" disabled={page >= pagination.totalPages} onClick={() => setPage((current) => current + 1)}>Next</button></div>
    </Panel>}
    {selected && <dialog ref={bookingDialog} className="booking-detail admin-booking-drawer" aria-labelledby="admin-booking-title"
      onCancel={event => { event.preventDefault(); closeBooking(); }}
      onClick={event => {
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.target === event.currentTarget && event.clientX < bounds.left) closeBooking();
      }}>
      <div className="modal-head"><h3 id="admin-booking-title">{selected.publicCode || selected.bookingCode}</h3><button type="button" className="btn small" disabled={cancelBusy} onClick={closeBooking}>Close</button></div>
      {canOpenSupport && selected.attentionReasons?.includes('Open booking support ticket') && <div className="status-actions">
        <a className="btn small" href={import.meta.env.BASE_URL + 'admin/support?' + new URLSearchParams({ bookingId: selected.id })}>Open support requests</a>
      </div>}
      {cancelNotice && <div className="alert success" role="status">{cancelNotice}</div>}<AdminBookingSummary key={selected.id} booking={selected} canOperate={canOperate} onNoteSaved={note => saveBookingNote(selected.id, note)} />
      <section className="admin-booking-timeline" aria-label="Booking timeline"><h4>Timeline</h4>{selected.timeline.map((event, i) => <div className="timeline-row" key={i}>
        <div><b>{event.eventType === 'BOOKING_RESCHEDULE_APPROVED' && event.metadata?.staffAmendment ? 'Booking departure amended by staff'
          : timelineLabels[event.eventType] ?? (event.eventType.charAt(0).toUpperCase() + event.eventType.slice(1).toLowerCase().replaceAll('_', ' '))}</b>
          {(event.eventType === 'BOOKING_FAILOVER_SELECTED' || event.eventType === 'CONFIRMATION_EXPIRED' || event.metadata?.staffAmendment === true) &&
            event.reason && <small>{event.reason}</small>}</div>
        <span>{new Date(event.createdAt).toLocaleString()}</span>
      </div>)}</section>
      {canOperate && selected.recordType === 'CANONICAL' && selected.status === 'PENDING_VENDOR_CONFIRMATION' &&
        <AdminBookingVendorContact key={'contact:' + selected.id + ':' + (selected.vendorTenant?.id || '')}
          bookingId={selected.id} onNoteSaved={note => saveBookingNote(selected.id, note)} />}
      {refundReview && <div className="row-actions booking-refund-actions"><a className="btn primary" href={refundReview}>Open refund request</a></div>}
      {canOperate && selected.channel === 'VOYA_AGENT' && selected.recordType === 'CANONICAL' && selected.status === 'CONFIRMED'
        && !selected.openValidFrom && !selected.cancellation && selected.rescheduleRequest?.status !== 'PENDING'
        && (selected.snapshot?.productSnapshot?.amendmentPolicy === 'DATE_CHANGE_24H' || selected.snapshot?.productSnapshot?.amendmentPolicy === 'CUSTOM') && !selected.snapshot.productSnapshot.qaOnlyTestFixture
        && <AdminBookingAmendment key={selected.id} bookingId={selected.id} amount={selected.amount} currency={selected.currency}
          onAmended={request => {
            const id = selected.id;
            setSelected(current => current?.id === id ? { ...current, rescheduleRequest: request, serviceDate: request.requestedSession.serviceDate, voucherCode: null } : current);
            setCancelPreview(null);
            void refreshAfterReschedule(id);
          }} />}
      {selected.rescheduleRequest && <AdminBookingReschedule key={selected.rescheduleRequest.id}
        bookingId={selected.id} request={selected.rescheduleRequest} amount={selected.amount} currency={selected.currency}
        canDecide={canOperate} canApprove={selected.status === 'CONFIRMED'} vendorConfirmationRequired={selected.bookingMode !== 'INSTANT'}
        onDecision={request => {
          const id = selected.id;
          setSelected(current => current?.id === id ? { ...current, rescheduleRequest: request } : current);
          setCancelPreview(null);
          void refreshAfterReschedule(id);
        }} />}
      {canOperate && selected.recordType === 'CANONICAL' && selected.status === 'PENDING_VENDOR_CONFIRMATION' &&
      <AdminBookingBackup key={selected.id + ':' + (selected.vendorTenant?.id || '')} id={selected.id}
        onReassigned={updated => {
          setSelected(current => current?.id === updated.id ? { ...updated, notes: current.notes } : current);
          setCancelPreview(null);
          setCancelNotice('Booking reassigned to the backup vendor.');
          refreshAdminNavigationCounts();
          void load();
        }} />}
    {canOperate && selected.recordType === 'CANONICAL' && selected.status === 'CONFIRMED'
      && (['OTA', 'PARTNER_API'].includes(selected.snapshot?.channelSnapshot?.type || '')
        || ['MMT', 'MAKEMYTRIP', 'API'].includes(String(selected.channel || '').toUpperCase()))
      && <AdminPartnerVoucher key={selected.id} bookingId={selected.id} />}
    {cancelError && <ErrorBox error={cancelError} />}{selected.cancellation && <section><h4>Cancellation</h4><p>{selected.cancellation.initiator} · {selected.cancellation.reasonCategory.replaceAll('_', ' ')}</p><p>{selected.cancellation.reason}</p>{selected.cancellation.financialState === 'CANCELLED_PENDING_FINANCIAL' ? <p>Finance review is pending. Cancellation charge and refund entitlement have not been decided.</p> : <p>Cancellation charge: {money(selected.cancellation.cancellationCharge, selected.currency)} · Refund entitlement: {money(selected.cancellation.refundEntitlement, selected.currency)}</p>}<p role="status">Financial status: {selected.cancellation.financialState.replaceAll('_', ' ')}{selected.cancellation.refund && <> · Refund: {selected.cancellation.refund.status}</>}</p>{selected.cancellation.financialState === 'CANCELLED_NO_REFUND' && <p>No refund is due under the booked cancellation policy.</p>}<p className="muted">Booking amount and original margin are retained for reference. Cancellation settlement is handled separately in Finance.</p>{selected.economicsSnapshot?.voyaRevenue != null && <p>Original booking margin: {money(Number(selected.economicsSnapshot.voyaRevenue), selected.currency)}</p>}</section>}{canOperate && !selected.cancellation && selected.recordType === 'CANONICAL' && ['CONFIRMED', 'PENDING_VENDOR_CONFIRMATION', 'PENDING_MANUAL_REVIEW'].includes(selected.status) && <section aria-label="Administrator cancellation"><h4>Cancel booking</h4><p className="muted">Admin cancellation releases the booking and voids its voucher. Finance reviews the refund separately; this step does not choose or issue a refund.</p>{cancelPreview ? <><p role="status">{cancelPreview.eligible ? `Eligible · ${cancelPreview.financialState?.replaceAll('_', ' ') || 'financial review required'}` : `Not eligible · ${(cancelPreview.reasonCodes || []).join(', ')}`}</p>{cancelPreview.eligible && <><label className="field"><span>Reason category</span><select value={cancelCategory} onChange={(e) => setCancelCategory(e.target.value)}><option value="CUSTOMER_REQUEST">Customer request</option><option value="VENDOR_OPERATIONAL">Vendor operational</option><option value="WEATHER">Weather</option><option value="SAFETY">Safety</option><option value="FORCE_MAJEURE">Force majeure</option><option value="DUPLICATE">Duplicate booking</option><option value="OTHER">Other</option></select></label><label className="field"><span>Reason</span><textarea required value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} /></label><button className="btn danger" disabled={cancelBusy || !cancelReason.trim()} onClick={() => void cancelAsAdmin()}>{cancelBusy ? 'Cancelling…' : 'Confirm admin cancellation'}</button></>}</> : <button className="btn" disabled={cancelBusy} onClick={() => void previewCancellation()}>{cancelBusy ? 'Checking…' : 'Preview cancellation'}</button>}</section>}</dialog>}
  </>;
}
