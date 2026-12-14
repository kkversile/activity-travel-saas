import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Field, Loading, money } from '../components/Ui';
import type { RefundReviewState } from './AdminRefundCompletion';

type Decision = 'APPROVED' | 'REJECTED';
type Review = {
  bookingCode: string; refundCode: string | null; version: number; reviewState: RefundReviewState | null;
  canDecide: boolean; amount: string; currency: string; bookingAmount: string; cancellationCharge: string;
  vendorRecovery: string | null; originalMargin: string | null; reason: string; reasonCategory: string; vendor: string;
  requestedBy: string | null; reviewedBy: string | null; reviewReason: string | null;
};

export const refundReviewLabel = (state: RefundReviewState | null | undefined) =>
  state === 'AWAITING_REVIEW' ? 'Awaiting Finance approval' : state === 'APPROVED' ? 'Approved' :
    state === 'REJECTED' ? 'Review rejected' : state === 'CHANNEL_MANAGED' ? 'Vendor website' : '';

export default function AdminRefundReview({ refundId, supportCaseHref, onClose, onDecision }: {
  refundId: string; supportCaseHref?: string; onClose: () => void; onDecision: (decision: Decision) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [review, setReview] = useState<Review>();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const endpoint = '/admin/refunds/' + encodeURIComponent(refundId) + '/review';

  useEffect(() => {
    let active = true;
    setReview(undefined); setError('');
    void api.request<Review>(endpoint).then(row => { if (active) setReview(row); })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Could not open this refund.'); });
    return () => { active = false; };
  }, [endpoint, reload]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);

  const reconsidering = review?.reviewState === 'REJECTED';
  async function decide(decision: Decision) {
    if (busy || !review?.canDecide || ((reconsidering || decision === 'REJECTED') && !reason.trim())) return;
    setBusy(true); setError('');
    try {
      await api.request<Review>(endpoint, { method: 'POST',
        body: JSON.stringify({ decision, expectedVersion: review.version, reason: reason.trim() || undefined }) });
      window.dispatchEvent(new Event('voya:approvals-changed'));
      onDecision(decision);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the refund decision.'); }
    finally { setBusy(false); }
  }

  return <dialog ref={dialogRef} className="admin-refund-drawer" aria-labelledby="refund-review-heading"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="modal-head"><h3 id="refund-review-heading">Review refund</h3>
      <div className="row-actions">
        {supportCaseHref && !busy && <a className="btn small" href={supportCaseHref}>Back to support case</a>}
        <button type="button" className="btn small" disabled={busy} onClick={onClose}>Close</button>
      </div>
    </div>
    {error && <><ErrorBox error={error} /><button type="button" className="btn small" disabled={busy}
      onClick={() => setReload(value => value + 1)}>Reload review</button></>}
    {!review && !error && <Loading text="Loading refund evidence…" />}
    {review && <div className="modal-body">
      <p><b>{review.bookingCode}</b>{review.refundCode && ' · ' + review.refundCode} · {review.vendor}</p>
      <p className="muted">{refundReviewLabel(review.reviewState)}{review.requestedBy && ' · Requested by ' + review.requestedBy}</p>
      <dl className="platform-settings-facts">
        <div><dt>Booking amount</dt><dd>{money(review.bookingAmount, review.currency)}</dd></div>
        <div><dt>Refund to guest</dt><dd>{money(review.amount, review.currency)}</dd></div>
        <div><dt>Cancellation charge</dt><dd>{money(review.cancellationCharge, review.currency)}</dd></div>
        <div><dt>Recorded vendor recovery</dt><dd>{review.vendorRecovery == null ? 'Unrecorded' : money(review.vendorRecovery, review.currency)}</dd></div>
        {review.originalMargin != null && <div><dt>Original Voya margin</dt><dd>{money(review.originalMargin, review.currency)}</dd></div>}
      </dl>
      <p><b>{review.reasonCategory.replaceAll('_', ' ').toLowerCase()}</b><br />{review.reason}</p>
      {review.reviewedBy && <p>Reviewed by {review.reviewedBy}{review.reviewReason && <><br />{review.reviewReason}</>}</p>}
      {review.canDecide ? <>
        <p className="muted">Record the payment after Finance approval.</p>
        <Field label={reconsidering ? 'Reason for reconsideration' : 'Review notes (required to reject)'}>
          <textarea value={reason} maxLength={1000} onChange={event => setReason(event.target.value)} />
        </Field>
        <div className="row-actions">
          <button type="button" className="btn primary" disabled={busy || Boolean(error) || (reconsidering && !reason.trim())}
            onClick={() => void decide('APPROVED')}>Approve refund</button>
          {!reconsidering && <button type="button" className="btn" disabled={busy || Boolean(error) || !reason.trim()}
            onClick={() => void decide('REJECTED')}>Reject refund</button>}
        </div>
      </> : review.reviewState === 'AWAITING_REVIEW' && <p>A different, authorized Finance reviewer must decide this refund.</p>}
    </div>}
  </dialog>;
}
