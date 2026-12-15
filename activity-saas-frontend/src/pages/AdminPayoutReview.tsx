import { useEffect, useRef, useState } from 'react';
import { Badge, ErrorBox, money } from '../components/Ui';
import PayoutAttemptHistory from '../components/PayoutAttemptHistory';
import type { Payout } from './AdminSettlements';

export type PayoutReviewAction = 'request-authorization' | 'approve' | 'reject' | 'handoff' | 'record-release' | 'mock-transfer' | 'retry' | 'reconcile';

export function hasPreparedBankHandoff(payout: Payout) {
  const approval = payout.releaseApproval;
  return !payout.mockTransfer && !payout.hasTestPayments && approval?.status === 'APPROVED' &&
    Boolean(approval.authorization && approval.handoffAt);
}

export function payoutStage(payout: Payout) {
  if (payout.status !== 'READY_TO_RELEASE') return payout.status;
  if (hasPreparedBankHandoff(payout)) return 'Bank reference needed';
  if (Number(payout.amount) <= 0 && Number(payout.heldAmount ?? 0) > 0) return 'On hold';
  const approval = payout.releaseApproval;
  if (approval && approval.status !== 'REJECTED' && payout.authorizationCurrent === false) return 'Approval needs a fresh review';
  if (approval?.status === 'PENDING') return 'Awaiting second approval';
  if (approval?.status === 'APPROVED' && approval.authorization)
    return payout.mockTransfer ? 'Mock transfer approved' : 'Handoff approved';
  return approval?.status === 'REJECTED' ? 'Approval rejected' : 'Ready for approval';
}

