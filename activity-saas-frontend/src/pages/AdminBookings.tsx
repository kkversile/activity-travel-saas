import AdminPartnerVoucher from './AdminPartnerVoucher';
import AdminBookingVoucherRecovery from './AdminBookingVoucherRecovery';
import AdminBookingBackup from './AdminBookingBackup';
import AdminBookingAmendment from './AdminBookingAmendment';
import AdminBookingReschedule from './AdminBookingReschedule';
import AdminBookingVendorContact from './AdminBookingVendorContact';
import { rescheduleDayLabel } from '../components/BookingRescheduleDetails';
import AdminBookingSummary from './AdminBookingSummary';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { api, ApiError, type AdminBooking, type AdminBookingNote, type AdminBookingPage, type BookingCancellation, type BookingView, type BookingFilterOptions } from '../api';
import { downloadCsv } from '../downloadCsv';
import { refreshAdminNavigationCounts } from '../layouts/adminNavigation';
import { ErrorBox, Loading, Panel, money } from '../components/Ui';
import { bookingAttentionIsUrgent, bookingChannelEvidence, bookingDeadlineLabel, bookingDisplayChannel, bookingDisplayStatus, bookingRegisterDate, bookingStatus, bookingTestPaymentLabel } from './admin-booking-presentation';
import { refundWorkflowHref, refundWorkflowLabel, supportCaseHref, type RefundWorkflow } from './admin-refund-navigation';

const queues = ['ALL', 'PENDING_MANUAL_REVIEW', 'PENDING_VENDOR_CONFIRMATION', 'CONFIRMED', 'REDEEMED', 'COMPLETED', 'CANCELLED', 'REJECTED', 'CONFIRMATION_EXPIRED', 'LEGACY'] as const;
const views: [BookingView, string][] = [['ATTENTION', 'Needs attention'], ['TODAY', 'Today'], ['UPCOMING', 'Upcoming'], ['PAST', 'Past'], ['ALL', 'All']];
const channels = [['ALL', 'All channels'], ['VOYA_WEB', 'Website & app'], ['VOYA_AGENT', 'Agent portal'], ['MMT', 'MakeMyTrip'],
  ['VENDOR_WEBSITE', 'Vendor website'], ['API', 'API partners']] as const;

function bookingFilters(query: string) {
  const params = new URLSearchParams(query);
  const dueSoon = params.get('section') === 'confirmation-due';
  const view = views.find(([key]) => key.toLowerCase() === params.get('view')?.toLowerCase())?.[0] ?? 'ATTENTION';
  const source = params.get('channel') || '';
  const recordedSource = source.startsWith('source:') && source.slice(7).trim().length > 0;
  return {
    dueSoon, view: dueSoon ? 'ALL' as const : view,
    vendor: params.get('vendorId') || '',
    channel: recordedSource ? source : channels.find(([key]) => key === source)?.[0] ?? 'ALL',
    queue: queues.find(key => key === params.get('status')) ?? 'ALL',
  };
}

const timelineLabels: Record<string, string> = {
  BOOKING_PENDING_VENDOR_CONFIRMATION: 'Awaiting vendor acceptance',
  BOOKING_PENDING_MANUAL_REVIEW: 'Awaiting Admin review',
  VENDOR_CONFIRMED: 'Vendor accepted the booking',
  MANUAL_CONFIRMED: 'Admin confirmed the booking',
  VENDOR_CONFIRMATION_REMINDER_SENT: 'Vendor confirmation reminder sent',
  BOOKING_FAILOVER_SELECTED: 'Reassigned to a backup vendor',
  CONFIRMATION_EXPIRED: 'Booking confirmation expired',
  BOOKING_CONFIRMATION_EXPIRED: 'Booking confirmation expired',
  MOCK_PAYMENT_CAPTURED: 'Test payment captured',
  WEBSITE_PAYMENT_CONFIRMED: 'Vendor website payment confirmed',
  VOUCHER_GENERATED: 'Voucher issued',
  ARCHIVE_RECORD_VERIFIED: 'Imported booking verified',
};

