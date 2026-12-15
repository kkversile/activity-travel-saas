import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import AdminRefundCompletion, { canRecordRefundFunder, refundFunderLabel, refundPaymentLabel, refundVendorRecoveryLabel, type RefundCompletionRow, type RefundEvidence } from './AdminRefundCompletion';
import AdminRefundReview, { refundReviewLabel } from './AdminRefundReview';
import { ErrorBox, Loading, Panel, money } from '../components/Ui';
import { staffAlertsChanged } from '../layouts/adminAlerts';
import { bookingRecordHref, supportCaseHref, type RefundTab } from './admin-refund-navigation';

type CancellationRow = { cancellationId: string; bookingCode: string; publicCode?: string | null; vendor?: { name: string } | null; agent?: { name: string } | null; initiator: string; reasonCategory: string; reason: string; bookingAmount: string; currency: string; cancellationCharge: string; refundEntitlement: string; financialState: string; cancelledAt: string };
type RefundRow = RefundCompletionRow & { publicCode?: string | null; status: 'PENDING' | 'CONFIRMED' | 'FAILED'; failureReason?: string | null; booking: { bookingCode: string; publicCode?: string | null; customerName: string }; cancellation: { id: string; financialState: string; reason: string } };

const tabs: Array<[RefundTab, string]> = [['review', 'Pending financial review'], ['pending', 'Pending refunds'], ['rejected', 'Rejected reviews'], ['failed', 'Failed refunds'], ['refunded', 'Refunded']];
const decimalPattern = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;
function minorUnits(value: string) { const [whole, fraction = ''] = value.split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')); }

export default function AdminRefunds({ canResolve = true, canManageRefunds = true, canOpenSupport = false, canOpenBookings = false }: {
  canResolve?: boolean; canManageRefunds?: boolean; canOpenSupport?: boolean; canOpenBookings?: boolean;
} = {}) {
  const [bookingId] = useState(() => new URLSearchParams(window.location.search).get('bookingId'));
  const [cancellationId] = useState(() => new URLSearchParams(window.location.search).get('cancellationId'));
  const openedCancellation = useRef(false);
  const [refundReviewId, setRefundReviewId] = useState<string>();
  const [refundId] = useState(() => new URLSearchParams(window.location.search).get('refundId'));
  const [requestedRefundReview] = useState(() => new URLSearchParams(window.location.search).get('openReview') === '1');
  const [supportTicketId] = useState(() => new URLSearchParams(window.location.search).get('supportTicketId'));
  const [automaticFailures] = useState(() => new URLSearchParams(window.location.search).get('section') === 'automatic-refunds');
  const openedRefundReview = useRef(false);
  const returnLink = canOpenSupport && bookingId && supportTicketId
    ? { href: supportCaseHref(bookingId, supportTicketId), label: 'Back to support case' }
    : canOpenBookings && bookingId ? { href: bookingRecordHref(bookingId), label: 'Back to booking' } : undefined;

  const [tab, setTab] = useState<RefundTab>(() => {
    if (automaticFailures) return 'failed';
    const requested = new URLSearchParams(window.location.search).get('tab');
    return tabs.find(([value]) => value === requested)?.[0] ?? 'review';
  }); const [reviews, setReviews] = useState<CancellationRow[]>([]); const [refunds, setRefunds] = useState<RefundRow[]>([]); const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [resolution, setResolution] = useState<CancellationRow | null>(null); const [activeRefund, setActiveRefund] = useState<RefundRow | null>(null); const [failedRefund, setFailedRefund] = useState<RefundRow | null>(null); const [charge, setCharge] = useState(''); const [entitlement, setEntitlement] = useState(''); const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    const refundQuery = new URLSearchParams();
    if (automaticFailures) refundQuery.set('scope', 'automatic-failures');
    const cancellationQuery = new URLSearchParams({ financialState: 'CANCELLED_PENDING_FINANCIAL' });
    if (bookingId) {
      refundQuery.set('bookingId', bookingId);
      cancellationQuery.set('bookingId', bookingId);
    }
    try {
      const [reviewRows, refundRows] = await Promise.all([
        automaticFailures ? Promise.resolve([] as CancellationRow[]) : api.request<CancellationRow[]>('/admin/cancellations?' + cancellationQuery),
        api.request<RefundRow[]>('/admin/refunds' + (refundQuery.size ? '?' + refundQuery : '')),
      ]);
      setReviews(cancellationId ? reviewRows.filter(row => row.cancellationId === cancellationId) : reviewRows);
      if (cancellationId && !openedCancellation.current) {
        const target = reviewRows.find(row => row.cancellationId === cancellationId);
        if (target) {
          openedCancellation.current = true;
          openResolution(target);
        }
      }
      const selectedRefunds = refundId ? refundRows.filter(row => row.id === refundId) : refundRows;
      setRefunds(selectedRefunds);
      const requested = requestedRefundReview && refundId && selectedRefunds.find(row => row.id === refundId);
      if (requested && !openedRefundReview.current && requested.status === 'PENDING' &&
        (requested.reviewState === 'AWAITING_REVIEW' || requested.reviewState === 'REJECTED')) {
        openedRefundReview.current = true;
        setRefundReviewId(requested.id);
      }
      if ((refundId || bookingId && !reviewRows.length) && selectedRefunds.length === 1) {
        const status = selectedRefunds[0].status;
        setTab(status === 'PENDING' ? (selectedRefunds[0].reviewState === 'REJECTED' ? 'rejected' : 'pending')
          : status === 'FAILED' ? 'failed' : 'refunded');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);

  function openResolution(row: CancellationRow) { if (!canResolve) return; setError(''); setNotice(''); setResolution(row); setCharge(row.cancellationCharge || '0'); setEntitlement(row.refundEntitlement || '0'); setReason(''); }
  async function resolve() { if (!canResolve || busy || !resolution || !decimalPattern.test(charge) || !decimalPattern.test(entitlement) || !reason.trim()) return; if (minorUnits(charge) + minorUnits(entitlement) !== minorUnits(resolution.bookingAmount)) { setError('Cancellation charge plus refund entitlement must equal the booking amount.'); return; } setBusy(true); try { await api.request(`/admin/cancellations/${resolution.cancellationId}/resolve-financial`, { method: 'POST', body: JSON.stringify({ cancellationCharge: charge, refundEntitlement: entitlement, reason }) }); setResolution(null); setNotice('Financial resolution recorded. Refunds and vendor settlement are reviewed separately.'); window.dispatchEvent(new Event('voya:approvals-changed')); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  function openRefundCompletion(row: RefundRow) {
    if (!canManageRefunds) return;
    setError(''); setNotice(''); setActiveRefund(row);
  }
  function openFailure(row: RefundRow) {
    if (!canManageRefunds) return;
    setError(''); setNotice(''); setReason(''); setFailedRefund(row);
  }
  async function saveRefund(row: RefundRow, action: 'confirm' | 'fail', evidence: RefundEvidence | { reason: string }) {
    if (!canManageRefunds || busy) return;
    setBusy(true); setError('');
    try {
      await api.request(`/admin/refunds/${row.id}/${action}`, { method: 'POST', body: JSON.stringify(evidence) });
      setActiveRefund(null); setFailedRefund(null);
      setNotice(action === 'fail' ? 'Refund marked failed. You can retry it from Failed refunds.' :
        row.status === 'CONFIRMED' ? 'Refund funder recorded.' : 'Refund completion recorded.');
      window.dispatchEvent(new Event('voya:approvals-changed'));
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  async function retry(row: RefundRow) {
    if (!canManageRefunds || busy) return;
    setNotice('');
    setBusy(true);
    try {
      await api.request(`/admin/refunds/${row.id}/retry`, { method: 'POST' });
      setNotice(row.autoReason ? 'Automatic refund retry queued.' : 'Refund returned to Pending refunds.');
      window.dispatchEvent(new Event('voya:approvals-changed'));
      if (row.autoReason) window.dispatchEvent(new Event(staffAlertsChanged));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const visibleRefunds = useMemo(() => refunds.filter(row => {
    if (row.status === 'PENDING') return tab === (row.reviewState === 'REJECTED' ? 'rejected' : 'pending');
    return tab === (row.status === 'FAILED' ? 'failed' : 'refunded');
  }), [refunds, tab]);
  if (loading) return <Loading />;
  const scopedCode = reviews[0]?.publicCode || reviews[0]?.bookingCode || refunds[0]?.booking.publicCode || refunds[0]?.booking.bookingCode;
  return <><h2>Cancellation &amp; refunds</h2>
    {automaticFailures && <div className="toolbar"><a className="btn" href={import.meta.env.BASE_URL + 'admin/refunds?tab=failed'}>Show all failed refunds</a></div>}
    {(bookingId || refundId) && <div className="toolbar"><span>{scopedCode ? `Booking ${scopedCode}` : refundId ? 'Selected refund' : 'Selected booking'}</span>
      {returnLink && <a className="btn small" href={returnLink.href}>{returnLink.label}</a>}
      <a className="btn" href={import.meta.env.BASE_URL + 'admin/refunds'}>Show all bookings</a></div>}
    {notice && <div className="alert success" role="status">{notice}</div>}
    {error && !resolution && !activeRefund && !failedRefund && <ErrorBox error={error} />}
    {!automaticFailures && <div className="toolbar"><div className="chips">{tabs.map(([value, label]) => <button key={value}
      onClick={() => setTab(value)} aria-pressed={tab === value} className={`chip ${tab === value ? 'active' : ''}`}>{label}</button>)}</div></div>}
    {tab === 'review' ? <Panel title="Pending financial review"><div className="table-wrap"><table><thead><tr><th>Booking</th><th>Vendor</th><th>Agent</th><th>Initiator</th><th>Reason</th><th>Booking amount</th><th>Action</th></tr></thead><tbody>{reviews.map((row) => <tr key={row.cancellationId}><td className="mono">{row.publicCode || row.bookingCode}</td><td>{row.vendor?.name || '—'}</td><td>{row.agent?.name || '—'}</td><td>{row.initiator}</td><td>{row.reasonCategory}<br /><small>{row.reason}</small></td><td>{money(row.bookingAmount)} {row.currency}</td><td>{canResolve ? <button className="btn accent small" onClick={() => openResolution(row)}>Resolve financial</button> : <span className="muted">Pending financial review</span>}</td></tr>)}</tbody></table></div>{!reviews.length && <div className="empty">No cancellations require financial review.</div>}</Panel>
      : <Panel title={automaticFailures ? 'Failed automatic refunds' : tabs.find(([value]) => value === tab)?.[1]}>
      <div className="table-wrap"><table><thead><tr>
        <th>Booking</th><th>Customer</th><th>Amount</th><th>Status</th><th>Refund paid by</th><th>Recorded vendor recovery</th><th>Failure/reference</th><th>Action</th>
      </tr></thead><tbody>{visibleRefunds.map(row => {
        const needsReview = row.reviewState === 'AWAITING_REVIEW' || row.reviewState === 'REJECTED';
        const paymentLabel = refundPaymentLabel(row);
        return <tr key={row.id}>
          <td className="mono"><div>{row.booking.publicCode || row.booking.bookingCode}</div>{row.publicCode && <small>{row.publicCode}</small>}
            {paymentLabel && <div><small>{paymentLabel}</small></div>}</td>
          <td>{row.booking.customerName}</td><td>{money(row.amount, row.currency)}</td>
          <td><div>{row.status}</div>{row.reviewState && <small>{refundReviewLabel(row.reviewState)}</small>}</td>
          <td>{refundFunderLabel(row)}</td><td>{refundVendorRecoveryLabel(row)}</td><td>{row.failureReason || row.externalReference || '—'}</td>
          <td>
            {needsReview && <button className="btn small" disabled={busy} onClick={() => setRefundReviewId(row.id)}>Review refund</button>}
            {canManageRefunds && row.status === 'PENDING' && !row.autoReason && !needsReview && <>
              <button className="btn accent small" disabled={busy} onClick={() => openRefundCompletion(row)}>Record refund completion</button>
              <button className="btn small" disabled={busy} onClick={() => openFailure(row)}>Mark failed</button>
            </>}
            {canManageRefunds && row.status === 'FAILED' && <button className="btn small" disabled={busy}
              onClick={() => void retry(row)}>{busy ? 'Retrying…' : 'Retry'}</button>}
            {row.status === 'CONFIRMED' && <span className="muted">Recorded</span>}
            {canManageRefunds && canRecordRefundFunder(row) && <button className="btn small" disabled={busy}
              onClick={() => openRefundCompletion(row)}>Record funder</button>}
          </td>
        </tr>;
      })}</tbody></table></div>{!visibleRefunds.length && <div className="empty">{automaticFailures ? 'No failed automatic refunds need attention.' : 'No refunds in this queue.'}</div>}
    </Panel>}{resolution && <div className="modal-backdrop"><div className="voucher-modal booking-detail" role="dialog" aria-modal="true" aria-label="Resolve financial outcome" onClick={(e) => e.stopPropagation()}><div className="modal-head"><h3>Resolve financial outcome</h3><div className="row-actions">{returnLink && !busy && <a className="btn small" href={returnLink.href}>{returnLink.label}</a>}<button className="btn small" disabled={busy} onClick={() => setResolution(null)}>Close</button></div></div>{error && <ErrorBox error={error} />}<p><b>{resolution.publicCode || resolution.bookingCode}</b> · Booking amount {money(resolution.bookingAmount, resolution.currency)} {resolution.currency}</p><label className="field"><span>Cancellation charge</span><input inputMode="decimal" value={charge} onChange={(e) => setCharge(e.target.value)} /></label><label className="field"><span>Refund entitlement</span><input inputMode="decimal" value={entitlement} onChange={(e) => setEntitlement(e.target.value)} /></label><p className="muted">Charge + refund must equal {money(resolution.bookingAmount, resolution.currency)} {resolution.currency}.</p><label className="field"><span>Resolution reason</span><textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label><button className="btn accent" disabled={busy || !decimalPattern.test(charge) || !decimalPattern.test(entitlement) || !reason.trim()} onClick={() => void resolve()}>{busy ? 'Saving…' : 'Save financial resolution'}</button></div></div>}
    {refundReviewId && <AdminRefundReview key={refundReviewId} refundId={refundReviewId} returnLink={returnLink}
      supportTicketId={canOpenSupport && bookingId ? supportTicketId ?? undefined : undefined}
      onClose={() => setRefundReviewId(undefined)} onDecision={decision => {
        setRefundReviewId(undefined);
        setTab(decision === 'APPROVED' ? 'pending' : 'rejected');
        setNotice(decision === 'APPROVED' ? 'Refund approved. You can record the payment when it is complete.' : 'Refund review rejected.');
        void load();
      }} />}
    {activeRefund && <AdminRefundCompletion key={activeRefund.id} refund={activeRefund} busy={busy} error={error}
      onClose={() => { setActiveRefund(null); setError(''); }}
      onSubmit={evidence => void saveRefund(activeRefund, 'confirm', evidence)} />}
    {failedRefund && <div className="modal-backdrop"><div className="voucher-modal booking-detail" role="dialog" aria-modal="true" aria-label="Mark refund failed">
      <div className="modal-head"><h3>Mark refund failed</h3>
        <button className="btn small" disabled={busy} onClick={() => setFailedRefund(null)}>Close</button></div>
      {error && <ErrorBox error={error} />}
      <p><b>{failedRefund.booking.publicCode || failedRefund.booking.bookingCode}</b> · {money(failedRefund.amount, failedRefund.currency)}</p>
      <label className="field"><span>Failure reason</span><textarea value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button className="btn accent" disabled={busy || !reason.trim()}
        onClick={() => void saveRefund(failedRefund, 'fail', { reason })}>{busy ? 'Saving…' : 'Record failure'}</button>
    </div></div>}
    </>;
}
