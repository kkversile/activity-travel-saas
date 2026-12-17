import { useEffect, useRef, useState } from 'react';
import { ErrorBox, Field, money } from '../components/Ui';

const refundFunders = {
  VOYA: 'Voya',
  VENDOR: 'Vendor',
  TRAVEL_AGENT: 'Travel agent',
  CHANNEL_PARTNER: 'Channel partner',
  OTHER: 'Other',
};
type RefundFunder = keyof typeof refundFunders;
export type RefundReviewState = 'AWAITING_REVIEW' | 'APPROVED' | 'REJECTED' | 'CHANNEL_MANAGED' | 'AUTOMATIC';

export type RefundCompletionRow = {
  autoReason?: string | null;
  autoAttempts?: number;
  autoRetryLimit?: number;
  nextAttemptAt?: string | null;
  historicalSimulation?: boolean;
  testData?: boolean;
  id: string;
  status: string;
  amount: string | number;
  currency: string;
  externalReference?: string | null;
  funder?: RefundFunder | null;
  reviewState?: RefundReviewState | null;
  booking: { mockPayment?:boolean; publicCode?: string | null; bookingCode: string };
  vendorRecovery?: { writtenOff?:string|number; amount:string|number; recovered:string|number; reserved:string|number; closedAt?:string|null } | null;
  cancellation?: { vendorSettlementResolution?: { reference?: string; vendorAdjustmentAmount?: string | number } | null };
};

export type RefundEvidence = { externalReference: string; note: string; funder?: RefundFunder };

export function refundFunderLabel(row: RefundCompletionRow) {
  return row.status === 'CONFIRMED' ? (row.funder ? refundFunders[row.funder] : 'Unrecorded') : '—';
}

export function refundPaymentLabel(row: RefundCompletionRow) {
  if (row.historicalSimulation) return 'Historical simulation';
  if (row.booking.mockPayment) return 'Test payment';
  return row.testData ? 'QA booking' : '';
}

export function refundVendorRecoveryLabel(row: RefundCompletionRow) {
  const ledger=row.vendorRecovery;
  if(ledger) {
    if(Number(ledger.writtenOff)>0) return 'Written off '+money(ledger.writtenOff!,row.currency)+' · Recovered '+money(ledger.recovered,row.currency);
    if(ledger.closedAt) return 'Recovered '+money(ledger.recovered,row.currency);
    const balance=Math.round((Number(ledger.amount)-Number(ledger.recovered))*100)/100;
    return 'Due '+money(balance,row.currency)+(Number(ledger.reserved)>0?' · Reserved '+money(ledger.reserved,row.currency):'');
  }
  const resolution = row.cancellation?.vendorSettlementResolution;
  if (resolution?.vendorAdjustmentAmount == null) return 'Unrecorded';
  const amount = money(-Number(resolution.vendorAdjustmentAmount), row.currency);
  if (!['WEATHER_REFUND_CHOSEN','QA_WEATHER_FULL','QA_CUSTOMER_PARTIAL','WEATHER_FULL','CUSTOMER_FULL','CUSTOMER_PARTIAL'].includes(row.autoReason ?? '')) return amount;
  return (resolution.reference?.includes('_RECOVERY:') ? 'Due ' : 'Reversed ') + amount;
}

export function canRecordRefundFunder(row: RefundCompletionRow) {
  return row.status === 'CONFIRMED' && !row.funder && Boolean(row.externalReference?.trim());
}

export default function AdminRefundCompletion({ refund, busy, error, onClose, onSubmit }: {
  refund: RefundCompletionRow;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSubmit: (evidence: RefundEvidence) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fundingOnly = refund.status === 'CONFIRMED';
  const mock=refund.booking.mockPayment && !fundingOnly;
  const title = mock?'Refund test payment':fundingOnly ? 'Record refund funder' : 'Record refund completion';
  const recovery = refund.cancellation?.vendorSettlementResolution?.vendorAdjustmentAmount;
  const [reference, setReference] = useState(mock?'MOCK_AUTO':fundingOnly ? refund.externalReference ?? '' : '');
  const [note, setNote] = useState('');
  const [funder, setFunder] = useState<RefundFunder | ''>('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);

  return <dialog ref={dialogRef} className="admin-refund-drawer" aria-labelledby="admin-refund-completion-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="modal-head"><h3 id="admin-refund-completion-title">{title}</h3>
      <button type="button" className="btn small" disabled={busy} onClick={onClose}>Close</button></div>
    <form onSubmit={event => {
      event.preventDefault();
      if (!busy && reference.trim() && (!fundingOnly || funder)) {
        onSubmit({ externalReference: reference.trim(), note: note.trim(), ...(funder ? { funder } : {}) });
      }
    }}>
      <div className="modal-body">
        <p><b>{refund.booking.publicCode || refund.booking.bookingCode}</b></p>
        <dl className="platform-settings-facts">
          <div><dt>Refund to guest</dt><dd>{money(refund.amount, refund.currency)}</dd></div>
          {recovery != null && <div><dt>Recorded vendor recovery</dt><dd>{money(-Number(recovery), refund.currency)}</dd></div>}
        </dl>
        {mock ? <p>Return the approved amount to the original simulated payment. No funds will move.</p> : fundingOnly ? <p>Add the funder shown on the recorded payment evidence.</p> :
          <p>Record a completed refund using its payment reference. This action records the outcome; it does not transfer funds.</p>}
        {error && <ErrorBox error={error} />}
        {!mock && <><Field label="External reference"><input autoFocus={!fundingOnly} required readOnly={fundingOnly} disabled={busy}
          value={reference} onChange={event => setReference(event.target.value)} /></Field>
        <Field label="Refund paid by"><select autoFocus={fundingOnly} value={funder} required={fundingOnly} disabled={busy}
          onChange={event => setFunder(event.target.value as RefundFunder | '')}>
          <option value="">{fundingOnly ? 'Select a funder' : 'Unrecorded'}</option>
          {Object.entries(refundFunders).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select></Field></>}
        <Field label="Optional note"><textarea value={note} disabled={busy} onChange={event => setNote(event.target.value)} /></Field>
      </div>
      <div className="modal-foot"><button type="submit" className="btn primary"
        disabled={busy || !reference.trim() || (fundingOnly && !funder)}>
        {busy ? 'Saving…' : mock?'Send mock refund':fundingOnly ? 'Save funder' : 'Record completion'}
      </button></div>
    </form>
  </dialog>;
}