function timelineLabel(event: AdminBooking['timeline'][number], channel: string) {
  if (event.eventType === 'BOOKING_CREATED' && channel !== '—') return `Booked via ${channel}`;
  if (event.eventType === 'BOOKING_RESCHEDULE_APPROVED' && event.metadata?.staffAmendment) {
    return 'Booking departure amended by staff';
  }
  return timelineLabels[event.eventType] ?? (event.eventType.charAt(0).toUpperCase() + event.eventType.slice(1).toLowerCase().replaceAll('_', ' '));
}
type CancellationPreview = {
  eligible: boolean; reasonCodes?: string[]; financialState?: string; bookingVersion?: number;
  bookingAmount?: string; currency?: string; websitePayment?: boolean;
  cancellationCharge?: string; refundEntitlement?: string;
};
type CancellationReceipt = {
  status: 'CANCELLED';
  financialState: BookingCancellation['financialState'];
  cancellation: Omit<BookingCancellation, 'financialState' | 'refund'>;
  refund: BookingCancellation['refund'];
};
const cancellationBlockers: Record<string, string> = {
  BOOKING_NOT_CANCELLABLE: 'The booking status does not allow cancellation.',
  CANCELLATION_ALLOCATION_MISSING: 'The confirmed inventory allocation is missing.',
  CANCELLATION_ALLOCATION_AMBIGUOUS: 'More than one confirmed inventory allocation was found.',
  CANCELLATION_HOLD_MISSING: 'The active inventory hold is missing.',
  CANCELLATION_HOLD_AMBIGUOUS: 'More than one active inventory hold was found.',
  LEGACY_CANCELLATION_COMPATIBILITY_ONLY: 'This older booking cannot be cancelled from the register.',
};

function bookingActivity(booking: AdminBooking) {
  return booking.snapshot?.productSnapshot?.productName || booking.product?.publicCode || booking.product?.productCode || 'Legacy booking';
}

function registerMargin(booking: AdminBooking) {
  return booking.status === 'CANCELLED' ? null : booking.economicsSnapshot?.voyaRevenue ?? null;
}

function attentionLabel(booking: AdminBooking, reason: string) {
  const request = booking.rescheduleRequest;
  return reason === 'Reschedule request pending' && request?.status === 'PENDING'
    ? `Reschedule request · ${rescheduleDayLabel(request.originalSession)} → ${rescheduleDayLabel(request.requestedSession)}`
    : reason;
}

export function adminBookingExportRows(rows: AdminBooking[]) {
  const header = ['Booking', 'Channel', 'Activity', 'Vendor', 'Date', 'Customer paid', 'Our margin', 'Currency', 'Status', 'Test payment',
    'Displayed status', 'Attention', 'Confirmation deadline (UTC)', 'Open ticket valid from', 'Open ticket valid until'];
  return [header, ...rows.map(row => [
    row.publicCode || row.bookingCode,
    [bookingDisplayChannel(row), bookingChannelEvidence(row)?.publicCode].filter(Boolean).join(' · '),
    bookingActivity(row), row.vendorTenant?.name, row.serviceDate, row.amount, registerMargin(row),
    row.currency, row.status, bookingTestPaymentLabel(row), bookingDisplayStatus(row).label,
    row.attentionReasons?.map(reason => attentionLabel(row, reason)).join(' · '),
    row.status === 'PENDING_VENDOR_CONFIRMATION' ? row.confirmationDueAt : null,
    row.openValidFrom, row.openValidTo,
  ])];
}

function bookingRefundWorkflow(booking: AdminBooking): RefundWorkflow | null {
  if (booking.refundWorkflow !== undefined) return booking.refundWorkflow;
  const cancellation = booking.cancellation;
  const refund = cancellation?.refund;
  const status = refund?.status;
  const tab = cancellation?.financialState === 'CANCELLED_PENDING_FINANCIAL' ? 'review'
    : status === 'PENDING' ? 'pending' : status === 'FAILED' ? 'failed' : status === 'CONFIRMED' ? 'refunded' : null;
  return tab ? { refundTab: tab, cancellationId: tab === 'review' ? cancellation?.id : null,
    refundId: tab === 'review' ? null : refund?.id,
    refundReviewState: refund && booking.channel === 'VENDOR_WEBSITE' ? 'CHANNEL_MANAGED' : refund?.autoReason ? 'AUTOMATIC' : null } : null;
}

function bookingHref(id: string | null) {
  const url = new URL(window.location.href);
  if (url.searchParams.get('bookingId') !== id) url.searchParams.delete('supportTicketId');
  if (id) url.searchParams.set('bookingId', id);
  else url.searchParams.delete('bookingId');
  return url.pathname + url.search + url.hash;
}

