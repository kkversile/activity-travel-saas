import { helpLink } from '../vendorHelp';
import { savedPickupDetails } from '../../../activity-saas-backend/src/common/booking-pickup';
import BookingAddOnLines from '../components/BookingAddOnLines';
import { bookingVisitLabel } from '../components/Ui';
import { useEffect, useReducer, useRef, useState } from 'react';
import { api, type VendorBooking } from '../api';
import './booking-payment.css';
import { Badge, ErrorBox, Loading, money } from '../components/Ui';
import { SharedDatePicker } from '../components/SharedDatePicker';
import FilePreviewDialog from '../components/FilePreviewDialog';

import {
  bookingParams,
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

function BookingStatus({ row }: { row: VendorBooking }) {
  return (
    <span className={'vb-status ' + row.status}>
      {statuses[row.status as keyof typeof statuses] || readable(row.status)}
    </span>
  );
}
type BookingActionDialog = {
  refundMessage?: string;
  bookingId: string;
  action: 'reject' | 'cancel';
  reason: string;
  reasonCategory: string;
  preview?: any;
};
export default function Bookings({ onOpenGuestList, onActions }: { onOpenGuestList?: () => void; onActions?: (count: number) => void }) {
  const initialSearch = new URLSearchParams(window.location.search).get('q') || '';
  const [voucherPreview, setVoucherPreview] = useState<{ id: string; originalName: string; mimeType: string } | null>(null);
  const [completion, setCompletion] = useState<VendorBooking | null>(null);
  const [completionReason, setCompletionReason] = useState('');
  const [completionError, setCompletionError] = useState('');
  const [completionBusy, setCompletionBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [voucherError, setVoucherError] = useState('');
  const voucherDialog = useRef<HTMLDialogElement>(null);
  const voucherTrigger = useRef<HTMLButtonElement>(null);
  const [rows, setRows] = useState<VendorBooking[]>([]);
  const [filter, setFilter] = useState<Queue>(initialSearch ? 'ALL' : 'UPCOMING');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 0 });
  const [selected, setSelected] = useState<VendorBooking | null>(null);
  const [actionDialog, setActionDialog] = useState<BookingActionDialog | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState({ ...initialFilters, search: initialSearch });
  const [search, setSearch] = useState(initialSearch);
  const [counts, setCounts] = useState<Partial<Record<Queue, number>>>({});
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [extra, setExtra] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [revision, refresh] = useReducer((n) => n + 1, 0);
  const requestId = useRef(0);
  const detailsId = useRef(0);
  const drawer = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [voucherCode, setVoucherCode] = useState('');
  const [voucherResult, setVoucherResult] = useState<{
    bookingId: string;
    bookingCode: string;
    status: string;
    serviceDate: string;
    guestName: string | null;
    productName: string;
    redeemed: boolean;
  } | null>(null);
  const [voucherBusy, setVoucherBusy] = useState(false);
  const voucherRequest = useRef(0);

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
        const params = bookingParams(query, filter, page);
        const result = await api.request<{
          items: VendorBooking[];
          pagination: typeof pagination;
          counts?: typeof counts;
          outletActions?: number;
          products?: typeof products;
        }>(`/vendor/bookings/page?${params}`);
        if (seq !== requestId.current) return;
        if (page > Math.max(1, result.pagination.totalPages)) {
          setPage(Math.max(1, result.pagination.totalPages));
          return;
        }
        setRows(result.items);
        setPagination(result.pagination);
        setCounts(result.counts || {});
        if (result.outletActions != null) onActions?.(result.outletActions);
        setProducts(result.products || []);
        setNow(Date.now());
        setSelected((prev) =>
          prev?.status === 'PENDING_VENDOR_CONFIRMATION' &&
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
  }, [query, filter, page, revision, onActions]);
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

  async function openDetails(row: VendorBooking, button: HTMLButtonElement) {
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
    if (!loading && window.location.hash === '#redeem-voucher') {
      voucherDialog.current?.showModal();
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState({}, '', url);
    }
  }, [loading]);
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
  async function cancelService(id: string) {
    try {
      const preview = await api.request<any>(`/vendor/bookings/${id}/cancellation/preview`, { method: 'POST' });
      if (!preview.eligible) {
        setError((preview.reasonCodes || ['Booking cannot be cancelled']).join(', '));
        return;
      }
      setSelected(null);
      setActionDialog({ bookingId: id, action: 'cancel', reason: '', reasonCategory: 'OTHER', preview: {...preview, autoWeather:selected?.autoWeather,autoDirectWeather:selected?.autoDirectWeather} });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
  async function checkVoucher() {
    const code = voucherCode.trim();
    if (!code || voucherBusy) return;
    const seq = ++voucherRequest.current;
    setVoucherBusy(true);
    setVoucherError('');
    setVoucherResult(null);
    try {
      const result = await api.request<NonNullable<typeof voucherResult>>(
        '/vendor/fulfilment/voucher-lookup/' + encodeURIComponent(code),
      );
      if (seq === voucherRequest.current) setVoucherResult(result);
    } catch (e) {
      if (seq === voucherRequest.current) setVoucherError(e instanceof Error ? e.message : String(e));
    } finally {
      setVoucherBusy(false);
    }
  }
  async function redeemVoucher() {
    if (!voucherResult || voucherBusy || voucherResult.redeemed || voucherResult.status !== 'CONFIRMED') return;
    setVoucherBusy(true);
    setVoucherError('');
    try {
      await api.request(`/vendor/manifest/bookings/${voucherResult.bookingId}/check-in`, { method: 'POST' });
      setVoucherResult((current) =>
        current?.bookingId === voucherResult.bookingId ? { ...current, redeemed: true, status: 'REDEEMED' } : current,
      );
      refresh();
    } catch (e) {
      setVoucherError(e instanceof Error ? e.message : String(e));
    } finally {
      setVoucherBusy(false);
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
      setVoucherResult((current) =>
        current?.bookingId === completion.id ? { ...current, status: 'COMPLETED', redeemed: true } : current,
      );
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
        <p>Every booking for your products. Accept on-request bookings before the timer runs out.</p>
      </div>
      <div className="partner-page-actions">
        {onOpenGuestList && (
          <button type="button" className="btn" onClick={onOpenGuestList}>
            Day’s guest list
          </button>
        )}
        <button
          type="button"
          className="btn"
          title="Download the current booking results as CSV"
          onClick={() => void downloadExport()}
        >
          Export
        </button>
        <button
          type="button"
          className="btn primary"
          ref={voucherTrigger}
          onClick={() => voucherDialog.current?.showModal()}
        >
          Redeem voucher
        </button>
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
      <dialog
        ref={voucherDialog}
        className="partner-voucher-dialog"
        aria-labelledby="voucher-dialog-title"
        onClose={() => {
          ++voucherRequest.current;
          setVoucherCode('');
          setVoucherResult(null);
          setVoucherError('');
          voucherTrigger.current?.focus();
        }}
      >
        <header className="partner-voucher-dialog-header">
          <h2 id="voucher-dialog-title">Redeem voucher</h2>
          <button
            type="button"
            className="btn small"
            aria-label="Close voucher lookup"
            onClick={() => voucherDialog.current?.close()}
          >
            ×
          </button>
        </header>
        {voucherError && (
          <div className="alert error" role="alert">
            {voucherError}
          </div>
        )}
        <p className="muted">
          Enter the code printed on the guest’s voucher. Check the booking details before confirming check-in.
        </p>
        <div className="booking-voucher-lookup">
          <label htmlFor="vb-voucher">Voucher code</label>
          <input
            id="vb-voucher"
            disabled={voucherBusy}
            aria-label="Voucher code"
            value={voucherCode}
            onChange={(event) => {
              setVoucherResult(null);
              setVoucherError('');
              setVoucherCode(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void checkVoucher();
            }}
            placeholder="Enter voucher code"
          />
          <button
            type="button"
            className="btn accent"
            disabled={voucherBusy || !voucherCode.trim()}
            onClick={() => void checkVoucher()}
          >
            {voucherBusy ? 'Checking…' : 'Check code'}
          </button>
        </div>
        {voucherResult && (
          <div className="booking-voucher-result" role="status">
            <div>
              <b>{voucherResult.productName}</b>
              <span>
                {voucherResult.bookingCode} · {bookingVisitLabel(voucherResult)} · {voucherResult.guestName || 'Guest'}
              </span>
            </div>
            {voucherResult.status === 'COMPLETED' ? (
              <Badge value="COMPLETED" />
            ) : voucherResult.redeemed ? (
              <Badge value="REDEEMED" />
            ) : voucherResult.status === 'CONFIRMED' ? (
              <button type="button" className="btn accent small" disabled={voucherBusy} onClick={() => void redeemVoucher()}>
                Confirm check-in
              </button>
            ) : (
              <Badge value={voucherResult.status} />
            )}
          </div>
        )}
      </dialog>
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
          placeholder="Search booking ID, guest, product or agent"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply({});
          }}
        />
        <select aria-label="Product" value={query.productId} onChange={(e) => apply({ productId: e.target.value })}>
          <option value="">All products</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <SharedDatePicker
          value={query.from}
          max={query.to || undefined}
          clearable
          onChange={(from) => apply({ from: from || '' })}
          placeholder="From"
          ariaLabel="Service date from"
        />
        <SharedDatePicker
          value={query.to}
          min={query.from || undefined}
          clearable
          onChange={(to) => apply({ to: to || '' })}
          placeholder="To"
          ariaLabel="Service date to"
        />
        <button className="btn" aria-expanded={extra} onClick={() => setExtra(!extra)}>
          More filters{query.status ? ' · 1' : ''}
        </button>
      </div>
      {(extra || Object.values(query).some(Boolean)) && (
        <div className="vb-more">
          {extra && (
            <select
              aria-label="Booking status"
              value={query.status}
              onChange={(e) => apply({ status: e.target.value }, 'ALL')}
            >
              <option value="">All statuses</option>
              {Object.entries(statuses).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
              <option value="REJECTED">Rejected / Expired</option>
              <option value="LEGACY">Legacy</option>
            </select>
          )}
          {!extra && query.status && (
            <span>
              {statuses[query.status as keyof typeof statuses] ||
                (query.status === 'LEGACY' ? 'Legacy' : 'Rejected / Expired')}
            </span>
          )}
          {Object.values(query).some(Boolean) && (
            <button
              className="btn small"
              onClick={() => {
                setSearch('');
                apply(initialFilters);
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}
      {loading && !rows.length ? (
        <Loading />
      ) : (
        <>
          <div className="vb-list" aria-busy={loading}>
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
                    row.status,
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
                        {bookingVisitLabel(row)}
                        <small>{row.snapshot?.sessionSnapshot?.localStartTime}</small>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="vb-code"
                          aria-label={'View ' + code}
                          onClick={(e) => void openDetails(row, e.currentTarget)}
                        >
                          {code} {row.mockPayment && <small className="booking-test">Test · {row.paymentStatus?.replaceAll('_',' ')||'Paid'}</small>}
                        </button>
                        <small>{row.agent?.name || 'Direct booking'}</small>
                      </td>
                      <td>
                        {row.snapshot?.productSnapshot?.productName || 'Legacy'}
                        <small>{row.snapshot?.variantSnapshot?.name}</small>
                      </td>
                      <td>
                        {leadName(row)}
                        <small>{row.customerPhone}</small>
                      </td>
                      <td className="vb-num">
                        <span className="vb-mobile">Guests </span>
                        {guestCount(row) || '—'}
                      </td>
                      <td className="vb-num">
                        <span className="vb-mobile">You receive </span>
                        {row.status === 'WEATHER_RESCHEDULING' ? 'On hold' :
                          row.finalVendorPayable!=null ? money(row.finalVendorPayable,row.currency) :
                          row.cancellation?.refund?.autoReason === 'WEATHER_REFUND_CHOSEN' ? money(0,row.currency) :
                          amountHidden ? '—' : payout(row)}
                      </td>
                      <td>
                        <BookingStatus row={row} />
                        {due && <small title={new Date(row.confirmationDueAt!).toLocaleString()}>{due}</small>}
                        {row.status === 'WEATHER_RESCHEDULING' && <small>Agent choosing a resolution</small>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!rows.length && !error && <div className="empty">No bookings in this queue.</div>}
          <div className="vb-footer">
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
          </div>
        </>
      )}
      {actionDialog && (
        <div className="modal-backdrop" onClick={() => !actionBusy && setActionDialog(null)}>
          <div
            className="voucher-modal booking-detail"
            role="dialog"
            aria-modal="true"
            aria-labelledby="booking-action-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h3 id="booking-action-title">{actionDialog.action === 'reject' ? 'Reject booking' : 'Cancel service'}</h3>
              <button type="button" className="btn small" disabled={actionBusy} onClick={() => setActionDialog(null)}>
                Close
              </button>
            </div>
            {error && <ErrorBox error={error} />}
            <p className="muted">
              {actionDialog.action === 'reject'
                ? 'Add a reason so the booking record explains why you cannot accept this reservation.'
                : 'Review the cancellation preview, then provide the supplier reason.'}
            </p>
            {actionDialog.refundMessage && <p className="booking-pay" role="status">{actionDialog.refundMessage}</p>}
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
            {actionDialog.action === 'cancel' && (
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
                  {actionDialog.preview?.noShowRefundPct != null && <option value="NO_SHOW">Guest no-show</option>}
                </select>
              </label>
            )}
            <label className="field">
              <span>{actionDialog.action === 'reject' ? 'Rejection reason' : 'Supplier cancellation reason'}</span>
              <textarea
                autoFocus
                required
                rows={4}
                value={actionDialog.reason}
                onChange={(event) => setActionDialog({ ...actionDialog, reason: event.target.value })}
              />
            </label>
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
                {actionBusy ? 'Saving…' : actionDialog.action === 'reject' ? 'Reject booking' : 'Confirm cancellation'}
              </button>
            </div>
          </div>
        </div>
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
              <h2 id="booking-detail-title">{selected.snapshot?.productSnapshot?.productName || selected.bookingCode}</h2>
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
                <dd>{selected.publicCode || selected.bookingCode}{selected.mockPayment && <small> · Test payment · {selected.paymentMethod} · {selected.paymentStatus}</small>}{selected.cancellation?.refund?.autoReason && <small> · Automatic refund · {selected.cancellation.refund.status}</small>}</dd>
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
              {selected.customerPhone && (
                <div>
                  <dt>Phone</dt>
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
                <dt>Booked by</dt>
                <dd>{selected.agent?.name || 'Direct booking'}</dd>
              </div>
              {selected.createdAt && (
                <div>
                  <dt>Booked on</dt>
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
                  {['CANCELLED', 'CONFIRMATION_EXPIRED', 'VENDOR_REJECTED', 'MANUAL_REJECTED'].includes(selected.status)
                    ? 'Original vendor amount:'
                    : selected.status === 'WEATHER_RESCHEDULING' ? 'Original vendor amount'
                    : selected.status === 'PENDING_VENDOR_CONFIRMATION'
                      ? 'Estimated payout'
                      : 'You receive'}
                </dt>
                <dd>{payout(selected)}</dd>
              </div>
              {(selected.finalVendorPayable!=null || selected.cancellation?.refund?.autoReason === 'WEATHER_REFUND_CHOSEN') &&
                <div><dt>Final vendor payout</dt><dd>{money(selected.finalVendorPayable ?? 0,selected.currency)}</dd></div>}
            </dl>
            {selected.cancellation && (
              <section>
                <h4>Cancellation</h4>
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
                  Financial status: {selected.cancellation.financialState.replaceAll('_', ' ')}
                  {selected.cancellation.refund && <> · Refund: {selected.cancellation.refund.status}</>}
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
            </ol>
            {!selected.timeline.length && <small>No events recorded.</small>}
          </div>
          <a className="btn small" href={helpLink(selected.publicCode || selected.bookingCode)}>Raise a request</a>
          {selected.recordType === 'CANONICAL' && (
            <footer>
              {['CONFIRMED', 'PENDING_VENDOR_CONFIRMATION'].includes(selected.status) && (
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
                    className="btn"
                    disabled={actionBusy || deadlinePassed}
                    onClick={() => {
                      setSelected(null);
                      setActionDialog({ bookingId: selected.id, action: 'reject', reason: '', reasonCategory: 'OTHER',
                        refundMessage: selected.mockPayment && selected.paymentStatus === 'CAPTURED'
                          ? 'This booking is paid. If no alternative vendor is assigned, ' +
                            (selected.autoReject ? money(selected.paidAmount ?? 0, selected.currency) + ' will be refunded automatically.' :
                            'Finance will review the full refund.') + ' Your payout will be zero.' : undefined });
                    }}
                  >
                    Reject
                  </button>
                  <button
                    className="btn primary"
                    disabled={actionBusy || deadlinePassed}
                    onClick={() => void confirmBooking(selected)}
                  >
                    Confirm
                  </button>
                </>
              )}
              {['CONFIRMED', 'REDEEMED', 'COMPLETED'].includes(selected.status) && (
                <button className="btn" onClick={() => void viewVoucher(selected)}>
                  Voucher
                </button>
              )}
              {selected.status === 'REDEEMED' && (
                <button
                  className="btn primary"
                  onClick={() => {
                    setSelected(null);
                    void openCompletion(selected);
                  }}
                >
                  Complete service
                </button>
              )}
            </footer>
          )}
        </dialog>
      )}
      {completion && (
        <div className="modal-backdrop">
          <div
            className="voucher-modal booking-detail"
            role="dialog"
            aria-modal="true"
            aria-labelledby="booking-completion-title"
          >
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
        </div>
      )}
      {voucherPreview && <FilePreviewDialog file={voucherPreview} onClose={() => setVoucherPreview(null)} />}
    </div>
  );
}
