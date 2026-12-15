import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Field, Loading, money } from '../components/Ui';
import type { RefundReviewState } from './AdminRefundCompletion';
import { supportStatusLabels, type SupportStatus } from './PartnerSupport';
import { bookingRecordHref } from './admin-refund-navigation';

type Decision = 'APPROVED' | 'REJECTED';
type EvidenceNote = { body: string; createdAt: string };
type BookingEvidence = {
  disputes: {
    code: string; subject: string; status: SupportStatus; createdAt: string;
    report: EvidenceNote | null;
    staffNotes: (EvidenceNote & { id: string; authorName: string })[];
    moreStaffNotes: boolean;
  }[];
  bookingNotes: (EvidenceNote & { id: string })[];
  moreDisputes: boolean;
  moreBookingNotes: boolean;
};
type Review = {
  bookingId?: string; evidence?: BookingEvidence | null;
  bookingCode: string; refundCode: string | null; version: number; reviewState: RefundReviewState | null;
  canDecide: boolean; amount: string; currency: string; bookingAmount: string; cancellationCharge: string;
  vendorRecovery: string | null; originalMargin: string | null; reason: string; reasonCategory: string; vendor: string;
  requestedBy: string | null; reviewedBy: string | null; reviewReason: string | null;
};

export const refundReviewLabel = (state: RefundReviewState | null | undefined) =>
  state === 'AUTOMATIC' ? 'Automatic' : state === 'AWAITING_REVIEW' ? 'Awaiting Finance approval' : state === 'APPROVED' ? 'Approved' :
    state === 'REJECTED' ? 'Review rejected' : state === 'CHANNEL_MANAGED' ? 'Vendor website' : '';

function EvidenceDate({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleString('en-IN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
  })}</time>;
}

function RefundEvidence({ evidence, bookingId, supportTicketId }: { evidence: BookingEvidence; bookingId?: string; supportTicketId?: string }) {
  return <section className="refund-booking-evidence" aria-labelledby="refund-booking-evidence-title">
    <div className="row-actions">
      <h4 id="refund-booking-evidence-title">Booking evidence</h4>
      {bookingId && <a className="btn small" href={bookingRecordHref(bookingId, supportTicketId)}>Open booking</a>}
    </div>
    {!evidence.disputes.length && !evidence.bookingNotes.length && <p className="muted">No disputes or staff notes are recorded for this booking.</p>}
    {evidence.disputes.map((dispute, index) => <details key={dispute.code} open={index === 0}>
      <summary>{dispute.subject} <small>{dispute.code} · {supportStatusLabels[dispute.status]} · <EvidenceDate value={dispute.createdAt} /></small></summary>
      {dispute.report && <div className="refund-evidence-message">
        <b>Guest report</b><small><EvidenceDate value={dispute.report.createdAt} /></small><p>{dispute.report.body}</p>
      </div>}
      {dispute.staffNotes.map(note => <div className="refund-evidence-message" key={note.id}>
        <b>{note.authorName}</b><small>Case note · <EvidenceDate value={note.createdAt} /></small><p>{note.body}</p>
      </div>)}
      {dispute.moreStaffNotes && <small>Showing the five most recent case notes.</small>}
    </details>)}
    {evidence.moreDisputes && <p className="muted">Showing the five most recently updated disputes.</p>}
    {evidence.bookingNotes.length > 0 && <details open>
      <summary>Booking staff notes</summary>
      {evidence.bookingNotes.map(note => <div className="refund-evidence-message" key={note.id}>
        <small><EvidenceDate value={note.createdAt} /></small><p>{note.body}</p>
      </div>)}
      {evidence.moreBookingNotes && <small>Showing the ten most recent staff notes.</small>}
    </details>}
  </section>;
}

export default function AdminRefundReview({ refundId, returnLink, supportTicketId, onClose, onDecision }: {
  refundId: string; returnLink?: { href: string; label: string }; supportTicketId?: string;
  onClose: () => void; onDecision: (decision: Decision) => void;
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
        {returnLink && !busy && <a className="btn small" href={returnLink.href}>{returnLink.label}</a>}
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
      {review.evidence && <RefundEvidence evidence={review.evidence} bookingId={review.bookingId} supportTicketId={supportTicketId} />}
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