function continueInDrawer(event: MouseEvent<HTMLElement>) {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export default function AdminBookings({ canOperate = true, canOpenRefunds = true, canOpenSupport = false, canLogDispute = false, canRetryVoucher = false }: {
  canOperate?: boolean; canOpenRefunds?: boolean; canOpenSupport?: boolean; canLogDispute?: boolean; canRetryVoucher?: boolean;
}) {
  const [rows, setRows] = useState<AdminBooking[]>([]);
  const [registerQuery, setRegisterQuery] = useState(() => location.search);
  const { dueSoon, view, vendor, channel, queue } = bookingFilters(registerQuery);
  const [counts, setCounts] = useState<AdminBookingPage['counts']>();
  const [options, setOptions] = useState<BookingFilterOptions>();
  const requestId = useRef(0);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 0 });
  const [bookingId, setBookingId] = useState(() => new URLSearchParams(location.search).get('bookingId'));
  const [detail, setSelected] = useState<AdminBooking | null>(null);
  const [detailError, setDetailError] = useState('');
  const [detailAttempt, setDetailAttempt] = useState(0);
  const selected = detail?.id === bookingId ? detail : null;
  const bookingDialog = useRef<HTMLDialogElement>(null);
  const bookingOpen = selected !== null;
  const [cancelPreview, setCancelPreview] = useState<CancellationPreview | null>(null);
  const [cancelCategory, setCancelCategory] = useState('OTHER');
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [cancelNotice, setCancelNotice] = useState('');
  const [cancelDetailsUnavailable, setCancelDetailsUnavailable] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [manualError, setManualError] = useState('');
  const [manualNotice, setManualNotice] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [exportCount, setExportCount] = useState<number>();

  useEffect(() => {
    const dialog = bookingDialog.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [bookingOpen]);

  function closeBooking() {
    if (cancelBusy || manualBusy) return;
    if (window.history.state?.adminBookingDrawer === bookingId) {
      window.history.back();
      return;
    }
    window.history.replaceState(window.history.state, '', bookingHref(null));
    setBookingId(null);
  }

  function selectBooking(id: string) {
    if (bookingId === id) {
      if (detailError) setDetailAttempt(attempt => attempt + 1);
      return;
    }
    window.history.pushState({ ...window.history.state, adminBookingDrawer: id }, '', bookingHref(id));
    setBookingId(id);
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
    else if (channel !== 'ALL') params.set('bookingSource', channel);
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
    function followLocation() {
      const query = location.search;
      const next = bookingFilters(query);
      if (next.dueSoon !== dueSoon || next.view !== view || next.vendor !== vendor || next.queue !== queue || next.channel !== channel) {
        setSearch('');
        setPage(1);
      }
      setRegisterQuery(query);
      setBookingId(new URLSearchParams(query).get('bookingId'));
    }
    window.addEventListener('popstate', followLocation);
    return () => window.removeEventListener('popstate', followLocation);
  }, [dueSoon, view, vendor, queue, channel]);

  function changeFilters(changes: Partial<Record<'view' | 'vendorId' | 'channel' | 'status' | 'section', string>>) {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries(changes)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.search !== location.search) {
      window.history.replaceState(window.history.state, '', url);
      setRegisterQuery(url.search);
    }
    setPage(1);
  }

  function changeView(key: BookingView) {
    changeFilters({ view: key === 'ATTENTION' ? '' : key.toLowerCase(), ...(dueSoon ? { section: '' } : {}) });
  }

  async function exportAll() {
    setExporting(true);
    setError('');
    setExportCount(undefined);
    try {
      const first = await api.request<AdminBookingPage>(`/admin/bookings?${bookingParams(1, 100)}`);
      const allRows = [...first.items];
      for (let currentPage = 2; currentPage <= first.pagination.totalPages; currentPage += 1) {
        const result = await api.request<AdminBookingPage>(`/admin/bookings?${bookingParams(currentPage, 100)}`);
        allRows.push(...result.items);
      }
      downloadCsv('admin-bookings.csv', adminBookingExportRows(allRows));
      setExportCount(allRows.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  }

  async function decide(action: 'confirm' | 'reject') {
    if (!selected || manualBusy || cancelBusy || manualNotice) return;
    const id = selected.id;
    const reason = rejectionReason.trim();
    if (action === 'reject' && !reason) return;
    setManualBusy(true);
    setManualError('');
    const isCurrent = () => new URLSearchParams(location.search).get('bookingId') === id;
    try {
      const endpointAction = action === 'confirm' ? 'manual-confirm' : 'manual-reject';
      await api.request(`/admin/bookings/${id}/${endpointAction}`, { method: 'POST', body: action === 'reject' ? JSON.stringify({ reason }) : undefined });
      if (isCurrent()) {
        setManualNotice(action === 'confirm' ? 'Booking confirmed.' : 'Booking rejected.');
        setRejecting(false);
        setRejectionReason('');
        setCancelPreview(null);
      }
      await refreshBooking(id);
    } catch (e) {
      if (isCurrent()) setManualError(e instanceof Error ? e.message : String(e));
    } finally {
      setManualBusy(false);
    }
  }

  async function previewCancellation() {
    if (!selected || manualBusy || cancelBusy) return;
    setCancelBusy(true);
    setCancelError('');
    setCancelNotice('');
    try {
      const result = await api.request<CancellationPreview>(`/admin/bookings/${selected.id}/cancellation/preview`, { method: 'POST' });
      setCancelPreview(result);
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : String(e));
    } finally {
      setCancelBusy(false);
    }
  }

  async function refreshCancellationDetails(id: string) {
    const isCurrent = () => new URLSearchParams(location.search).get('bookingId') === id;
    try {
      const updated = await api.request<AdminBooking>(`/admin/bookings/${id}`);
      if (!isCurrent()) return;
      if (updated.status === 'CANCELLED' && updated.cancellation) {
        setSelected(updated);
        setCancelDetailsUnavailable(false);
      } else {
        setCancelDetailsUnavailable(true);
      }
    } catch {
      if (isCurrent()) setCancelDetailsUnavailable(true);
    }
  }

  async function retryCancellationDetails(id: string) {
    setCancelBusy(true);
    try {
      await refreshCancellationDetails(id);
    } finally {
      setCancelBusy(false);
    }
  }

  async function cancelAsAdmin() {
    if (!selected || selected.cancellation || manualBusy || cancelBusy || !cancelPreview?.eligible || !cancelReason.trim()) return;
    const id = selected.id;
    const isCurrent = () => new URLSearchParams(location.search).get('bookingId') === id;
    setCancelBusy(true);
    setCancelError('');
    setCancelNotice('');
    try {
      const receipt = await api.request<CancellationReceipt>(`/admin/bookings/${id}/cancellation`, {
        method: 'POST',
        body: JSON.stringify({ reasonCategory: cancelCategory, reason: cancelReason.trim(), expectedBookingVersion: cancelPreview.bookingVersion }),
      });
      if (isCurrent()) {
        const cancellation: BookingCancellation = { ...receipt.cancellation, financialState: receipt.financialState, refund: receipt.refund };
        setSelected(current => current?.id === id ? {
          ...current, status: receipt.status, cancellation, voucherCode: null, refundWorkflow: undefined,
          attentionReasons: current.attentionReasons?.filter(reason => reason === 'Open booking support ticket'),
        } : current);
        setCancelPreview(null);
        setCancelReason('');
        const outcome = cancellation.financialState;
        const message = outcome === 'CANCELLED_PENDING_FINANCIAL' ? 'Finance will determine the cancellation charge and refund.'
          : outcome === 'REFUNDED' ? 'The refund is recorded.'
          : outcome === 'REFUND_PENDING' ? 'The refund was requested.'
          : outcome === 'CANCELLED_NO_REFUND' ? 'No refund is due.' : '';
        setCancelNotice(['Booking cancelled.', message].filter(Boolean).join(' '));
      }
      refreshAdminNavigationCounts();
      const reload = load();
      if (isCurrent()) await refreshCancellationDetails(id);
      await reload;
    } catch (e) {
      if (!isCurrent()) return;
      if (e instanceof ApiError && e.code === 'BOOKING_CHANGED') setCancelPreview(null);
      setCancelError(e instanceof Error ? e.message : String(e));
    } finally {
      setCancelBusy(false);
    }
  }

  useEffect(() => {
    setSelected(null);
    setDetailError('');
    if (!bookingId) return;
    setCancelPreview(null);
    setCancelReason('');
    setCancelCategory('OTHER');
    setCancelError('');
    setCancelNotice('');
    setCancelDetailsUnavailable(false);
    setManualError('');
    setManualNotice('');
    setRejecting(false);
    setRejectionReason('');
    const request = new AbortController();
    api.request<AdminBooking>(`/admin/bookings/${encodeURIComponent(bookingId)}`, { signal: request.signal }).then(booking => {
      if (!request.signal.aborted) setSelected(booking);
    }).catch(e => {
      if (!request.signal.aborted) setDetailError(e instanceof Error ? e.message : String(e));
    });
    return () => request.abort();
  }, [bookingId, detailAttempt]);

  async function refreshBooking(id: string) {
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

  const detailQuery = new URLSearchParams(window.location.search);
  const supportTicketId = canOpenSupport && selected?.id === detailQuery.get('bookingId') ? detailQuery.get('supportTicketId') : null;
  const openDispute = canOpenSupport ? selected?.openDispute : null;
  const refundWorkflow = selected && canOpenRefunds ? bookingRefundWorkflow(selected) : null;
  const refundLink = selected && refundWorkflow ? <a className="btn primary"
    href={refundWorkflowHref(selected.id, refundWorkflow, supportTicketId)}>{refundWorkflowLabel(refundWorkflow)}</a> : null;
  const confirmationExpired = selected?.status === 'CONFIRMATION_EXPIRED';
  const expiryRefund = confirmationExpired ? selected.cancellation?.refund : null;
  const unpublishedVoucher = selected?.attentionReasons?.includes('Partner voucher not published');
  const canSendVoucher = Boolean(selected?.voucherCode) ||
    !['FAILED', 'PENDING', 'PROCESSING'].includes(selected?.voucherGenerationStatus ?? '');
  const pages = Math.max(1, pagination.totalPages);
  return <>{error && <ErrorBox error={error} />}{detailError && <ErrorBox error={detailError} />}
    <div className="admin-hero"><div><h2>Bookings</h2><p className="muted">Every booking on every channel. Problems first.</p></div>
      <button className="btn" disabled={loading || exporting || pagination.total === 0} onClick={() => void exportAll()}>{exporting ? 'Exporting…' : 'Export'}</button>
    </div>
    {exportCount != null && <p className="alert success" role="status">
      Exported {exportCount.toLocaleString('en-IN')} {exportCount === 1 ? 'booking' : 'bookings'}.
    </p>}
    <div className="booking-view-tabs" role="group" aria-label="Booking views">{views.map(([key, label]) =>
      <button type="button" key={key} aria-label={counts ? `${label} ${counts[key]}` : label} aria-pressed={view === key} onClick={() => changeView(key)}>
        {label}{counts && <span className="booking-view-count">{counts[key]}</span>}
      </button>)}</div>
    {dueSoon && <div className="toolbar" aria-label="Alert filter">
      <strong>Vendor confirmation due in the next 2 hours</strong>
      <button type="button" className="btn small" onClick={() => changeView('ALL')}>Clear alert filter</button>
    </div>}
    <div className="toolbar booking-toolbar">
      <input className="search" aria-label="Search bookings" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Booking ID, voucher code, guest, phone" />
      <select aria-label="Channel" value={channel} onChange={e => changeFilters({ channel: e.target.value === 'ALL' ? '' : e.target.value })}>
        {channels.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        {options && <optgroup label="Recorded booking sources">{options.channels.map(code => <option key={code} value={'source:' + code}>{code}</option>)}</optgroup>}
      </select>
      <select aria-label="Vendor" value={vendor} onChange={e => changeFilters({ vendorId: e.target.value })}>
        <option value="">All vendors</option>{options?.vendors.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <select aria-label="Booking status" value={queue} onChange={e => changeFilters({ status: e.target.value === 'ALL' ? '' : e.target.value })}>
        {queues.map(key => <option key={key} value={key}>{key === 'ALL' ? 'All statuses'
          : key === 'LEGACY' ? 'Legacy records' : bookingStatus(key).label}</option>)}
      </select>
    </div>
    {loading ? <Loading /> : <Panel className="booking-list-panel">
      <div className="table-wrap"><table><thead><tr><th scope="col">Booking</th><th scope="col">Channel</th><th scope="col">Product · vendor</th><th scope="col">Activity date</th><th scope="col" className="num">Customer paid</th><th scope="col" className="num">Voya margin</th><th scope="col">Status</th></tr></thead><tbody>
        {rows.map(row => {
          const status = bookingDisplayStatus(row);
          const source = bookingChannelEvidence(row);
          const testPayment = bookingTestPaymentLabel(row);
          const margin = registerMargin(row);
          return <tr className="admin-booking-row" key={row.id} onClick={event => {
            if (continueInDrawer(event) && !(event.target as HTMLElement).closest('a') && !window.getSelection()?.toString()) selectBooking(row.id);
          }}>
            <td><a className="admin-booking-reference" href={bookingHref(row.id)} onClick={event => {
              if (!continueInDrawer(event)) return;
              event.preventDefault();
              selectBooking(row.id);
            }}>{row.publicCode || row.bookingCode}</a>{testPayment && <small>{testPayment}</small>}</td>
            <td>{bookingDisplayChannel(row)}{source?.publicCode && <small>{source.publicCode}</small>}</td>
            <td>{bookingActivity(row)}<small>{row.vendorTenant?.name || '—'}</small></td>
            <td>{bookingRegisterDate(row)}</td>
            <td className="num">{row.amount == null ? '—' : money(row.amount, row.currency)}</td>
            <td className="num">{margin == null ? '—' : money(Number(margin), row.economicsSnapshot?.currency || row.currency)}</td>
            <td><span className={`admin-booking-status is-${status.tone}`}>{status.label}</span>{row.attentionReasons?.map(reason =>
              <small className={`admin-booking-attention${bookingAttentionIsUrgent(reason, row.hasOpenDispute) ? ' is-urgent' : ''}`} key={reason}>
                {reason === 'Vendor confirmation due' ? bookingDeadlineLabel(row.confirmationDueAt) : attentionLabel(row, reason)}
              </small>)}</td>
          </tr>;
        })}
      </tbody></table>{!rows.length && <div className="empty">No bookings match these filters.</div>}</div>
      <div className="experience-footer-actions"><small>Page {page} of {pages} · {pagination.total} results</small><button className="btn" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}>Previous</button><button className="btn" disabled={page >= pagination.totalPages} onClick={() => setPage((current) => current + 1)}>Next</button></div>
    </Panel>}
    {selected && <dialog ref={bookingDialog} className="booking-detail admin-booking-drawer" aria-labelledby="admin-booking-title"
      onCancel={event => { event.preventDefault(); closeBooking(); }}
      onClick={event => {
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.target === event.currentTarget && event.clientX < bounds.left) closeBooking();
      }}>
      <div className="modal-head"><h3 id="admin-booking-title">{selected.publicCode || selected.bookingCode}</h3><button type="button" className="admin-drawer-close" aria-label="Close" disabled={cancelBusy || manualBusy} onClick={closeBooking}>×</button></div>
      {canOpenSupport && (supportTicketId || openDispute || selected.attentionReasons?.includes('Open booking support ticket') || canLogDispute && selected.recordType === 'CANONICAL') &&
        <div className="status-actions">
          {supportTicketId ? <a className="btn small" href={supportCaseHref(selected.id, supportTicketId)}>Back to support case</a>
          : selected.attentionReasons?.includes('Open booking support ticket') &&
            <a className="btn small" href={import.meta.env.BASE_URL + 'admin/support?' + new URLSearchParams({ bookingId: selected.id })}>Open support requests</a>}
          {openDispute && openDispute.id !== supportTicketId && (
            <a className="btn small" href={supportCaseHref(selected.id, openDispute.id)}>Open guest dispute {openDispute.code}</a>
          )}
          {canLogDispute && selected.recordType === 'CANONICAL' && !selected.hasOpenDispute && !openDispute &&
            <a className="btn small" href={import.meta.env.BASE_URL + 'admin/support?' + new URLSearchParams({ bookingId: selected.id, action: 'log-dispute' })}>Log guest dispute</a>}
        </div>}
      {cancelNotice && <div className="alert success" role="status">{cancelNotice}</div>}
      {cancelDetailsUnavailable && <div className="alert warning" role="alert">
        <p>Could not refresh the booking details.</p>
        <button type="button" className="btn small" disabled={cancelBusy}
          onClick={() => void retryCancellationDetails(selected.id)}>Refresh booking details</button>
      </div>}
      <AdminBookingSummary key={selected.id} booking={selected} canOperate={canOperate} onNoteSaved={note => saveBookingNote(selected.id, note)} />
      {manualNotice && <p className="alert success" role="status">{manualNotice}</p>}
      {manualError && <ErrorBox error={manualError} />}
      {canOperate && selected.recordType === 'CANONICAL' && selected.status === 'PENDING_MANUAL_REVIEW' && !manualNotice &&
        <section aria-label="Manual booking review">
          <h4>Review booking</h4>
          <div className="status-actions">
            <button type="button" className="btn primary" disabled={manualBusy || cancelBusy} onClick={() => void decide('confirm')}>Manual confirm</button>
            <button type="button" className="btn" disabled={manualBusy || cancelBusy} aria-expanded={rejecting}
              onClick={() => setRejecting(current => !current)}>Manual reject</button>
          </div>
          {rejecting && <form onSubmit={event => { event.preventDefault(); void decide('reject'); }}>
            <label className="field"><span>Rejection reason</span><textarea required disabled={manualBusy} value={rejectionReason}
              onChange={event => setRejectionReason(event.target.value)} /></label>
            <button type="submit" className="btn danger" disabled={manualBusy || !rejectionReason.trim()}>Confirm rejection</button>
          </form>}
        </section>}
      <section className="admin-booking-timeline" aria-label="Booking timeline">
        <h4>Timeline</h4>
        {selected.timeline.length ? <ol>{selected.timeline.map((event, i) => <li key={i}>
          <span>{timelineLabel(event, bookingDisplayChannel(selected))}</span>
          <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString()}</time>
          {(event.eventType === 'BOOKING_FAILOVER_SELECTED' || event.eventType === 'CONFIRMATION_EXPIRED' ||
            event.eventType === 'BOOKING_CONFIRMATION_EXPIRED' || event.metadata?.staffAmendment === true) &&
            event.reason && <small>{event.reason}</small>}
        </li>)}</ol> : <p className="muted">No booking history was recorded.</p>}
      </section>
      {canOperate && selected.recordType === 'CANONICAL' && selected.status === 'PENDING_VENDOR_CONFIRMATION' &&
        <AdminBookingVendorContact key={'contact:' + selected.id + ':' + (selected.vendorTenant?.id || '')}
          bookingId={selected.id} onNoteSaved={note => saveBookingNote(selected.id, note)} />}
      {refundLink && !confirmationExpired && <div className="row-actions booking-refund-actions">{refundLink}</div>}
      {confirmationExpired && <section aria-label="Refund after confirmation expiry">
        <h4>Refund after confirmation expiry</h4>
        {expiryRefund ? <p>{expiryRefund.status === 'CONFIRMED' ? 'Refund recorded'
          : expiryRefund.status === 'FAILED' ? 'Refund attempt failed'
          : expiryRefund.autoReason ? 'Automatic refund queued'
          : 'Refund awaiting Finance'} · {money(expiryRefund.amount, expiryRefund.currency)}</p>
          : <p>{selected.cancellation?.financialState === 'CANCELLED_PENDING_FINANCIAL'
            ? 'Finance review is pending.' : 'No refund has been recorded for this booking.'}</p>}
        {refundLink && <div className="row-actions booking-refund-actions">{refundLink}</div>}
      </section>}
      {canOperate && selected.channel === 'VOYA_AGENT' && selected.recordType === 'CANONICAL' && selected.status === 'CONFIRMED'
        && !selected.openValidFrom && !selected.cancellation && selected.rescheduleRequest?.status !== 'PENDING'
        && (selected.snapshot?.productSnapshot?.amendmentPolicy === 'DATE_CHANGE_24H' || selected.snapshot?.productSnapshot?.amendmentPolicy === 'CUSTOM') && !selected.snapshot.productSnapshot.qaOnlyTestFixture
        && <AdminBookingAmendment key={selected.id} bookingId={selected.id} amount={selected.amount} currency={selected.currency}
          onAmended={request => {
            const id = selected.id;
            setSelected(current => current?.id === id ? { ...current, rescheduleRequest: request, serviceDate: request.requestedSession.serviceDate, voucherCode: null } : current);
            setCancelPreview(null);
            void refreshBooking(id);
          }} />}
      {selected.rescheduleRequest && <AdminBookingReschedule key={selected.rescheduleRequest.id}
        bookingId={selected.id} request={selected.rescheduleRequest} amount={selected.amount} currency={selected.currency}
        canDecide={canOperate} canApprove={selected.status === 'CONFIRMED'} vendorConfirmationRequired={selected.bookingMode !== 'INSTANT'}
        onDecision={request => {
          const id = selected.id;
          setSelected(current => current?.id === id ? { ...current, rescheduleRequest: request } : current);
          setCancelPreview(null);
          void refreshBooking(id);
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
    {selected.recordType === 'CANONICAL' && selected.status === 'CONFIRMED' && <AdminBookingVoucherRecovery
      key={'generation:' + selected.id} bookingId={selected.id} status={selected.voucherGenerationStatus} canRetry={canRetryVoucher}
      onQueued={voucherGenerationStatus => setSelected(current => current?.id === selected.id ? { ...current, voucherGenerationStatus } : current)}
      onRefresh={() => refreshBooking(selected.id)} />}
    {canOperate && canSendVoucher && selected.recordType === 'CANONICAL' && selected.status === 'CONFIRMED'
      && (selected.hasPartnerVoucherChannel ?? (['OTA', 'PARTNER_API'].includes(selected.snapshot?.channelSnapshot?.type || '')
        || ['MMT', 'MAKEMYTRIP', 'API'].includes(String(selected.channel || '').toUpperCase())))
      && <AdminPartnerVoucher key={'voucher:' + selected.id} bookingId={selected.id} unpublished={unpublishedVoucher}
        onDeliveryChanged={() => refreshBooking(selected.id)} />}
      {cancelError && <ErrorBox error={cancelError} />}
      {selected.cancellation && !confirmationExpired && <section>
        <h4>Cancellation</h4>
        <p>{selected.cancellation.initiator} · {selected.cancellation.reasonCategory.replaceAll('_', ' ')}</p>
        <p>{selected.cancellation.reason}</p>
        {selected.cancellation.financialState === 'CANCELLED_PENDING_FINANCIAL'
          ? <p>Finance review is pending. Cancellation charge and refund entitlement have not been decided.</p>
          : <p>Cancellation charge: {money(selected.cancellation.cancellationCharge, selected.currency)} · Refund entitlement: {money(selected.cancellation.refundEntitlement, selected.currency)}</p>}
        <p role="status">Financial status: {selected.cancellation.financialState.replaceAll('_', ' ')}
          {selected.cancellation.refund && <> · Refund: {selected.cancellation.refund.status}</>}
        </p>
        {selected.cancellation.financialState === 'CANCELLED_NO_REFUND' && <p>No refund is due under the booked cancellation policy.</p>}
        <p className="muted">Booking amount and original margin are retained for reference. Cancellation settlement is handled separately in Finance.</p>
        {selected.economicsSnapshot?.voyaRevenue != null && <p>Original booking margin: {money(Number(selected.economicsSnapshot.voyaRevenue), selected.currency)}</p>}
      </section>}
      {canOperate && !selected.cancellation && selected.recordType === 'CANONICAL' &&
        ['CONFIRMED', 'PENDING_VENDOR_CONFIRMATION', 'PENDING_MANUAL_REVIEW'].includes(selected.status) &&
        <section aria-label="Administrator cancellation">
          <h4>Cancel booking</h4>
          {!cancelPreview && <p className="muted">Review the refund outcome before releasing the booking and voiding its voucher.</p>}
          {cancelPreview?.eligible ? <>
            <h5>Refund preview</h5>
            <dl className="booking-facts booking-money">
              <dt>Booking amount</dt><dd>{money(cancelPreview.bookingAmount ?? selected.amount ?? 0, cancelPreview.currency ?? selected.currency)}</dd>
              {cancelPreview.websitePayment && <>
                <dt>Cancellation charge</dt><dd>{money(cancelPreview.cancellationCharge ?? 0, cancelPreview.currency)}</dd>
                <dt>Refund entitlement</dt><dd>{money(cancelPreview.refundEntitlement ?? 0, cancelPreview.currency)}</dd>
              </>}
            </dl>
            <p role="status">{cancelPreview.websitePayment
              ? cancelPreview.financialState === 'CANCELLED_NO_REFUND'
                ? 'No refund is due for this website booking.'
                : 'Confirming will request this refund to the original payment method.'
              : 'Finance will determine the cancellation charge and refund after confirmation.'}</p>
            <label className="field"><span>Reason category</span>
              <select value={cancelCategory} onChange={e => setCancelCategory(e.target.value)}>
                <option value="CUSTOMER_REQUEST">Customer request</option>
                <option value="VENDOR_OPERATIONAL">Vendor operational</option>
                <option value="WEATHER">Weather</option>
                <option value="SAFETY">Safety</option>
                <option value="FORCE_MAJEURE">Force majeure</option>
                <option value="DUPLICATE">Duplicate booking</option>
                <option value="OTHER">Other</option>
              </select>
            </label>
            <label className="field"><span>Reason</span>
              <textarea required value={cancelReason} onChange={e => setCancelReason(e.target.value)} />
            </label>
            <button className="btn danger" disabled={cancelBusy || manualBusy || !cancelReason.trim()} onClick={() => void cancelAsAdmin()}>
              {cancelBusy ? 'Cancelling…' : 'Confirm admin cancellation'}
            </button>
          </> : <>
            {cancelPreview && <p role="status">
              {(cancelPreview.reasonCodes ?? []).map(code => cancellationBlockers[code]).filter(Boolean).join(' ') || 'This booking is no longer available to cancel.'}
            </p>}
            <button className="btn" disabled={cancelBusy || manualBusy} onClick={() => void previewCancellation()}>
              {cancelBusy ? 'Checking…' : cancelPreview ? 'Refresh preview' : 'Preview cancellation'}
            </button>
          </>}
        </section>}
    </dialog>}
  </>;
}
