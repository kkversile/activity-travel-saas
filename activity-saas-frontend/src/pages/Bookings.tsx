import { helpLink } from '../vendorHelp';
import { savedPickupDetails } from '../../../activity-saas-backend/src/common/booking-pickup';
import BookingAddOnLines from '../components/BookingAddOnLines';
import { bookingVisitLabel } from '../components/Ui';
import { useEffect, useReducer, useRef, useState } from 'react';
import { api, type VendorBooking } from '../api';
import './booking-payment.css';
import { ErrorBox, Loading, money } from '../components/Ui';
import FilePreviewDialog from '../components/FilePreviewDialog';

import {
  bookingParams,
  bookingSource,
  guestCount,
  initialFilters,
  leadName,
  payout,
  queues,
  readable,
  remaining,
  statuses,
  type Filters,
  type Queue,
} from './vendor-booking-views';
import './vendor-bookings.css';
import RedeemVoucher, { serviceFuture, serviceToday } from '../components/RedeemVoucher';

const compactDate = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });

function BookingStatus({ row }: { row: VendorBooking }) {
  return (
    <span className={'vb-status ' + row.status}>
      {row.cancellation?.noShow ? 'No-show' : statuses[row.status as keyof typeof statuses] || readable(row.status)}
    </span>
  );
}
type BookingActionDialog = {
  refundMessage?: string;
  declineChoice?: string;
  bookingId: string;
  action: 'reject' | 'cancel';
  reason: string;
  reasonCategory: string;
  preview?: any;
};
export default function Bookings({ onActions }: { onActions?: (count: number) => void }) {
  const route = new URLSearchParams(window.location.search);
  const initialSearch = route.get('q') || '';
  const initialQueue = queues.find(([key]) => key === route.get('queue'))?.[0];
  const [voucherPreview, setVoucherPreview] = useState<{ id: string; originalName: string; mimeType: string } | null>(null);
  const [completion, setCompletion] = useState<VendorBooking | null>(null);
  const [completionReason, setCompletionReason] = useState('');
  const [completionError, setCompletionError] = useState('');
  const [completionBusy, setCompletionBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [rows, setRows] = useState<VendorBooking[]>([]);
  const [filter, setFilter] = useState<Queue>(initialQueue ?? (initialSearch ? 'ALL' : 'UPCOMING'));
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 0 });
  const linkedBooking = useRef(route.get('booking'));
  const [selected, setSelected] = useState<VendorBooking | null>(null);
  const [actionDialog, setActionDialog] = useState<BookingActionDialog | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState({ ...initialFilters, search: initialSearch });
  const [search, setSearch] = useState(initialSearch);
  const requestKey = bookingParams(query, filter, page).toString();
  const [loadedKey, setLoadedKey] = useState('');
  const [counts, setCounts] = useState<Partial<Record<Queue, number>>>({});
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [now, setNow] = useState(Date.now);
  const [revision, refresh] = useReducer((n) => n + 1, 0);
  const requestId = useRef(0);
  const detailsId = useRef(0);
  const drawer = useRef<HTMLDialogElement>(null);
  const decisionDialog = useRef<HTMLDialogElement>(null);
  const decisionId = actionDialog?.bookingId ?? completion?.id;
  function dismissDecision() {
    if (actionBusy || completionBusy) return;
    setActionDialog(null);
    setCompletion(null);
    setError('');
    setCompletionError('');
  }
  const trigger = useRef<HTMLButtonElement | null>(null);
  function apply(changes: Partial<Filters>, queue = filter) {
    setQuery((prev) => ({ ...prev, search, ...changes }));
    setFilter(queue);
    setPage(1);
    setNotice('');
  }
  useEffect(() => {
    if (search === query.search) return;
    const timer = window.setTimeout(() => apply({ search }), 300);
    return () => window.clearTimeout(timer);
  }, [search, query.search]);
  useEffect(() => {
    const seq = ++requestId.current;
    let pending = false;
    async function fetchRows(background = false) {
      if (pending || (background && document.hidden)) return;
      pending = true;
      if (!background) {
        setLoading(true);
        setError('');
      }
      try {
        const result = await api.request<{
          items: VendorBooking[];
          pagination: typeof pagination;
          counts?: typeof counts;
          outletActions?: number;
          products?: typeof products;
        }>(`/vendor/bookings/page?${requestKey}`);
        if (seq !== requestId.current) return;
        if (page > Math.max(1, result.pagination.totalPages)) {
          setPage(Math.max(1, result.pagination.totalPages));
          return;
        }
        setLoadedKey(requestKey);
        setRows(result.items);
        setPagination(result.pagination);
        setCounts(result.counts || {});
        if (result.outletActions != null) onActions?.(result.outletActions);
        setProducts(result.products || []);
        setNow(Date.now());
        setSelected((prev) =>
          prev && ['PENDING_VENDOR_CONFIRMATION', 'CONFIRMED', 'REDEEMED'].includes(prev.status) &&
          !result.items.some((r) => r.id === prev.id && r.status === prev.status)
            ? null
            : prev,
        );
      } catch (e) {
        if (seq === requestId.current && !background) {
          setError(e instanceof Error ? e.message : String(e));
          setRows([]);
          setCounts({});
          setPagination({ page, limit: 25, total: 0, totalPages: 0 });
        }
      } finally {
        pending = false;
        if (seq === requestId.current) setLoading(false);
      }
    }
    void fetchRows();
    const reload = () => void fetchRows(true);
    const poll = window.setInterval(reload, filter === 'ACTION' ? 10000 : 30000);
    document.addEventListener('visibilitychange', reload);
    return () => {
      ++requestId.current;
      ++detailsId.current;
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', reload);
    };
  }, [requestKey, page, revision, onActions]);
  const hasPending = rows.some((row) => row.status === 'PENDING_VENDOR_CONFIRMATION');
  useEffect(() => {
    if (!hasPending) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasPending]);
  useEffect(() => {
    if (!selected) return;
    const el = drawer.current!;
    if (el.showModal) el.showModal();
    else el.open = true;
    return () => {
      ++detailsId.current;
      el.close?.();
      trigger.current?.focus({ preventScroll: true });
    };
  }, [selected?.id]);
  useEffect(() => {
    const dialog = decisionDialog.current;
    if (!decisionId || !dialog) return;
    const opener = trigger.current;
    dialog.showModal();
    (dialog.querySelector('textarea') ?? dialog.querySelector('select'))?.focus();
    return () => {
      dialog.close();
      opener?.focus({ preventScroll: true });
    };
  }, [decisionId]);
  useEffect(() => {
    if (!selected || !(selected.status === 'WEATHER_RESCHEDULING' ||
        (selected.cancellation?.refund?.autoReason && selected.cancellation.refund.status === 'PENDING'))) return;
    const id = selected.id;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const next = await api.request<VendorBooking>('/vendor/bookings/' + id);
        if (active) setSelected(current => current?.id === id ? {...next, publicCode:next.publicCode || current.publicCode} : current);
      } catch { /* Keep the current view if the network is temporarily unavailable. */ }
    }, 6000);
    return () => { active = false; window.clearInterval(timer); };
  }, [selected?.id, selected?.status, selected?.cancellation?.refund?.status]);

  async function openDetails(row: VendorBooking, button: HTMLButtonElement | null) {
    const seq = ++detailsId.current;
    trigger.current = button;
    setError('');
    setNotice('');
    try {
      const detail = await api.request<VendorBooking>(`/vendor/bookings/${row.id}`);
      if (seq === detailsId.current) setSelected({ ...detail, publicCode: detail.publicCode || row.publicCode });
    } catch (e) {
      if (seq === detailsId.current) setError(e instanceof Error ? e.message : String(e));
    }
  }
  useEffect(() => {
    const row = rows.find(item => item.id === linkedBooking.current);
    if (!row) return;
    linkedBooking.current = null;
    void openDetails(row, null);
  }, [rows]);

  async function confirmBooking(row: VendorBooking) {
    if (actionBusy) return;
    setActionBusy(true);
    setError('');
    try {
      await api.request('/vendor/bookings/' + row.id + '/confirm', { method: 'POST' });
      setSelected(null);
      setNotice((row.publicCode || row.bookingCode) + ' confirmed.');
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  }
  async function viewVoucher(row: VendorBooking) {
    const seq = ++detailsId.current;
    setError('');
    try {
      const voucher = await api.request<{ currentVoucher?: { fileId: string }; reason?: string }>(
        '/vendor/fulfilment/' + row.id + '/voucher',
      );
      if (seq !== detailsId.current) return;
      if (!voucher.currentVoucher) {
        setError('Voucher unavailable · ' + (voucher.reason || 'not ready'));
        return;
      }
      setSelected(null);
      setVoucherPreview({
        id: voucher.currentVoucher.fileId,
        originalName: (row.publicCode || row.bookingCode) + '-voucher.pdf',
        mimeType: 'application/pdf',
      });
    } catch (e) {
      if (seq === detailsId.current) setError(e instanceof Error ? e.message : String(e));
    }
  }
  function closeDetails() {
    if (actionBusy) return;
    setError('');
    setSelected(null);
  }
  async function cancelService(id: string, noShow = false) {
    if (actionBusy) return;
    setActionBusy(true);
    setError('');
    try {
      const preview = await api.request<any>(`/vendor/bookings/${id}/cancellation/preview`, { method: 'POST' });
      if (!preview.eligible) {
        setError((preview.reasonCodes || ['Booking cannot be cancelled']).join(', '));
        return;
      }
      if (noShow && preview.noShowRefundPct == null) {
        setError('A no-show requires a saved no-show policy and a service start time or date-only cutoff that has passed. The booking is unchanged.');
        return;
      }
      setSelected(null);
      setActionDialog({ bookingId: id, action: 'cancel', reason: '', reasonCategory: noShow ? 'NO_SHOW' : 'OTHER', preview: {...preview, autoWeather:selected?.autoWeather,autoDirectWeather:selected?.autoDirectWeather} });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  }
  async function submitBookingAction() {
    if (!actionDialog || !actionDialog.reason.trim()) return;
    setActionBusy(true);
    setError('');
    try {
      if (actionDialog.action === 'reject')
        await api.request(`/vendor/bookings/${actionDialog.bookingId}/reject`, {
          method: 'POST',
          body: JSON.stringify({ reason: actionDialog.reason.trim() }),
        });
      else {
        const saved = await api.request<{ status: string }>(`/vendor/bookings/${actionDialog.bookingId}/cancellation`, {
          method: 'POST',
          body: JSON.stringify({
            reason: actionDialog.reason.trim(),
            reasonCategory: actionDialog.reasonCategory === 'NO_SHOW' ? 'OTHER' : actionDialog.reasonCategory,
            ...(actionDialog.reasonCategory === 'NO_SHOW' ? { noShow: true } : {}),
            expectedBookingVersion: actionDialog.preview?.bookingVersion,
          }),
        });
        if (saved.status === 'WEATHER_RESCHEDULING')
          setNotice('Weather offer sent to the booking agent. The original voucher is void.');
      }
      if (actionDialog.reasonCategory === 'NO_SHOW') setNotice('Booking marked as a no-show.');
      if (actionDialog.action === 'reject') setNotice('Booking rejected.');
      setActionDialog(null);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setActionBusy(false);
    }
  }
  async function downloadExport() {
    try {
      const params = bookingParams(query, filter);
      const blob = await api.blob(`/vendor/bookings/export.csv${params.toString() ? `?${params.toString()}` : ''}`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'vendor-bookings.csv';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function openCompletion(row: VendorBooking) {
    setCompletionError('');
    setCompletionReason('');
    setNotice('');
    try {
      const detail = await api.request<VendorBooking>(`/vendor/bookings/${row.id}`);
      setCompletion({ ...detail, publicCode: detail.publicCode || row.publicCode });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function completeBooking() {
    if (!completion || completionBusy || (!completion.snapshot?.sessionSnapshot?.endsAt && !completionReason.trim())) return;
    setCompletionBusy(true);
    setCompletionError('');
    try {
      await api.request(`/vendor/manifest/bookings/${completion.id}/complete`, {
        method: 'POST',
        body: JSON.stringify(completionReason.trim() ? { reason: completionReason.trim() } : {}),
      });
      setCompletion(null);
      refresh();
      setNotice('Booking completed.');
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setCompletionError(
        message.includes('SERVICE_NOT_ENDED')
          ? 'The service has not ended yet. Complete this booking after the scheduled end time.'
          : message.includes('COMPLETION_REQUIRES_REDEEMED')
            ? 'Redeem the voucher before completing this booking.'
            : message,
      );
    } finally {
      setCompletionBusy(false);
    }
  }
  const pickup = savedPickupDetails(selected?.snapshot?.pickupSnapshot);
  const pageHeader = (
    <header className="partner-page-header">
      <div>
        <h1>Bookings</h1>
        <p>Every booking for your products. Accept on-request bookings before they expire.</p>
      </div>
      <div className="partner-page-actions">
        <button
          type="button"
          className="btn"
          title="Download the current booking results as CSV"
          onClick={() => void downloadExport()}
        >
          Export
        </button>
        <RedeemVoucher primary openFromHash onRedeemed={refresh} />
      </div>
    </header>
  );
  const deadlinePassed =
    selected && selected.status === 'PENDING_VENDOR_CONFIRMATION' ? remaining(selected, now) === 'Deadline passed' : false;
  return (
    <div className="vb-page">
      {pageHeader}

      {error && !selected && !actionDialog && <ErrorBox error={error} />}
      {notice && (
        <div className="alert success" role="status">
          {notice}
        </div>
      )}
      <nav className="vb-tabs" aria-label="Booking views">
        {queues.map(([value, label]) => (
          <button type="button" key={value} aria-pressed={value === filter} onClick={() => apply({}, value)}>
            {label} <span>{counts[value] ?? '–'}</span>
          </button>
        ))}
      </nav>
      <div className="vb-filters">
        <input
          type="search"
          aria-label="Search bookings"
          title="Search by booking ID, guest, product, agent or channel"
          placeholder="Search booking ID, guest, product or agent"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply({});
          }}
        />
        <select
          aria-label="Product"
          title={products.find(product => product.id === query.productId)?.name}
          value={query.productId}
          onChange={(e) => apply({ productId: e.target.value })}
        >
          <option value="">All products</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <input type="date" aria-label="Service date from" value={query.from} max={query.to || undefined}
          onChange={e => { if (e.currentTarget.reportValidity()) apply({ from: e.target.value }); }} />
        <input type="date" aria-label="Service date to" value={query.to} min={query.from || undefined}
          onChange={e => { if (e.currentTarget.reportValidity()) apply({ to: e.target.value }); }} />
      </div>
      {!error && (loadedKey !== requestKey || (loading && !rows.length)) ? (
        <Loading />
      ) : (
        <>
          <div className="vb-list" role="region" aria-label="Booking results" tabIndex={0} aria-busy={loading}>
            <table aria-label="Bookings">
              <thead>
                <tr>
                  <th>Activity date</th>
                  <th>Booking</th>
                  <th>Product · option</th>
                  <th>Lead guest</th>
                  <th className="vb-num">Guests</th>
                  <th className="vb-num">You receive</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const due = remaining(row, now);
                  const code = row.publicCode || row.bookingCode;
                  const amountHidden = ['CANCELLED', 'VENDOR_REJECTED', 'MANUAL_REJECTED', 'CONFIRMATION_EXPIRED'].includes(
                    row.cancellation?.noShow ? 'CANCELLED' : row.status,
                  );
                  return (
                    <tr
                      key={row.id}
                      onClick={(event) => {
                        if (!(event.target as Element).closest('button,a'))
                          event.currentTarget.querySelector('button')?.click();
                      }}
                    >
                      <td>
                        <strong>{row.serviceDate ? compactDate.format(new Date(row.serviceDate)) : bookingVisitLabel(row)}</strong>
                        <small>{row.snapshot?.sessionSnapshot?.localStartTime}</small>
                        {row.completedOn && <small>Completed {compactDate.format(new Date(row.completedOn))}</small>}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="vb-code"
                          aria-label={'View ' + code}
                          onClick={(e) => void openDetails(row, e.currentTarget)}
                        >
                          <span className="vb-reference">{code}</span> {row.mockPayment && <small className="booking-test">Test · {readable(row.paymentStatus || 'Paid')}</small>}
                        </button>
                        <small>{bookingSource(row)}</small>
                      </td>
                      <td>
                        {row.productName || row.snapshot?.productSnapshot?.productName || 'Legacy'}
                        <small>{row.snapshot?.variantSnapshot?.name}</small>
                      </td>
                      <td>
                        {leadName(row)}
                        <small>{row.customerPhone}</small>
                      </td>
                      <td className="vb-num">
                        {guestCount(row) || '—'}
                      </td>
                      <td className="vb-num">
                        {row.status === 'WEATHER_RESCHEDULING' ? 'On hold' :
                          row.finalVendorPayable!=null ? money(row.finalVendorPayable,row.currency) :
                          row.cancellation?.refund?.autoReason === 'WEATHER_REFUND_CHOSEN' ? money(0,row.currency) :
                          amountHidden ? '—' : row.qaNoCharge ? 'No charge (QA)' : payout(row)}
                        {row.archiveSettlement && <small>{readable(row.archiveSettlement.status)}</small>}
                      </td>
                      <td>
                        <BookingStatus row={row} />
                        {due && <small title={new Date(row.confirmationDueAt!).toLocaleString()}>{due}</small>}
                        {row.status === 'WEATHER_RESCHEDULING' && <small>Agent choosing a resolution</small>}
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && !error && <tr className="vb-empty"><td colSpan={7}>No bookings here.</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="vb-hint">Click a row for guest contact, pickup, tickets, payout and actions.</p>
          {pagination.totalPages > 1 && <div className="vb-footer">
            <small>
              Page {page} of {Math.max(1, pagination.totalPages)} · {pagination.total} results
            </small>
            <div>
              <button className="btn small" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <button
                className="btn small"
                disabled={loading || page >= pagination.totalPages}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          </div>}
        </>
      )}
      {(actionDialog || completion) && (
        <dialog
          ref={decisionDialog}
          className="vb-decision"
          aria-labelledby={actionDialog ? 'booking-action-title' : 'booking-completion-title'}
          onKeyDown={event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            dismissDecision();
          }}
          onCancel={event => { event.preventDefault(); dismissDecision(); }}
          onClick={event => { if (event.target === event.currentTarget) dismissDecision(); }}
        >
          {actionDialog && (
            <div className="voucher-modal booking-detail">
              <div className="modal-head">
                <h3 id="booking-action-title">{actionDialog.action === 'reject' ? 'Decline booking' : actionDialog.reasonCategory === 'NO_SHOW' ? 'Mark no-show' : 'Cancel service'}</h3>
                <button type="button" className="btn small" disabled={actionBusy} aria-label="Close" onClick={() => setActionDialog(null)}>
                  ×
                </button>
              </div>
              {error && <ErrorBox error={error} />}
              <p className="muted">
                {actionDialog.action === 'reject'
                  ? 'Add a reason so the booking record explains why you cannot accept this reservation.'
                  : actionDialog.reasonCategory === 'NO_SHOW' ? 'Review the no-show refund and record the reason.' : 'Review the cancellation preview, then provide the supplier reason.'}
              </p>
              {actionDialog.action === 'cancel' && actionDialog.reasonCategory !== 'NO_SHOW' && (
                <p className="vb-cancellation-warning">
                  Frequent cancellations can affect your ranking. For weather or safety issues, select the matching reason to review the applicable refund or rescheduling terms.
                </p>
              )}
              {actionDialog.refundMessage && <p className="booking-pay" role="status">{actionDialog.refundMessage}</p>}
              {actionDialog.action === 'reject' && (
                <label className="field">
                  <span>Reason for declining</span>
                  <select autoFocus value={actionDialog.declineChoice || ''} onChange={event => {
                    const declineChoice = event.target.value;
                    setActionDialog({ ...actionDialog, declineChoice, reason: declineChoice === 'Other' ? '' : declineChoice });
                  }}>
                    <option value="" disabled>Select a reason</option>
                    <option>Fully booked</option>
                    <option>Weather / safety</option>
                    <option>Pickup location not served</option>
                    <option>Other</option>
                  </select>
                </label>
              )}
              {actionDialog.action === 'cancel' &&
                actionDialog.preview &&
                (['WEATHER', 'SAFETY'].includes(actionDialog.reasonCategory) && actionDialog.preview.weatherPolicy ? (
                  <p role="status">
                    {actionDialog.preview.weatherPolicy === 'RESCHEDULE_ONLY'
                      ? actionDialog.preview.websitePayment
                        ? 'The guest can reschedule from the website booking confirmation at the original price.'
                        : 'The agent can move this booking at the original price. The original voucher is void when you send the offer.'
                      : actionDialog.preview.weatherPolicy === 'RESCHEDULE_OR_REFUND'
                        ? actionDialog.preview.websitePayment
                          ? 'The guest can choose a new departure or a full Razorpay refund from the website booking confirmation.'
                          : actionDialog.preview.autoWeather && actionDialog.reasonCategory === 'WEATHER'
                          ? 'The original voucher will be void. Payouts are paused until the guest chooses a new date or a full automatic refund.'
                          : 'The agent can choose a replacement date at the original price or request a full refund.'
                        : actionDialog.preview.autoDirectWeather && actionDialog.reasonCategory==='WEATHER'
                          ? 'The full refund will be processed automatically against the captured test payment.'
                          : 'The full refund will be sent to Finance for review.'}
                  </p>
                ) : actionDialog.reasonCategory === 'NO_SHOW' ? (
                  <p role="status">No-show refund: {actionDialog.preview.noShowRefundPct}%.</p>
                ) : actionDialog.preview.financialState === 'CANCELLED_PENDING_FINANCIAL' ? (
                  <p role="status">
                    Finance will review the customer refund and vendor settlement after cancellation. No refund amount has been
                    decided yet.
                  </p>
                ) : (
                  <p>
                    <b>Estimated refund:</b>{' '}
                    {money(actionDialog.preview.refundEntitlement || 0, actionDialog.preview.currency)}
                  </p>
                ))}
              {actionDialog.action === 'cancel' && actionDialog.reasonCategory !== 'NO_SHOW' && (
                <label className="field">
                  <span>Reason category</span>
                  <select
                    value={actionDialog.reasonCategory}
                    onChange={(event) => setActionDialog({ ...actionDialog, reasonCategory: event.target.value })}
                  >
                    <option value="WEATHER">Weather</option>
                    <option value="SAFETY">Safety</option>
                    <option value="VENDOR_OPERATIONAL">Vendor operational</option>
                    <option value="OTHER">Other</option>
                  </select>
                </label>
              )}
              {(actionDialog.action === 'cancel' || actionDialog.declineChoice === 'Other') && <label className="field">
                <span>{actionDialog.action === 'reject' ? 'Other reason' : 'Supplier cancellation reason'}</span>
                <textarea
                  autoFocus
                  required
                  rows={4}
                  value={actionDialog.reason}
                  onChange={(event) => setActionDialog({ ...actionDialog, reason: event.target.value })}
                />
              </label>}
              <div className="actions">
                <button type="button" className="btn" disabled={actionBusy} onClick={() => setActionDialog(null)}>
                  Keep booking
                </button>
                <button
                  type="button"
                  className="btn accent"
                  disabled={actionBusy || !actionDialog.reason.trim()}
                  onClick={() => void submitBookingAction()}
                >
                  {actionBusy ? 'Saving…' : actionDialog.action === 'reject' ? 'Decline booking' : actionDialog.reasonCategory === 'NO_SHOW' ? 'Confirm no-show' : 'Confirm cancellation'}
                </button>
              </div>
            </div>
          )}
          {completion && (
            <div className="voucher-modal booking-detail">
              <div className="modal-head">
                <h3 id="booking-completion-title">Complete service</h3>
                <button className="btn small" disabled={completionBusy} onClick={() => setCompletion(null)}>
                  Close
                </button>
              </div>
              <p>
                <b>{completion.publicCode || completion.bookingCode}</b> · {completion.snapshot?.productSnapshot?.productName}
              </p>
              <p>
                Confirm that the redeemed booking's service has finished. This records completion; it does not release a
                payout.
              </p>
              {completion.snapshot?.sessionSnapshot?.endsAt && (
                <p>
                  <b>Scheduled end:</b> {new Date(completion.snapshot.sessionSnapshot.endsAt).toLocaleString()}
                </p>
              )}
              {completionError && (
                <div className="alert error" role="alert">
                  {completionError}
                </div>
              )}
              <label className="field">
                <span>
                  {completion.snapshot?.sessionSnapshot?.endsAt
                    ? 'Completion note (optional)'
                    : 'Completion reason (required)'}
                </span>
                <textarea rows={3} value={completionReason} onChange={(e) => setCompletionReason(e.target.value)} />
              </label>
              <div className="actions">
                <button className="btn" disabled={completionBusy} onClick={() => setCompletion(null)}>
                  Keep redeemed
                </button>
                <button
                  className="btn accent"
                  disabled={completionBusy || (!completion.snapshot?.sessionSnapshot?.endsAt && !completionReason.trim())}
                  onClick={() => void completeBooking()}
                >
                  {completionBusy ? 'Completing…' : 'Confirm completion'}
                </button>
              </div>
            </div>
          )}
        </dialog>
      )}
      {selected && (
        <dialog
          ref={drawer}
          className="vb-drawer"
          aria-labelledby="booking-detail-title"
          onCancel={(e) => {
            e.preventDefault();
            closeDetails();
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && e.clientX < e.currentTarget.getBoundingClientRect().left)
              closeDetails();
          }}
        >
          <header>
            <div>
              <h2 id="booking-detail-title">{selected.productName || selected.snapshot?.productSnapshot?.productName || selected.bookingCode}</h2>
              <small>
                {selected.snapshot?.variantSnapshot?.name} · {bookingVisitLabel(selected)}{' '}
                {selected.snapshot?.sessionSnapshot?.localStartTime}
              </small>
            </div>
            <button className="btn small" disabled={actionBusy} onClick={closeDetails} aria-label="Close">
              ×
            </button>
          </header>
          <div className="vb-detail">
            <BookingStatus row={selected} /> {remaining(selected, now) && <span>{remaining(selected, now)}</span>}
            {error && <ErrorBox error={error} />}
            <dl>
              <div>
                <dt>Booking ID</dt>
                <dd>{selected.publicCode || selected.bookingCode}{selected.mockPayment && <small> · Test payment · {readable(selected.paymentMethod || 'Demo')} · {readable(selected.paymentStatus || 'Paid')}</small>}{selected.cancellation?.refund?.autoReason && <small> · Automatic refund · {selected.cancellation.refund.status}</small>}</dd>
              </div>
              {selected.publicCode && selected.publicCode !== selected.bookingCode && (
                <div>
                  <dt>Reference</dt>
                  <dd>{selected.bookingCode}</dd>
                </div>
              )}
              <div>
                <dt>Lead guest</dt>
                <dd>{leadName(selected)}</dd>
              </div>
              {selected.customerName && selected.customerName !== leadName(selected) &&
                <div><dt>Purchaser</dt><dd>{selected.customerName}</dd></div>}
              {selected.customerPhone && (
                <div>
                  <dt>Lead phone</dt>
                  <dd>
                    {selected.customerPhone} <a href={'tel:' + selected.customerPhone.replace(/[^+0-9]/g, '')}>Call</a>
                  </dd>
                </div>
              )}
              <div>
                <dt>Guests</dt>
                <dd>{guestCount(selected) || '—'}</dd>
              </div>
              <div>
                <dt>{selected.agent?.name ? 'Booked by' : 'Booking source'}</dt>
                <dd>{bookingSource(selected)}</dd>
              </div>
              {selected.createdAt && (
                <div>
                  <dt>{selected.recordType === 'LEGACY' ? 'Added to Voya' : 'Booked on'}</dt>
                  <dd>{new Date(selected.createdAt).toLocaleString()}</dd>
                </div>
              )}
              <div>
                <dt>Confirmation</dt>
                <dd>{readable(selected.bookingMode || 'Legacy')}</dd>
              </div>
              {selected.confirmationDueAt && (
                <div>
                  <dt>Deadline</dt>
                  <dd>{new Date(selected.confirmationDueAt).toLocaleString()}</dd>
                </div>
              )}
            </dl>
            <BookingAddOnLines items={selected.snapshot?.addOns} currency={selected.currency} />
            {pickup && (
              <section aria-labelledby="booking-pickup-title">
                <h4 id="booking-pickup-title">Pickup details</h4>
                <dl className="booking-pickup-details">
                  <div>
                    <dt>Pickup address</dt>
                    <dd>{pickup.address ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>PIN code</dt>
                    <dd>{pickup.postalCode ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>Landmark</dt>
                    <dd>{pickup.landmark ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>Pickup phone</dt>
                    <dd>{pickup.phone ?? '—'}</dd>
                  </div>
                </dl>
              </section>
            )}
            {selected.travellers.length > 0 && (
              <section>
                <h3>Travellers</h3>
                {selected.travellers.map((t, i) => (
                  <div key={i}>
                    {t.fullName || 'Traveller ' + (i + 1)} · {t.quantity || 1} × {readable(t.travellerType || 'Guest')}
                  </div>
                ))}
              </section>
            )}
            {selected.status === 'WEATHER_RESCHEDULING' && <p role="status">Awaiting guest decision · Original voucher void · Payout on hold</p>}
            <dl className="vb-payout">
              {selected.economics?.finalAmount != null && (
                <div>
                  <dt>Guest price</dt>
                  <dd>{money(selected.economics.finalAmount, selected.currency)}</dd>
                </div>
              )}
              {selected.economics?.supplierGrossBasis != null && (
                <div>
                  <dt>Supplier gross</dt>
                  <dd>{money(selected.economics.supplierGrossBasis, selected.currency)}</dd>
                </div>
              )}
              {selected.economics?.supplierCommission != null && (
                <div>
                  <dt>Commission</dt>
                  <dd>{money(selected.economics.supplierCommission, selected.currency)}</dd>
                </div>
              )}
              <div>
                <dt>
                  {['CANCELLED', 'CONFIRMATION_EXPIRED', 'VENDOR_REJECTED', 'MANUAL_REJECTED'].includes(selected.cancellation?.noShow ? 'CANCELLED' : selected.status)
                    ? 'Original vendor amount:'
                    : selected.status === 'WEATHER_RESCHEDULING' ? 'Original vendor amount'
                    : selected.archiveSettlement ? 'Statement amount'
                    : selected.status === 'PENDING_VENDOR_CONFIRMATION'
                      ? 'Estimated payout'
                      : 'You receive'}
                </dt>
                <dd>{selected.qaNoCharge ? 'No charge (QA)' : payout(selected)}</dd>
              </div>
              {(selected.finalVendorPayable!=null || selected.cancellation?.refund?.autoReason === 'WEATHER_REFUND_CHOSEN') &&
                <div><dt>Final vendor payout</dt><dd>{money(selected.finalVendorPayable ?? 0,selected.currency)}</dd></div>}
            </dl>
            {selected.archiveSettlement && (
              <dl>
                <div><dt>Statement</dt><dd>{selected.archiveSettlement.code}</dd></div>
                <div><dt>Settlement status</dt><dd>{readable(selected.archiveSettlement.status)}</dd></div>
              </dl>
            )}
            {selected.cancellation && (
              <section>
                <h4>Cancellation</h4>
                {selected.cancellation.noShow && <strong>Guest no-show</strong>}
                <p>{selected.cancellation.reason}</p>
                {selected.cancellation.financialState === 'CANCELLED_PENDING_FINANCIAL' ? (
                  <p>Finance review is pending. Cancellation charge and refund entitlement have not been decided.</p>
                ) : (
                  <p>
                    Refund entitlement: {money(selected.cancellation.refundEntitlement, selected.currency)} · Cancellation
                    charge: {money(selected.cancellation.cancellationCharge, selected.currency)}
                  </p>
                )}
                <p role="status">
                  Financial status: {readable(selected.cancellation.financialState)}
                  {selected.cancellation.refund && <> · Refund: {readable(selected.cancellation.refund.status)}</>}
                </p>
                <p className="muted">{['QA_CUSTOMER_PARTIAL','CUSTOMER_PARTIAL'].includes(selected.cancellation.refund?.autoReason ?? '')
                  ? 'Your final payable is the proportional vendor share of the cancellation charge.'
                  : 'The original vendor amount is retained for reference. Cancellation settlement is handled separately in Finance.'}</p>
              </section>
            )}
            <h3>What happened</h3>
            <ol>
              {selected.timeline.map((event, i) => (
                <li key={i}>
                  <b>{readable(event.eventType)}</b>
                  <small>{new Date(event.createdAt).toLocaleString()}</small>
                  {event.reason && <div>{event.reason}</div>}
                </li>
              ))}
              {selected.outcomeNote && <li>
                <b>{statuses[selected.status as keyof typeof statuses] || readable(selected.status)}</b>
                <div>{selected.outcomeNote}</div>
              </li>}
            </ol>
            {!selected.timeline.length && !selected.outcomeNote && <small>No events recorded.</small>}
          </div>
          <footer>
            {selected.recordType === 'CANONICAL' && <>
              {selected.status === 'CONFIRMED' && serviceToday(selected) && <>
                <RedeemVoucher primary booking={selected} onRedeemed={() => {
                  setNotice((selected.publicCode || selected.bookingCode) + ' checked in.');
                  setSelected(null);
                  refresh();
                }} />
                <button className="btn small" disabled={actionBusy} onClick={() => void cancelService(selected.id, true)}>
                  Mark no-show
                </button>
              </>}
              {selected.status === 'CONFIRMED' && serviceFuture(selected) && (
                <button
                  className="btn small"
                  disabled={actionBusy || deadlinePassed}
                  onClick={() => void cancelService(selected.id)}
                >
                  Cancel service
                </button>
              )}
              {selected.status === 'PENDING_VENDOR_CONFIRMATION' && (
                <>
                  <button
                    className="btn primary"
                    disabled={actionBusy || deadlinePassed}
                    onClick={() => void confirmBooking(selected)}
                  >
                    Accept booking
                  </button>
                  <button
                    className="btn vb-decline"
                    disabled={actionBusy || deadlinePassed}
                    onClick={() => {
                      setSelected(null);
                      setActionDialog({ bookingId: selected.id, action: 'reject', reason: '', reasonCategory: 'OTHER',
                        refundMessage: selected.mockPayment && selected.paymentStatus === 'CAPTURED'
                          ? 'This booking is paid. If no alternative vendor is assigned, ' +
                            (selected.autoReject ? money(selected.paidAmount ?? 0, selected.currency) + ' will be refunded automatically.' :
                            'Finance will review the full refund.') + ' Your payout will be zero.'
                          : selected.qaNoCharge ? 'This is a no-charge test booking. No refund or payout is due.'
                          : 'If the guest has paid, any refund depends on reassignment and the booking terms.' });
                    }}
                  >
                    Decline
                  </button>
                </>
              )}
              {['CONFIRMED', 'REDEEMED', 'COMPLETED'].includes(selected.status) && (
                <button className="btn" onClick={() => void viewVoucher(selected)}>
                  Voucher
                </button>
              )}
              {(selected.bookingStatus || selected.status) === 'REDEEMED' && (
                <button
                  className="btn primary"
                  onClick={() => {
                    setSelected(null);
                    void openCompletion(selected);
                  }}
                >
                  {selected.status === 'COMPLETED' ? 'Confirm completion' : 'Complete service'}
                </button>
              )}
            </>}
            <a className="btn" href={helpLink(selected.publicCode || selected.bookingCode)}>Report a problem</a>
          </footer>
        </dialog>
      )}
      {voucherPreview && <FilePreviewDialog file={voucherPreview} onClose={() => setVoucherPreview(null)} />}
    </div>
  );
}