export default function AdminPayoutReview({ payout, vendorName, busy, error, onClose, onAction, onReconcile }: {
  payout: Payout; vendorName?: string; busy: boolean; error: string;
  onClose: () => void; onAction: (action: PayoutReviewAction, body: Record<string, string>) => void; onReconcile: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => {
    const view = dialog.current;
    if (view && !view.open) view.showModal();
    return () => { if (view?.open) view.close(); };
  }, []);
  const approval = payout.releaseApproval;
  const qaBooking = payout.hasTestPayments && !payout.mockTransfer;
  const ready = payout.status === 'READY_TO_RELEASE';
  const stale = payout.authorizationCurrent === false && approval?.status !== 'REJECTED';
  const canRequest = ready && !qaBooking && (!approval || approval.status === 'REJECTED');
  const canReview = ready && approval?.status === 'PENDING' && payout.canApproveRelease;
  const handoff = ready && approval?.status === 'APPROVED' && Boolean(approval.authorization);
  const prepared = hasPreparedBankHandoff(payout);
  const bank = payout.beneficiarySnapshot;
  const released = ['RELEASED', 'RECONCILIATION_REQUIRED', 'RECONCILED'].includes(payout.status);
  const canReconcile = payout.canManagePayouts && (payout.status === 'RELEASED' || payout.status === 'RECONCILIATION_REQUIRED');
  const canReconcileMock = canReconcile && payout.mockTransfer && payout.status === 'RELEASED' && payout.reference;
  const bankReference = payout.reference || approval?.externalReference;
  return <dialog ref={dialog} className="admin-payout-drawer" aria-labelledby="payout-review-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => {
      if (!busy && event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) onClose();
    }}>
    <div className="modal-head"><h3 id="payout-review-title">Review payout {payout.publicCode || payout.id}</h3>
      <button type="button" className="btn small" disabled={busy} onClick={onClose}>Close</button></div>
    <p className="muted">{payout.publicBatchCode || payout.settlementBatch?.batchCode}</p>
    <Badge value={payoutStage(payout)} />
    {payout.mockTransfer && <p className="booking-test">Mock transfer · No transfer to a bank is possible.</p>}
    {qaBooking && <p className="booking-test">QA booking · Bank handoff blocked.</p>}
    <dl className="platform-settings-facts payout-review-facts">
      <div><dt>Vendor</dt><dd>{vendorName || '—'}</dd></div>
      <div><dt>Bank account</dt><dd>{[bank?.bankName, bank?.accountNumberMasked].filter(Boolean).join(' · ') || 'Unavailable'}</dd></div>
      <div><dt>Held</dt><dd>{money(payout.heldAmount || 0, payout.currency)}</dd></div>
      <div><dt>{released ? 'Expected payout' : prepared ? 'Authorized amount' : approval ? 'Amount submitted' : 'Amount to release'}</dt>
        <dd><strong>{money(released ? payout.amount : approval?.requestedAmount ?? payout.amount, payout.currency)}</strong></dd></div>
      {ready && stale && <div><dt>Current payable</dt><dd>{money(payout.amount, payout.currency)}</dd></div>}
      {approval?.requestedBy?.fullName && <div><dt>Prepared by</dt><dd>{approval.requestedBy.fullName}</dd></div>}
      {approval?.reviewedBy?.fullName && <div><dt>Checked by</dt><dd>{approval.reviewedBy.fullName}</dd></div>}
      {bankReference && <div><dt>Bank reference</dt><dd>{bankReference}</dd></div>}
      {payout.reconciledAmount != null && <div><dt>Last confirmed amount</dt><dd>{money(payout.reconciledAmount, payout.currency)}</dd></div>}
      {payout.reconciliationReference && <div><dt>Reconciliation reference</dt><dd>{payout.reconciliationReference}</dd></div>}
    </dl>
    {error && <ErrorBox error={error} />}
    {payout.failureReason && <p>{payout.failureReason}</p>}
    <PayoutAttemptHistory attempts={payout.attempts} />
    {ready && stale && <p role="status">{prepared
      ? 'Payout details changed after the bank handoff. Record the bank reference only for the original authorized transfer.'
      : 'Payout details changed after submission. Review the current amount, holds and bank details.'}</p>}
    {approval?.reviewReason && <p>{approval.reviewReason}</p>}
    {approval?.note && <p>{approval.note}</p>}
    {['RECONCILIATION_REQUIRED', 'RELEASE_FAILED'].includes(payout.status) && !payout.canManagePayouts && <p>Super Admin review required</p>}
    {payout.status === 'RELEASE_FAILED' && payout.canManagePayouts && <div className="row-actions">
      <button type="button" className="btn primary" disabled={busy} onClick={() => onAction('retry', {})}>Return to payout preparation</button>
    </div>}
    {canReconcile && !canReconcileMock && <div className="row-actions">
      <button type="button" className="btn primary" disabled={busy} onClick={onReconcile}>Reconcile payout</button>
    </div>}
    {canRequest && <>
      {Number(payout.amount) <= 0 && Number(payout.heldAmount ?? 0) > 0 && <p>Fully held. Release the hold before requesting approval.</p>}
      <label className="field"><span>Note for reviewer</span><textarea value={note} onChange={event => setNote(event.target.value)} /></label>
      <button className="btn primary" disabled={busy || Number(payout.amount) <= 0}
        onClick={() => onAction('request-authorization', { note: note.trim() })}>Request approval</button>
    </>}
    {ready && approval?.status === 'PENDING' && !canReview && <p>A different Finance approver must review this payout.</p>}
    {canReview && <>
      {!qaBooking && <p>{payout.mockTransfer?'Approval enables a simulated transfer only.':approval?.authorization ? 'Approval enables the bank handoff.' : 'Review the bank evidence already submitted for this payout.'}</p>}
      <label className="field"><span>Reason to reject</span><textarea value={reason} onChange={event => setReason(event.target.value)} /></label>
      <div className="row-actions">
        <button className="btn primary" disabled={busy || stale || qaBooking} onClick={() => onAction('approve', {})}>
          {payout.mockTransfer?'Approve mock payout':approval?.authorization ? 'Approve bank handoff' : 'Approve recorded payment'}
        </button>
        <button className="btn" disabled={busy || !reason.trim()} onClick={() => onAction('reject', { reason: reason.trim() })}>Reject request</button>
      </div>
    </>}
    {handoff && payout.mockTransfer && <button type="button" className="btn primary" disabled={busy||stale} onClick={()=>onAction('mock-transfer',{})}>Simulate bank transfer</button>}
    {canReconcileMock &&
      <button type="button" className="btn primary" disabled={busy} onClick={()=>onAction('reconcile',{confirmedAmount:String(payout.amount),reconciliationReference:payout.reference!})}>Reconcile mock transfer</button>}
    {handoff && !payout.mockTransfer && <>
      {!stale && !qaBooking && <p>Use the authorized amount and verified beneficiary in your bank portal.</p>}
      <button className="btn" disabled={busy || stale || qaBooking} onClick={() => onAction('handoff', {})}>
        {approval?.handoffAt ? 'Download handoff again' : 'Download approved handoff'}
      </button>
      {prepared && !approval?.externalReference && <>
        <label className="field"><span>Bank reference or UTR</span><input value={reference} disabled={busy} onChange={event => setReference(event.target.value)} /></label>
        <button className="btn primary" disabled={busy || !reference.trim()}
          onClick={() => onAction('record-release', { externalReference: reference.trim() })}>Record bank reference</button>
      </>}
      {!approval?.handoffAt && <>
        <label className="field"><span>Reason to withdraw</span><textarea value={reason} onChange={event => setReason(event.target.value)} /></label>
        <button className="btn" disabled={busy || !reason.trim()} onClick={() => onAction('reject', { reason: reason.trim() })}>Withdraw approval</button>
      </>}
    </>}
  </dialog>;
}
