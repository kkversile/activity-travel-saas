import Recoveries, { demoGateway } from './Recoveries';
import HistoricalWeatherRefunds from './HistoricalWeatherRefunds';
import AdminRefundCompletion, { canRecordRefundFunder, refundFunderLabel, refundPaymentLabel, refundVendorRecoveryLabel, type RefundCompletionRow, type RefundEvidence } from './AdminRefundCompletion';
import AdminRefundReview, { refundReviewLabel } from './AdminRefundReview';
import AdminPayoutReview, { payoutStage, type PayoutReviewAction } from './AdminPayoutReview';
import AdminPayoutProgress from './AdminPayoutProgress';
import AdminPayoutWeekPreparation from './AdminPayoutWeekPreparation';
import AdminPayoutWeekReview, { type PayoutWeekMode, type PayoutWeekRow, type PayoutWeekSelection } from './AdminPayoutWeekReview';
import FinanceTaxReports from '../components/FinanceTaxReports';
import { downloadCsv } from '../downloadCsv';
import AdminBankReviews from '../components/AdminBankReviews';
import AdminStatementReconciliation from './AdminStatementReconciliation';
import AdminAgentCreditStatements from './AdminAgentCreditStatements';
import { OverdueAgentCredit } from './AgentCreditAging';
import { creditAgingTotals, type AgentCreditAccount } from './admin-agent-data';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { GatewaySettings } from './BookingPayment';
import PayoutAttemptHistory, { type PayoutAttempt } from '../components/PayoutAttemptHistory';
import { Badge, ErrorBox, Field, Loading, Panel, money } from '../components/Ui';

type Beneficiary = { bankName?: string; accountNumberMasked?: string };
type OutletBank = { bankName: string; accountNumberMasked: string; verificationStatus: string; active: boolean; currency: string };
type Outlet = { id: string; name: string; status: string };
type SettlementLine = {
  lineType: string; bookingId?: string | null; grossBookingValue?: string | number; adjustmentAmount?: string | number;
  components?: { supplierCommission?: string | number | null; gstOnCommissionAmount?: string | number | null };
};
type HeldLine = { id: string; bookingId: string | null; bookingReference: string | null; lineType: string; payable: string; heldAmount: string };
type Batch = { id: string; batchCode: string; createdAt?: string; outletId?: string | null; outlet?: { name: string; bankAccount?: OutletBank | null } | null; publicCode?: string | null; vendorTenantId: string; currency: string; netPayable: string; heldAmount?: string; heldLines?: HeldLine[]; status: string; lineCount: number; lines?: SettlementLine[]; hasTestPayments?: boolean; simulatedInvoiceEligible?: boolean; payout?: { id: string; dueDate?: string; beneficiarySnapshot?: Beneficiary | null; publicCode?: string | null; status: string; amount: string; mockTransfer?: boolean } | null; commissionInvoice?: { id: string; invoiceNumber: string; status: string } | null };
type CommissionInvoice = { id: string; invoiceNumber: string; publicCode?: string | null; financialYear: string; settlementBatchId: string; batchCode?: string; testPayment?: boolean; simulated?: boolean; canIssueSimulation?: boolean; vendorTenantId: string; vendorLegalName: string; vendorGstin?: string | null; currency: string; commissionSubtotal: string | number; gstOnCommissionAmount: string | number; totalAmount: string | number; status: 'DRAFT' | 'ISSUED' | 'VOID'; createdById: string; issuedById?: string | null; issuedAt?: string | null; vendorTenant?: { name: string } };
type Vendor = { id: string; name: string; outlets?: Outlet[]; bankVerificationStatus?: string | null; vendorProfile?: { payoutBankName?: string | null; payoutAccountMasked?: string | null } | null };
type HoldScope = 'VENDOR' | 'BOOKING' | 'FINANCIAL_EVENT';
type Hold = {
  id: string; scope: HoldScope; vendorName: string; reason: string; reference?: string | null;
  booking: { id: string; reference: string } | null; eventLabel: string | null; createdByName: string | null;
  openBatchAmounts: { currency: string; amount: string }[]; testPayment?: boolean;
};
type Event = { id: string; vendorTenantId: string; bookingId?: string | null; type: string; currency: string; amount?: string | null; vendorAmount?: string | null; reason?: string | null; reference?: string | null };
type Liability = { cancellationId: string; bookingCode: string; publicCode?: string | null; vendorSettlementResolved?: boolean; vendor?: { id: string; name: string }; bookingAmount: string; currency: string; financialState: string; refundEntitlement: string; vendorPayable?: string | number; finalVendorPayable?: string | number };
export type Payout = { mockTransfer?:boolean; hasTestPayments?: boolean; reference?:string|null;
  beneficiarySnapshot?: Beneficiary | null; failureReason?: string | null; attempts?: PayoutAttempt[];
  reconciledAmount?: string | number | null; reconciliationReference?: string | null;
  id: string; publicCode?: string | null; tenantId: string; amount: string; heldAmount?: string | number;
  currency: string; status: string; publicBatchCode?: string | null; settlementBatch?: { batchCode: string } | null;
  canApproveRelease?: boolean; canManagePayouts?: boolean; bankVerifiedForRelease?: boolean; authorizationCurrent?: boolean | null;
  releaseApproval?: { id: string; status: string; externalReference?: string | null; authorization?: object | null;
    handoffAt?: string | null; requestedAmount?: string | number; note?: string | null; requestedById: string;
    requestedBy?: { fullName: string; email: string }; reviewedBy?: { fullName: string; email: string }; reviewReason?: string | null } | null;
};
type Tab = 'recoveries' | 'batch' | 'wallets' | 'refunds' | 'invoices' | 'banks' | 'reconciliation' | 'batches' | 'payouts' | 'holds' | 'adjustments' | 'policies' | 'configuration';
type FinanceAgent = AgentCreditAccount & { id: string; name: string; agentProfile?: { legalBusinessName?: string; verificationStatus: string } | null; agentCommercialProfile?: { walletBalance?: string | number; creditOutstanding?: string | number; creditLimit?: string | number } | null };
const financeTabs: Array<[Tab, string]> = [['batch', 'Payout batch'], ['holds', 'Holds'], ['refunds', 'Refunds'], ['wallets', 'Agent wallets'], ['invoices', 'Invoices & tax'], ['reconciliation', 'Reconciliation']];
type AgentWalletLedgerRow = { id: string; publicCode?: string | null; entryType: string; paymentMethod?: string | null; amount: string | number;
  balanceAfter?: string | number; reference?: string | null; createdAt: string; agentTenant: { id: string; name: string } };
type PrototypeRefund = RefundCompletionRow & { publicCode?: string | null; failureReason?: string | null; booking: { id?: string; bookingCode: string; publicCode?: string | null; customerName: string }; cancellation: { reason: string; cancellationCharge?:string|number; vendorSettlementResolution?: { finalVendorPayable?: string | number } | null } };
type WalletCreditApproval = { id: string; publicCode?: string | null; title: string; ownerName?: string; amount: number; currency: string; paymentMethod?: string; reference?: string | null; requestReason?: string; requesterName?: string; canDecide?: boolean; updatedAt: string };
type PayoutAction = 'failure' | 'reconcile' | null;
type BankHandoffRow = { payout: string; vendor: string; currency: string; amount: string; bank: string; maskedAccount: string; authorization: string };

const tabs: Array<[Tab, string]> = [['batches', 'Batches'], ['payouts', 'Payouts'], ['banks', 'Bank verification'], ['adjustments', 'Adjustments'], ['policies', 'Policies'], ['configuration', 'Finance Configuration']];
const post = <T,>(path: string, body: unknown) => api.request<T>(path, { method: 'POST', body: JSON.stringify(body) });
const testPaymentInvoiceMessage = 'Test payments are ineligible for commission invoices.';
const reasonCopy: Record<string, string> = { PAYOUT_TEST_BOOKING: 'QA bookings are ineligible for bank payouts.', COMMISSION_INVOICE_TEST_PAYMENT: testPaymentInvoiceMessage, COMMISSION_INVOICE_HAS_NO_BOOKING_LINES: 'This settlement contains adjustments only. No commission invoice applies; use the Vendor settlement statement.', COMMISSION_INVOICE_REQUIRES_RECORDED_COMMISSION_AND_GST: 'The booking lines are missing recorded commission or GST amounts. Review the source evidence before creating an invoice.', COMMISSION_INVOICE_AMOUNT_MUST_BE_POSITIVE: 'No positive booking commission was recorded for this batch. No commission invoice is due.', COMMISSION_INVOICE_REQUIRES_RECONCILED_BATCH: 'Reconcile the settlement batch before creating a commission invoice.', PAYOUT_AMOUNT_FULLY_HELD: 'This payout is fully held. Release the hold before requesting approval.', PAYOUT_RELEASE_AMOUNT_CHANGED: 'The payable amount changed. Reject the request and submit the current amount.', PAYOUT_AUTHORIZATION_CHANGED: 'The payout or bank details changed. Withdraw the approval before preparing a new handoff.', PAYOUT_HANDOFF_APPROVAL_REQUIRED: 'A second staff member must approve this payout first.', PAYOUT_HANDOFF_REQUIRED: 'Prepare the approved bank handoff before recording the bank reference.', PAYOUT_WEEK_TEST_TRANSFER: 'Review test payouts individually in the register.', PAYOUT_WEEK_SELECTION_CHANGED: 'The selected payouts changed. Reopen the week and review the current rows.', PAYOUT_LEGACY_EVIDENCE_REQUIRES_INDIVIDUAL_REVIEW: 'Open existing bank evidence individually.', PAYMENT_COLLECTION_MODEL_NOT_VOYA_COLLECTS: 'Select Voya collects in Finance Configuration before authorizing payouts.', SETTLEMENT_VENDOR_HOLD: 'Vendor settlement is on hold', SETTLEMENT_BOOKING_HOLD: 'Booking settlement is on hold', SETTLEMENT_EVENT_HOLD: 'Financial event is on hold', CANCELLATION_VENDOR_LIABILITY_UNRESOLVED: 'Cancellation vendor liability needs Finance resolution', REFUND_PENDING: 'Customer refund is pending', REFUND_FAILED: 'Customer refund failed and needs review', SETTLEMENT_DELAY_NOT_REACHED: 'Settlement delay period has not elapsed', SETTLEMENT_POLICY_REVIEW_REQUIRED: 'Settlement policy requires review', SETTLEMENT_POLICY_INACTIVE: 'Settlement policy is inactive', SETTLEMENT_POLICY_MISSING: 'Settlement policy is missing', ECONOMICS_SNAPSHOT_MISSING: 'Immutable booking economics are missing', SERVICE_NOT_COMPLETED: 'Service is not completed', SERVICE_NOT_REDEEMED: 'Service is not redeemed', BOOKING_NOT_CONFIRMED: 'Booking is not confirmed' };
const humanReason = (code: string) => reasonCopy[code] || code.replaceAll('_', ' ').toLowerCase();
const collectionCopy: Record<string, string> = { UNCONFIGURED: 'Reconciliation works; payout release is blocked.', VOYA_COLLECTS: 'Voya authorizes payouts before bank handoff and records the bank reference afterward.', AGENT_COLLECTS: 'The agent collects; no Voya payout assumption is made.', VENDOR_COLLECTS: 'The vendor collects; no Voya payout assumption is made.', EXTERNAL: 'External collection arrangement; payout behavior remains blocked until explicitly defined.' };
const cycleLabels: Record<string, string> = { MANUAL: 'Manual', DAILY: 'Daily', WEEKLY: 'Weekly', FORTNIGHTLY: 'Fortnightly', POST_SERVICE: 'Post service' };
function currencyTotals<T extends { currency: string }>(rows: T[], amount: (row: T) => number, baseCurrency: string) {
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + amount(row));
  return [...totals].map(([code, value]) => money(value, code)).join(' · ') || money(0, baseCurrency);
}

function payoutWeek(row: Batch) {
  const raw = row.payout?.dueDate || row.createdAt;
  if (!raw) return '';
  const day = new Date(raw);
  if (!Number.isFinite(day.getTime())) return '';
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

// Current outlet details are for display only. Payouts must retain their recorded beneficiary.
function batchBankDisplay(row: Batch, vendor: Vendor | undefined, inactiveBank: boolean) {
  const snapshot = row.payout?.beneficiarySnapshot;
  if (snapshot?.accountNumberMasked) {
    return { status: inactiveBank ? 'Pending verification' : 'Snapshot recorded',
      details: [snapshot.bankName, snapshot.accountNumberMasked].filter(Boolean).join(' · ') };
  }
  if (row.outletId) {
    if (row.payout) return { status: 'Pending verification', details: 'No bank snapshot' };
    const bank = row.outlet?.bankAccount;
    if (!bank) return { status: 'Not configured', details: 'No outlet bank account' };
    const status = !bank.active ? 'Inactive' : bank.verificationStatus === 'REJECTED' ? 'Rejected'
      : bank.verificationStatus !== 'VERIFIED' ? 'Pending verification'
      : bank.currency !== row.currency ? 'Currency mismatch' : 'Verified';
    return { status, details: [bank.bankName, bank.accountNumberMasked].filter(Boolean).join(' · ') };
  }
  return {
    status: !inactiveBank && vendor?.bankVerificationStatus === 'VERIFIED' ? 'Verified' : 'Pending verification',
    details: vendor?.vendorProfile?.payoutBankName || vendor?.vendorProfile?.payoutAccountMasked || 'Bank details pending',
  };
}

function hasBankEvidence(row: Batch, vendor?: Vendor) {
  return Boolean(row.payout?.beneficiarySnapshot?.accountNumberMasked) ||
    (!row.outletId && vendor?.bankVerificationStatus === 'VERIFIED' && Boolean(vendor.vendorProfile?.payoutAccountMasked));
}

function BatchHoldBreakdown({ batch, vendor, onClose }: { batch: Batch; vendor?: Vendor; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  return <dialog ref={dialog} className="admin-payout-drawer" aria-labelledby="batch-holds-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="modal-head"><h3 id="batch-holds-title">Settlement holds · {batch.publicCode || batch.batchCode}</h3>
      <button type="button" className="btn small" onClick={onClose}>Close</button></div>
    {vendor && <p>{[vendor.name, batch.outlet?.name].filter(Boolean).join(' · ')}</p>}
    <dl className="platform-settings-facts payout-review-facts">
      <div><dt>Total held</dt><dd>{money(batch.heldAmount || 0, batch.currency)}</dd></div>
      <div><dt>Net payout after holds</dt><dd>{money(batch.netPayable, batch.currency)}</dd></div>
    </dl>
    <h4>Held settlement lines</h4>
    <ul className="payout-week-rows" aria-label="Held settlement lines">
      {batch.heldLines?.map(line => <li key={line.id}>
        <div>{line.bookingId && line.bookingReference ? <a href={import.meta.env.BASE_URL + 'admin/bookings?' + new URLSearchParams({ bookingId: line.bookingId })}>
          {line.bookingReference}</a> : <b>{line.bookingId ? 'Booking reference unavailable' : humanReason(line.lineType)}</b>}
          <small>Line payable {money(line.payable, batch.currency, 4)}</small></div>
        <div className="payout-week-amount"><strong>{money(line.heldAmount, batch.currency, 4)} held</strong></div>
      </li>)}
    </ul>
  </dialog>;
}

function downloadApprovedHandoff(filename: string, rows: BankHandoffRow[]) {
  const header = ['Payout', 'Vendor', 'Currency', 'Authorized amount', 'Bank', 'Masked account', 'Approval reference'];
  downloadCsv(filename, [header, ...rows.map(row =>
    [row.payout, row.vendor, row.currency, row.amount, row.bank, row.maskedAccount, row.authorization])]);
}

function weeklyReviewRow(batch: Batch, payout: Payout | undefined, vendor: Vendor | undefined, mode: PayoutWeekMode): PayoutWeekRow {
  const approval = payout?.releaseApproval;
  const bank = payout?.beneficiarySnapshot ?? batch.payout?.beneficiarySnapshot;
  const amount = approval?.requestedAmount ?? payout?.amount ?? batch.netPayable;
  const held = payout?.heldAmount ?? batch.heldAmount ?? 0;
  let exclusion: string | undefined;
  if (!payout || batch.status === 'PAYOUT_BLOCKED') exclusion = 'Payout blocked pending bank verification or settlement review';
  else if (payout.status !== 'READY_TO_RELEASE') exclusion = humanReason(payout.status);
  else if (Number(payout.amount) <= 0) exclusion = 'Fully held';
  else if (!bank?.accountNumberMasked || payout.bankVerifiedForRelease === false) exclusion = 'Verified bank account unavailable';
  else if (payout.authorizationCurrent === false) exclusion = 'Payout details changed. Review this payout again.';
  else if (mode === 'approve') {
    if (approval?.status !== 'PENDING') exclusion = 'No pending approval';
    else if (!approval.authorization) exclusion = 'Existing bank evidence requires individual review';
    else if (!payout.canApproveRelease) exclusion = 'A different Finance user must approve';
  } else if (approval?.status !== 'APPROVED' || !approval.authorization) exclusion = 'Second approval pending';
  else if (approval.handoffAt || approval.externalReference) exclusion = 'Handoff already prepared';
  return { id: batch.id, approvalId: approval?.id, reference: payout?.publicCode || batch.publicCode || batch.batchCode,
    vendor: vendor?.name || 'Vendor unavailable', bank: [bank?.bankName, bank?.accountNumberMasked].filter(Boolean).join(' '),
    amount, held, currency: batch.currency, maker: approval?.requestedBy?.fullName, exclusion };
}

export function sumLineComponent(lines: any[], key: string): number | null {
  const values = lines
    .map((line) => line.components?.[key])
    .filter((value) => value !== null && value !== undefined && value !== '');
  if (!values.length) return null;
  const numbers = values.map(Number);
  return numbers.every(Number.isFinite)
    ? numbers.reduce((sum, value) => sum + value, 0)
    : null;
}

export function sumCompleteBookingComponents(lines: any[], keys: string[]): number | null {
  const bookingLines = lines.filter((line) => line.lineType !== 'ADJUSTMENT');
  if (!bookingLines.length || !keys.length) return null;
  const values = bookingLines.flatMap((line) => keys.map((key) => line.components?.[key]));
  if (values.some((value) => value === null || value === undefined || value === '')) return null;
  const numbers = values.map(Number);
  return numbers.every(Number.isFinite) ? numbers.reduce((sum, value) => sum + value, 0) : null;
}

export function commissionInvoiceBlockReason(batch: Pick<Batch, 'lines' | 'hasTestPayments' | 'payout' | 'simulatedInvoiceEligible'>): string | null {
  const simulation = batch.simulatedInvoiceEligible && batch.payout?.mockTransfer;
  if (!simulation && (batch.hasTestPayments || batch.payout?.mockTransfer)) return testPaymentInvoiceMessage;
  const bookingLines = (batch.lines || []).filter((line) => line.lineType !== 'ADJUSTMENT');
  if (!bookingLines.length) return 'Adjustments only. No commission invoice applies; use the Vendor settlement statement.';
  if (bookingLines.some((line) => [line.components?.supplierCommission, line.components?.gstOnCommissionAmount].some((value) => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) || Number(value) < 0))) return 'Recorded booking commission and GST are required. Review the source evidence.';
  if (!bookingLines.some((line) => Number(line.components?.supplierCommission) > 0)) return 'No positive booking commission was recorded. No commission invoice is due.';
  return null;
}

function EvidenceDialog({ action, payout, busy, error, onClose, onSubmit }: { error: string; action: Exclude<PayoutAction, null>; payout: Payout; busy: boolean; onClose: () => void; onSubmit: (body: Record<string, string>) => void }) {
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  const [failureReason, setFailureReason] = useState('');
  const [confirmedAmount, setConfirmedAmount] = useState(payout.reconciledAmount == null ? '' : String(payout.reconciledAmount));
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const failure = action === 'failure';
  const amountValid = /^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/.test(confirmedAmount.trim());
  const valid = failure ? failureReason.trim().length > 0 : amountValid && reference.trim().length > 0;
  return <div className="modal-backdrop" role="presentation">
    <div className="panel modal" role="dialog" aria-modal="true" aria-label={`${action} payout evidence`}>
      <div className="panel-head">
        <h3>{failure ? 'Record payout failure' : 'Reconcile payout'}</h3>
        <button className="btn small" disabled={busy} onClick={onClose}>Close</button>
      </div>
      <div className="panel-body">
        {error && <div ref={errorRef} id="payout-evidence-error" className="alert error" role="alert" tabIndex={-1}>
          {error.includes('AMOUNT_MUST_BE_NON_NEGATIVE') ? 'Enter a non-negative confirmed amount.' : reasonCopy[error] || error}
        </div>}
        <p className="muted">Payout <span className="mono">{payout.publicCode || payout.id}</span> · Expected {money(payout.amount, payout.currency)} {payout.currency}</p>
        {failure ? <>
          <Field label="Failure reason"><textarea autoFocus value={failureReason} onChange={e => setFailureReason(e.target.value)} placeholder="Describe what actually failed" /></Field>
          <Field label="Optional reference"><input value={reference} onChange={e => setReference(e.target.value)} /></Field>
        </> : <>
          <Field label="Confirmed amount">
            <input autoFocus inputMode="decimal" aria-invalid={Boolean(confirmedAmount.trim()) && !amountValid || undefined}
              aria-describedby={!amountValid ? 'payout-amount-help' : error ? 'payout-evidence-error' : undefined}
              value={confirmedAmount} onChange={e => setConfirmedAmount(e.target.value)} />
          </Field>
          {!amountValid && <small id="payout-amount-help">Enter a non-negative amount with up to 4 decimal places.</small>}
          <Field label="Reconciliation reference"><input value={reference} onChange={e => setReference(e.target.value)} placeholder="Enter the bank/provider reference" /></Field>
        </>}
        <Field label="Optional note"><textarea value={note} onChange={e => setNote(e.target.value)} /></Field>
        <button className="btn primary" disabled={!valid || busy} onClick={() => onSubmit(failure
          ? { failureReason: failureReason.trim(), reference: reference.trim(), note: note.trim() }
          : { confirmedAmount: confirmedAmount.trim(), reconciliationReference: reference.trim(), note: note.trim() })}>
          {failure ? 'Record failure' : 'Submit reconciliation'}
        </button>
      </div>
    </div>
  </div>;
}

type FinanceReasonAction = { path: string; title: string; message: string; confirmLabel: string };
function FinanceReasonDialog({ action, busy, error, onClose, onSubmit }: { action: FinanceReasonAction; busy: boolean; error: string; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  return <div className="modal-backdrop" role="presentation"><form className="panel modal" role="dialog" aria-modal="true" aria-label={action.title} onSubmit={(event) => { event.preventDefault(); if (!busy && reason.trim()) onSubmit(reason.trim()); }}>
    <div className="panel-head"><h3>{action.title}</h3><button type="button" className="btn small" disabled={busy} onClick={onClose}>Close</button></div>
    <div className="panel-body"><p className="muted">{action.message}</p>{error && <div className="alert error" role="alert" tabIndex={-1} ref={errorRef}>{reasonCopy[error] || error}</div>}
      <Field label="Reason"><textarea autoFocus required aria-describedby="finance-reason-help" value={reason} onChange={(event) => setReason(event.target.value)} /></Field><small id="finance-reason-help">Required. This reason is saved in the audit history.</small>
      <div className="row"><button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="btn primary" disabled={busy || !reason.trim()}>{busy ? 'Saving…' : action.confirmLabel}</button></div>
    </div>
  </form></div>;
}

function LiabilityDialog({ liability, busy, error, onClose, onSubmit }: {
  liability: Liability; busy: boolean; error: string; onClose: () => void;
  onSubmit?: (body: Record<string, string>) => void;
}) {
  const [finalVendorPayable, setFinalVendorPayable] = useState(String(liability.finalVendorPayable ?? liability.vendorPayable ?? '')); const [reason, setReason] = useState(''); const [reference, setReference] = useState('');
  const errorRef = useRef<HTMLDivElement>(null);
  const amountError = error.includes('FINAL_VENDOR_PAYABLE_EXCEEDS_ORIGINAL');
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  const title = onSubmit ? 'Resolve vendor liability' : 'Review vendor settlement';
  return <div className="modal-backdrop" role="presentation"><div className="panel modal" role="dialog" aria-modal="true" aria-label={title}>
    <div className="panel-head"><h3>{title}</h3><button className="btn small" disabled={busy} onClick={onClose}>Close</button></div>
    <div className="panel-body">
      <p><b>Booking:</b> {liability.publicCode || liability.bookingCode}</p>
      {liability.vendor?.name && <p><b>Vendor:</b> {liability.vendor.name}</p>}
      <p><b>Original Vendor payable:</b> {liability.vendorPayable == null ? 'Unavailable' : money(liability.vendorPayable, liability.currency)}</p>
      <p><b>Refund entitlement:</b> {money(liability.refundEntitlement, liability.currency)}</p>
      {onSubmit && <><p className="muted">The adjustment uses the original and final vendor payables.</p>
      {error && <div ref={errorRef} id="vendor-liability-error" className="alert error" role="alert" tabIndex={-1}>{amountError ? <>Final Vendor payable cannot exceed the original amount. <a href="#vendor-liability-payable">Enter an amount from 0 to {money(liability.vendorPayable!, liability.currency)}.</a></> : error}</div>}
      <div className="form-grid three">
        <Field label="Final Vendor payable"><input id="vendor-liability-payable" inputMode="decimal" aria-invalid={amountError || undefined} aria-describedby={amountError ? 'vendor-liability-error' : undefined} value={finalVendorPayable} onChange={(e) => setFinalVendorPayable(e.target.value)} /></Field>
        <Field label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Field label="Reference"><input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      </div>
      <button className="btn primary" disabled={busy || liability.vendorPayable == null || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(finalVendorPayable) || !reason.trim() || !reference.trim()} onClick={() => onSubmit({ finalVendorPayable: finalVendorPayable.trim(), reason: reason.trim(), reference: reference.trim() })}>{busy ? 'Saving…' : 'Resolve Vendor liability'}</button></>}
    </div>
  </div></div>;
}

function financeLocation() {
  const params = new URLSearchParams(window.location.search);
  const requestedTab = params.get('tab');
  const tab: Tab = (demoGateway && requestedTab === 'recoveries') || requestedTab === 'refunds' || requestedTab === 'wallets' || requestedTab === 'reconciliation' ||
    requestedTab === 'payouts' || requestedTab === 'holds' || requestedTab === 'invoices' ? requestedTab : 'batch';
  const walletEntry = params.get('walletEntry');
  const walletAgency = params.get('walletAgency');
  const walletLedgerSearch = tab === 'wallets' && walletEntry && walletAgency
    ? '?' + new URLSearchParams({ agentTenantId: walletAgency, entryId: walletEntry }) : '';
  return {
    tab, walletLedgerSearch,
    payoutId: params.get('payoutId'),
    batchId: tab === 'batch' ? params.get('batchId') : null,
    invoiceId: tab === 'invoices' ? params.get('invoiceId') : null,
    reviewScope: params.get('section') === 'second-approval' ? 'second-approval' as const : null,
  };
}

function WalletEntries({ rows, focused }: { rows: AgentWalletLedgerRow[]; focused: boolean }) {
  return <Panel title={focused ? 'Wallet entry' : 'Recent wallet entries'}
    action={focused && <a className="btn small" href={import.meta.env.BASE_URL + 'admin/settlements?tab=wallets'}>Show recent entries</a>}>
    {rows.length ? <div className="table-wrap"><table>
      <thead><tr><th>Agency</th><th>Date</th><th>Entry</th><th>Payment reference</th><th className="right">Amount</th><th className="right">Balance after</th></tr></thead>
      <tbody>{rows.map(entry => <tr key={entry.id}>
        <td>{entry.agentTenant?.name}</td>
        <td>{new Date(entry.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
        <td>{entry.entryType.toLowerCase().replaceAll('_', ' ')}{entry.publicCode && <small>{entry.publicCode}</small>}</td>
        <td>{entry.reference || '—'}{entry.paymentMethod && <small>{entry.paymentMethod.replaceAll('_', ' ')}</small>}</td>
        <td className="right">{money(entry.amount)}</td>
        <td className="right">{entry.balanceAfter == null ? '—' : money(entry.balanceAfter)}</td>
      </tr>)}</tbody>
    </table></div> : <p className="empty">{focused ? 'Wallet entry unavailable.' : 'No wallet entries recorded.'}</p>}
  </Panel>;
}

export default function AdminSettlements({ canConfigure = false, currentUserId = '', financeStaff = false, onOpenRefunds }: { financeStaff?: boolean; canConfigure?: boolean; currentUserId?: string; onOpenRefunds?: () => void }) {
  const [payoutId, setPayoutId] = useState(() => financeLocation().payoutId);
  const [batchId, setBatchId] = useState(() => financeLocation().batchId);
  const [heldBatchId, setHeldBatchId] = useState<string>();
  const [invoiceId, setInvoiceId] = useState(() => financeLocation().invoiceId);
  const [focusedBatches, setFocusedBatches] = useState<Batch[]>([]);
  const [invoiceRevision, setInvoiceRevision] = useState(0);
  const [focusedInvoices, setFocusedInvoices] = useState<CommissionInvoice[]>([]);
  const [reviewScope, setReviewScope] = useState<'second-approval' | 'existing-evidence' | null>(() => financeLocation().reviewScope);
  const [linkedCancellationId] = useState(() => new URLSearchParams(window.location.search).get('cancellationId'));
  const [walletLedgerSearch, setWalletLedgerSearch] = useState(() => financeLocation().walletLedgerSearch);
  const loadSequence = useRef(0);
  const openedLiability = useRef(false);
  const [liabilityNotice, setLiabilityNotice] = useState('');
  const [weekReview, setWeekReview] = useState<{ mode: PayoutWeekMode; week: string }>();
  const [preparingWeek, setPreparingWeek] = useState(false);
  const [weekNotice, setWeekNotice] = useState('');
  const [tab, setTab] = useState<Tab>(() => financeLocation().tab);
  const [week, setWeek] = useState(''); const [readError, setReadError] = useState(''); const [rows, setRows] = useState<Batch[]>([]); const [invoices, setInvoices] = useState<CommissionInvoice[]>([]); const [invoiceBatchId, setInvoiceBatchId] = useState(''); const [vendors, setVendors] = useState<Vendor[]>([]); const [holds, setHolds] = useState<Hold[]>([]); const [events, setEvents] = useState<Event[]>([]); const [liabilities, setLiabilities] = useState<Liability[]>([]); const [payouts, setPayouts] = useState<Payout[]>([]); const [policies, setPolicies] = useState<any[]>([]); const [config, setConfig] = useState<any>(null); const [walletLedger, setWalletLedger] = useState<AgentWalletLedgerRow[]>([]); const [agentBalances, setAgentBalances] = useState<FinanceAgent[]>([]); const [walletCreditApprovals, setWalletCreditApprovals] = useState<WalletCreditApproval[]>([]); const [refundRows, setRefundRows] = useState<PrototypeRefund[]>([]); const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [outletId, setOutletId] = useState(''); const [outlets, setOutlets] = useState<Array<{id: string; name: string; status: string}>>([]); const [vendorId, setVendorId] = useState(''); const [currency, setCurrency] = useState('INR'); const [preview, setPreview] = useState<any>(null); const [selectedSourceEventIds, setSelectedSourceEventIds] = useState<Set<string>>(new Set()); const [payoutAction, setPayoutAction] = useState<PayoutAction>(null); const [activePayout, setActivePayout] = useState<Payout | null>(null); const [activeLiability, setActiveLiability] = useState<Liability | null>(null); const [reasonAction, setReasonAction] = useState<FinanceReasonAction | null>(null);
  const [adjustmentOutletId, setAdjustmentOutletId] = useState(''); const [adjustmentOutlets, setAdjustmentOutlets] = useState<Array<{id: string; name: string}>>([]); const [holdScope, setHoldScope] = useState<HoldScope>('VENDOR'); const [holdTarget, setHoldTarget] = useState(''); const [holdReason, setHoldReason] = useState(''); const [holdNotice, setHoldNotice] = useState(''); const [adjustment, setAdjustment] = useState({ vendorTenantId: '', bookingId: '', signedAmount: '-100.00', currency: 'INR', reason: '', reference: '' }); const [policy, setPolicy] = useState({ cycleMode: 'MANUAL', eligibilityTrigger: 'BOOKING_CONFIRMED', settlementDelayDays: '0', weeklyDay: '', active: false, reviewRequired: true });
  useEffect(() => {
    function followFinanceLink() {
      const location = financeLocation();
      setTab(location.tab);
      setPayoutId(location.payoutId);
      setPayoutAction(null);
      setActivePayout(null);
      setBatchId(location.batchId);
      setPreparingWeek(false);
      setWeekReview(undefined);
      setWeekNotice('');
      setHeldBatchId(undefined);
      setInvoiceId(location.invoiceId);
      setReviewScope(location.reviewScope);
      setWalletLedgerSearch(location.walletLedgerSearch);
    }
    window.addEventListener('popstate', followFinanceLink);
    return () => window.removeEventListener('popstate', followFinanceLink);
  }, []);
  async function load() {
    const request = ++loadSequence.current;
    setError('');
    try {
      const [batches, directory, activeHolds, financialEvents, cancellations, payoutRecords, vendorPolicies,
        configuration, ledger, agents, refunds, approvals, invoiceRecords, batchMatch, invoiceMatch] = await Promise.all([
        api.request<Batch[]>('/admin/settlements'),
        api.request<Array<Vendor & { vendorDocuments?: { currentStatus: string }[] }>>('/admin/finance/vendors'),
        api.request<Hold[]>('/admin/settlement-holds'),
        financeStaff ? Promise.resolve([] as Event[]) : api.request<Event[]>('/admin/financial-events'),
        api.request<Liability[]>('/admin/cancellations'),
        api.request<Payout[]>('/admin/payouts'),
        financeStaff ? Promise.resolve([]) : api.request<any[]>('/admin/vendor-settlement-policies'),
        api.request<any>('/admin/finance/configuration'),
        api.request<AgentWalletLedgerRow[]>('/admin/agent-wallet-ledger' + walletLedgerSearch),
        api.request<FinanceAgent[]>('/admin/agents'),
        api.request<PrototypeRefund[]>('/admin/refunds'),
        api.request<WalletCreditApproval[]>('/admin/approvals?type=AGENT_WALLET_CREDIT'),
        api.request<CommissionInvoice[]>('/admin/commission-invoices'),
        batchId ? api.request<Batch[]>('/admin/settlements?' + new URLSearchParams({ batchId })) : [],
        invoiceId ? api.request<CommissionInvoice[]>('/admin/commission-invoices?' + new URLSearchParams({ invoiceId })) : [],
      ]);
      if (request !== loadSequence.current) return;
      setRows(batches);
      setVendors(directory.map(vendor => ({ ...vendor, bankVerificationStatus: vendor.vendorDocuments?.[0]?.currentStatus })));
      setHolds(activeHolds);
      setEvents(financialEvents.filter(event => ['BOOKING_CONFIRMED', 'VENDOR_ADJUSTMENT'].includes(event.type)));
      setLiabilities(cancellations.filter(row => !row.vendorSettlementResolved));
      setPayouts(payoutRecords); setPolicies(vendorPolicies); setConfig(configuration);
      setWalletLedger(ledger); setAgentBalances(agents); setRefundRows(refunds);
      setWalletCreditApprovals(approvals); setInvoices(invoiceRecords); setReadError('');
      setFocusedBatches(batchMatch);
      setFocusedInvoices(invoiceMatch);
    } catch (cause) { if (request === loadSequence.current) setReadError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (request === loadSequence.current) setLoading(false); }
  }
  useEffect(() => {
    setLoading(true);
    void load();
    return () => { loadSequence.current++; };
  }, [walletLedgerSearch, batchId, invoiceId]);
  useEffect(() => { const selected = policies.find((p) => p.vendorTenantId === vendorId); if (selected) setPolicy({ cycleMode: selected.cycleMode, eligibilityTrigger: selected.eligibilityTrigger, settlementDelayDays: String(selected.settlementDelayDays), weeklyDay: selected.weeklyDay == null ? '' : String(selected.weeklyDay), active: selected.active, reviewRequired: selected.reviewRequired }); }, [vendorId, policies]);
  useEffect(() => {
    if (loading || tab !== 'reconciliation' || !linkedCancellationId || openedLiability.current) return;
    const target = liabilities.find(row => row.cancellationId === linkedCancellationId);
    if (!target) return;
    openedLiability.current = true;
    setActiveLiability(target);
  }, [loading, tab, linkedCancellationId, liabilities]);
  useEffect(() => {
    const choices = vendors.find(vendor => vendor.id === vendorId)?.outlets ?? [];
    setOutlets(choices); setOutletId(id => choices.some(row => row.id === id) ? id : choices.length === 1 ? choices[0].id : ''); setPreview(null);
  }, [vendors, vendorId]);
  useEffect(() => {
    const choices = vendors.find(vendor => vendor.id === adjustment.vendorTenantId)?.outlets ?? [];
    setAdjustmentOutlets(choices); setAdjustmentOutletId(id => choices.some(row => row.id === id) ? id : '');
  }, [vendors, adjustment.vendorTenantId]);
  const selectedPolicy = policies.find(p => p.vendorTenantId === vendorId);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      window.dispatchEvent(new Event('voya:approvals-changed'));
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  function createHold() {
    const target = holdTarget.trim();
    if (!target || !holdReason.trim() || busy) return;
    const fields = { VENDOR: 'vendorTenantId', BOOKING: 'bookingReference', FINANCIAL_EVENT: 'financialEventId' } as const;
    setHoldNotice('');
    void run(async () => {
      await post('/admin/settlement-holds', { scope: holdScope, [fields[holdScope]]: target, reason: holdReason.trim() });
      setHoldReason('');
      setHoldTarget('');
      setHoldNotice('Settlement hold placed.');
    });
  }
  function resolveLiability(body: Record<string, string>) {
    if (!activeLiability || financeStaff || busy) return;
    void run(async () => {
      await post(`/admin/cancellations/${activeLiability.cancellationId}/vendor-settlement-resolution`, body);
      setActiveLiability(null);
      setLiabilityNotice('Vendor settlement adjustment recorded.');
    });
  }
  async function runPreview() { setBusy(true); setError(''); try { const result: any = await post('/admin/settlements/preview', { vendorTenantId: vendorId, outletId: outletId || undefined, currency }); setPreview(result); setSelectedSourceEventIds(new Set(result.eligibleLines.flatMap((line: any) => line.sourceEventIds))); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function createBatch() { if (!preview) return; await run(async () => { await post('/admin/settlements', { vendorTenantId: vendorId, outletId: outletId || undefined, currency, expectedPreviewFingerprint: preview.previewFingerprint, selectedSourceEventIds: [...selectedSourceEventIds] }); setPreview(null); }); }
  async function submitEvidence(body: Record<string, string>) {
    if (!activePayout || !payoutAction) return;
    const action = payoutAction === 'failure' ? 'record-failure' : 'reconcile';
    await run(async () => {
      await post('/admin/payouts/' + activePayout.id + '/' + action, body);
      setPayoutAction(null);
      setActivePayout(null);
    });
  }
  function reviewPayout(payout: Payout) {
    setError('');
    setPayoutId(payout.id);
  }
  function openPayoutEvidence(payout: Payout, action: Exclude<PayoutAction, null>) {
    setError('');
    setActivePayout(payout);
    setPayoutAction(action);
  }
  async function payoutReviewAction(payout: Payout, action: PayoutReviewAction, body: Record<string, string>) {
    const requestPath = '/admin/payout-release-requests/' + payout.releaseApproval?.id;
    const payoutPath = '/admin/payouts/' + payout.id;
    await run(async () => {
      if (action === 'handoff') {
        const handoff = await post<BankHandoffRow>(payoutPath + '/prepare-bank-handoff', {});
        downloadApprovedHandoff('voya-approved-bank-handoff.csv', [handoff]);
        return;
      }
      await post(action === 'approve' || action === 'reject' ? requestPath + '/' + action : payoutPath + '/' + action, body);
    });
  }
  const [refundFilter, filterRefunds] = useState('All');
  const [detailId, showDetail] = useState('');
  const detailRefund = refundRows.find(row => row.id === detailId);
  const canReconcile = canConfigure && !financeStaff && window.location.origin==='https://demo.dhisoft.in';
  const automatic = refundRows.filter(row => !!row.autoReason);
  const processing = automatic.filter(row => row.status === 'PENDING');
  const exceptions = automatic.filter(row => row.status === 'FAILED');
  const visibleRefunds = refundRows.filter(row => {
    switch (refundFilter) {
      case 'Automatic': return !!row.autoReason;
      case 'Manual review': return !row.autoReason && ['AWAITING_REVIEW','REJECTED'].includes(row.reviewState ?? '');
      case 'Processing': return !!row.autoReason && row.status === 'PENDING';
      case 'Failed': return row.status === 'FAILED';
      default: return true;
    }
  });
  useEffect(() => {
    if (tab !== 'refunds' || busy) return;
    let active = true;
    const refresh = () => {
      if (document.hidden) return;
      void api.request<PrototypeRefund[]>('/admin/refunds').then(data => {
        if (active && Array.isArray(data)) setRefundRows(data);
      }).catch(() => {});
    };
    const timer = window.setInterval(refresh, processing.length ? 5000 : 20000);
    window.addEventListener('focus', refresh);
    return () => {active=false;window.clearInterval(timer);window.removeEventListener('focus',refresh);};
  }, [tab, busy, processing.length]);
  const [activeRefund, setActiveRefund] = useState<PrototypeRefund | null>(null);
  const [refundReviewId, setRefundReviewId] = useState<string>();
  function openRefundEvidence(refund: PrototypeRefund) { setError(''); setActiveRefund(refund); }
  async function submitRefundEvidence(evidence: RefundEvidence) {
    if (!activeRefund || busy) return;
    await run(async () => {
      await post(`/admin/refunds/${activeRefund.id}/confirm`, evidence);
      setActiveRefund(null);
    });
  }
  async function decideWalletCredit(approval: WalletCreditApproval, decision: 'approve' | 'reject') { if (approval.canDecide === false) return; const reason = decision === 'reject' ? window.prompt(`Reason for rejecting ${approval.title}`)?.trim() : ''; if (decision === 'reject' && !reason) return; await run(() => post(`/admin/agent-wallet-credit-requests/${approval.id}/${decision}`, decision === 'reject' ? { reason } : {})); }
  async function createInvoiceDraft() { const selected = rows.find((row) => row.id === invoiceBatchId); if (!selected || selected.status !== 'RECONCILED' || commissionInvoiceBlockReason(selected)) return; await run(async () => { await post('/admin/commission-invoices', { settlementBatchId: invoiceBatchId }); setInvoiceBatchId(''); }); }
  async function issueInvoice(invoice: CommissionInvoice) {
    await run(async () => {
      await post(`/admin/commission-invoices/${invoice.id}/issue`, {});
      setInvoiceRevision(value => value + 1);
    });
  }
  if (loading) return <Loading />;
  if (readError) return <><ErrorBox error={readError} /><button className="btn" onClick={() => void load()}>Retry loading finance</button></>;
  const baseCurrency = config?.baseCurrency || 'INR';
  const vendorDirectory = new Map(vendors.map(vendor => [vendor.id, vendor]));
  const weeks = [...new Set(rows.map(payoutWeek).filter(Boolean))].sort().reverse();
  const listed = week ? rows.filter(row => payoutWeek(row) === week) : rows;
  const batchRows = batchId ? focusedBatches.filter(row => row.id === batchId) : listed;
  const listedPayouts = new Set(listed.map(row => row.payout?.id));
  const payoutsById = new Map(payouts.map(payout => [payout.id, payout]));
  const isTestBatch = (batch: Batch) => batch.hasTestPayments || batch.payout?.mockTransfer ||
    payoutsById.get(batch.payout?.id ?? '')?.hasTestPayments || payoutsById.get(batch.payout?.id ?? '')?.mockTransfer;
  const operatingBatches = listed.filter(batch => !isTestBatch(batch));
  const operatingWeeks = [...new Set(operatingBatches.map(payoutWeek).filter(Boolean))].sort().reverse();
  const visiblePayouts = batchRows.flatMap(batch => {
    const payout = payoutsById.get(batch.payout?.id ?? '');
    return payout && !isTestBatch(batch) ? [payout] : [];
  });
  const weekRows = (batches: Batch[], mode: PayoutWeekMode) => batches.map(batch =>
    weeklyReviewRow(batch, payoutsById.get(batch.payout?.id ?? ''), vendorDirectory.get(batch.vendorTenantId), mode));
  const approvalRows = weekRows(operatingBatches, 'approve').filter(row => !row.exclusion);
  const handoffRows = weekRows(operatingBatches, 'handoff').filter(row => !row.exclusion);
  function openWeekReview(mode: PayoutWeekMode) {
    const firstWeek = week || operatingWeeks.find(value => weekRows(operatingBatches.filter(batch => payoutWeek(batch) === value), mode)
      .some(row => !row.exclusion));
    if (!firstWeek) return;
    setError('');
    setWeekNotice('');
    setWeekReview({ mode, week: firstWeek });
  }
  function submitWeekReview(selection: PayoutWeekSelection) {
    const mode = weekReview?.mode;
    if (!mode || busy) return;
    void run(async () => {
      if (mode === 'approve') {
        const result = await post<{ approved: number }>('/admin/payout-weeks/approve', selection);
        setWeekNotice(`${result.approved} ${result.approved === 1 ? 'payout authorized' : 'payouts authorized'} for bank handoff.`);
      } else {
        const result = await post<{ weekStart: string; rows: BankHandoffRow[] }>('/admin/payout-weeks/prepare-bank-handoff', selection);
        downloadApprovedHandoff(`voya-approved-bank-handoff-${result.weekStart}.csv`, result.rows);
        setWeekNotice(`Approved handoff prepared for ${result.rows.length} ${result.rows.length === 1 ? 'payout' : 'payouts'}.`);
      }
      setWeekReview(undefined);
    });
  }
  const ready = operatingBatches.filter(batch => batch.status === 'READY_FOR_PAYOUT' && batch.payout?.status === 'READY_TO_RELEASE' &&
    payoutsById.get(batch.payout.id)?.bankVerifiedForRelease !== false &&
    Number(batch.netPayable) > 0 && hasBankEvidence(batch, vendorDirectory.get(batch.vendorTenantId)));
  const dueVendors = new Set(ready.map(row => row.vendorTenantId)).size;
  const openBatches = operatingBatches.filter(batch => ['READY_FOR_PAYOUT', 'PAYOUT_BLOCKED'].includes(batch.status));
  const activeHolds = holds.filter(hold => !hold.testPayment).length;
  const refundsPending = refundRows.filter(row => row.status === 'PENDING');
  const operatingRefunds = refundsPending.filter(row => !row.testData && !row.booking.mockPayment);
  const credit = creditAgingTotals(agentBalances);
  const activeAgents = agentBalances.filter(agent => agent.agentProfile?.verificationStatus === 'APPROVED');
  const awaitingApproval = payouts.filter(payout => payout.status === 'READY_TO_RELEASE' &&
    payout.canApproveRelease && payout.releaseApproval?.status === 'PENDING');
  const reviewable = awaitingApproval.filter(payout => (!week || listedPayouts.has(payout.id)) &&
    !payout.hasTestPayments && !payout.mockTransfer && !payout.releaseApproval?.authorization);
  const visibleInvoices = invoiceId ? focusedInvoices.filter(invoice => invoice.id === invoiceId) : invoices;
  const selectedPayout = payouts.find(payout => payout.id === payoutId);
  const bankPreviewRows = batchRows.flatMap(row => {
    if (row.status !== 'READY_FOR_PAYOUT' || row.payout?.status !== 'READY_TO_RELEASE' ||
      !(Number(row.netPayable) > 0) || isTestBatch(row)) return [];
    const payout = payoutsById.get(row.payout.id);
    const bank = payout?.beneficiarySnapshot;
    if (payout?.status !== 'READY_TO_RELEASE' || payout.bankVerifiedForRelease !== true ||
      !bank?.accountNumberMasked) return [];
    return [[row.publicCode || row.batchCode, vendorDirectory.get(row.vendorTenantId)?.name || row.vendorTenantId,
      row.currency, row.netPayable, bank.bankName || '', bank.accountNumberMasked]];
  });
  const heldBatch = batchRows.find(row => row.id === heldBatchId && row.heldLines?.length);
  const payoutRows = reviewScope === 'second-approval' ? awaitingApproval : reviewScope === 'existing-evidence' ? reviewable : payouts;
  function clearPayoutSelection() {
    if (!payoutId) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('payoutId');
    window.history.replaceState({}, '', url);
    setPayoutId(null);
  }
  function selectTab(next: Tab) {
    if(tab==='recoveries' && next!=='recoveries') void load();
    clearPayoutSelection();
    const url = new URL(window.location.href);
    for (const key of ['batchId', 'invoiceId', 'walletEntry', 'walletAgency']) url.searchParams.delete(key);
    if (reviewScope === 'second-approval') url.searchParams.delete('section');
    if (next === 'batch') url.searchParams.delete('tab');
    else url.searchParams.set('tab',next);
    if (url.search !== window.location.search) window.history.replaceState(window.history.state, '', url);
    setReviewScope(null);
    setBatchId(null);
    setInvoiceId(null);
    setWalletLedgerSearch('');
    setTab(next);
  }
  const visibleLiabilities = linkedCancellationId ? liabilities.filter(row => row.cancellationId === linkedCancellationId) : liabilities;
  const invoiceCandidates = rows.filter((row) => row.status === 'RECONCILED' && !row.commissionInvoice && !invoices.some((invoice) => invoice.settlementBatchId === row.id));
  const simulatedDraft = invoiceCandidates.find(row => row.id === invoiceBatchId)?.simulatedInvoiceEligible;
  const blockedInvoiceBatches = invoiceCandidates.filter((row) => commissionInvoiceBlockReason(row));
  return <div className="admin-finance">
    {canConfigure && <GatewaySettings/>}
    {error && !activeLiability && !payoutAction && !selectedPayout && !reasonAction && !weekReview && <ErrorBox error={reasonCopy[error] || error} />}
    {week && tab !== 'batch' && <p className="muted">Payout and hold totals for the week of {week}. <button className="btn small" onClick={() => setWeek('')}>Show all weeks</button></p>}
    <div className="kpi-row four" aria-label="Finance overview">
      <div className="kpi-card" data-attention={ready.length > 0}><span>Payout batch due</span><strong>{currencyTotals(ready, row => Number(row.netPayable), baseCurrency)}</strong><small>{dueVendors} {dueVendors === 1 ? 'vendor' : 'vendors'} with payouts due</small></div>
      <div className="kpi-card"><span>Held</span><strong>{currencyTotals(openBatches, row => Number(row.heldAmount ?? 0), baseCurrency)}</strong><small>{activeHolds} active holds · amounts on open batches</small></div>
      <div className="kpi-card"><span>Refunds pending</span><strong>{operatingRefunds.length}</strong><small>{currencyTotals(operatingRefunds, row => Number(row.amount), baseCurrency)}</small></div>
      <div className="kpi-card" data-attention={credit.overdueAccounts > 0 || credit.undatedAccounts > 0}><span>Agent credit overdue</span><strong>{credit.undatedAccounts && !credit.overdue ? 'Unknown' : money(credit.overdue)}</strong>
        {credit.overdueAccounts > 0 && <small>{credit.overdueAccounts} {credit.overdueAccounts === 1 ? 'agency' : 'agencies'} overdue</small>}
        {credit.undatedAccounts > 0 && <small>Due dates unavailable for balances at {credit.undatedAccounts} {credit.undatedAccounts === 1 ? 'agency' : 'agencies'}.</small>}</div>
    </div>
    <div className="admin-underlined-tabs" role="group" aria-label="Finance sections">{financeTabs.map(([value, label]) =>
      <button key={value} type="button" aria-pressed={tab === value} onClick={() => selectTab(value)}>
        {label}{value === 'refunds' && <> <span className="admin-tab-count">{refundsPending.length}</span></>}
      </button>)}</div>
    {tab==='recoveries' && demoGateway && <Recoveries admin configure={canConfigure} onSettlement={load}/>}
    {tab === 'batch' && <>
      {!batchId && <div className="admin-dashboard-tools"><label>Payout week <select value={week} onChange={event => setWeek(event.target.value)}>
        <option value="">All listed weeks</option>{weeks.map(start => <option key={start} value={start}>Week of {start}</option>)}</select></label></div>}
      {(!batchId || visiblePayouts.length > 0) && <AdminPayoutProgress payouts={visiblePayouts} />}
      <Panel title={batchId ? 'Selected payout batch' : 'Vendor payouts'} className="finance-batch-register"
        action={batchId && <a className="btn small" href={import.meta.env.BASE_URL + 'admin/settlements'}>Show all batches</a>}>
        <div className="table-wrap"><table>
          <thead><tr>
            <th scope="col">Payout ID</th><th scope="col">Vendor</th><th scope="col" className="right">Bookings</th>
            <th scope="col" className="right">Gross</th><th scope="col" className="right">Commission + GST</th>
            <th scope="col" className="right">TDS + TCS</th><th scope="col" className="right">Adjustments</th>
            <th scope="col" className="right">Held</th><th scope="col" className="right">Net payout</th><th scope="col">Bank</th>
          </tr></thead>
          <tbody>{batchRows.map(row => {
            const lines = row.lines || [];
            const gross = lines.reduce((sum, line) => sum + Number(line.grossBookingValue || 0), 0);
            const commissionAndGst = sumCompleteBookingComponents(lines, ['supplierCommission', 'gstOnCommissionAmount']);
            const tdsAndTcs = sumCompleteBookingComponents(lines, ['tds194OAmount', 'gstTcsAmount']);
            const adjustments = lines.reduce((sum, line) => sum + Number(line.adjustmentAmount || 0), 0);
            const bookings = new Set(lines.map(line => line.bookingId).filter(Boolean)).size;
            const vendor = vendorDirectory.get(row.vendorTenantId);
            const payout = payoutsById.get(row.payout?.id ?? '');
            const payoutReference = payout?.publicCode || row.payout?.publicCode || row.publicCode || row.payout?.id;
            const inactiveBank = payout?.status === 'READY_TO_RELEASE' && payout.bankVerifiedForRelease === false;
            const bank = batchBankDisplay(row, vendor, inactiveBank);
            const testBatch = isTestBatch(row);
            return <tr key={row.id}>
              <td className="mono">
                {payout && payoutReference ? <button type="button" className="link-button" aria-label={`Review payout ${payoutReference}`}
                  onClick={() => reviewPayout(payout)}>{payoutReference}</button> : payoutReference || 'Payout not created'}
                <small>{payout ? payoutStage(payout).replaceAll('_', ' ') : row.status.replaceAll('_', ' ').toLowerCase()}</small>
                {batchId && payout && <small>{row.publicCode || row.batchCode}</small>}
              </td>
              <td><b>{vendor?.name || row.vendorTenantId}</b>
                <small>{row.outlet?.name || outlets.find(outlet => outlet.id === row.outletId)?.name || (row.outletId ? 'Outlet settlement' : 'Legacy vendor scope')}</small></td>
              <td className="right">{bookings}</td><td className="right">{money(gross, row.currency)}</td>
              <td className="right" title="Uses recorded supplier commission and GST-on-commission amounts; no rate-based estimate.">
                {commissionAndGst === null ? '—' : `−${money(commissionAndGst, row.currency)}`}</td>
              <td className="right" title="Uses recorded TDS 194-O and GST TCS amounts; no rate-based estimate.">
                {tdsAndTcs === null ? '—' : `−${money(tdsAndTcs, row.currency)}`}</td>
              <td className="right">{money(adjustments, row.currency)}</td>
              <td className="right">{row.heldLines?.length ? <button type="button" className="link-button"
                aria-label={`Review holds for ${row.publicCode || row.batchCode}`} onClick={() => setHeldBatchId(row.id)}>
                {money(row.heldAmount || 0, row.currency)}
              </button> : money(row.heldAmount || 0, row.currency)}</td>
              <td className="right"><b>{money(row.netPayable, row.currency)}</b></td>
              <td>{testBatch && <Badge value="Test data batch" />}
                {(!testBatch || (row.outletId && !row.payout)) && <Badge value={bank.status} />}
                <small>{bank.details}</small>
                {inactiveBank && !testBatch && <small>Excluded until verified</small>}</td>
            </tr>;
          })}</tbody>
        </table>{!batchRows.length &&
          <div className="empty">{batchId ? 'This payout batch is unavailable.' : 'No vendor payouts prepared.'}</div>}</div>
      </Panel>
      {weekNotice && <p role="status" className="alert success">{weekNotice}</p>}
      <div className="row-actions finance-payout-actions">
        {!batchId && <>
          <button className="btn primary" type="button" onClick={() => { setWeekNotice(''); setPreparingWeek(true); }}>Prepare weekly payouts</button>
          <button className="btn primary" disabled={!approvalRows.length} onClick={() => openWeekReview('approve')}>Review as second approver ({approvalRows.length})</button>
          <button className="btn" disabled={!handoffRows.length} onClick={() => openWeekReview('handoff')}>Prepare approved handoff ({handoffRows.length})</button>
          {reviewable.length > 0 && <button className="btn" onClick={() => {
            setReviewScope('existing-evidence'); setTab('payouts'); if (reviewable.length === 1) reviewPayout(reviewable[0]);
          }}>Review existing bank evidence ({reviewable.length})</button>}
        </>}
        <button className="btn" disabled={!bankPreviewRows.length} onClick={() => downloadCsv('voya-bank-file-preview.csv', [
          ['Batch', 'Vendor', 'Currency', 'Net payout', 'Bank', 'Masked account'], ...bankPreviewRows,
        ])}>Preview bank file</button></div>
      <p className="muted">The preview uses the masked bank details recorded on ready, verified payouts in this register.</p></>}
    {tab === 'batch' && heldBatch && <BatchHoldBreakdown batch={heldBatch} vendor={vendorDirectory.get(heldBatch.vendorTenantId)}
      onClose={() => setHeldBatchId(undefined)} />}
    {preparingWeek && <AdminPayoutWeekPreparation onClose={result => {
      setPreparingWeek(false);
      if (result) {
        setWeek(result.weekStart);
        setWeekNotice(`${result.prepared} ${result.prepared === 1 ? 'payout sent' : 'payouts sent'} for second approval.`);
        window.dispatchEvent(new Event('voya:approvals-changed'));
        void load();
      }
    }} />}
    {weekReview && <AdminPayoutWeekReview mode={weekReview.mode}
      weeks={operatingWeeks} initialWeek={weekReview.week}
      rowsForWeek={value => weekRows(operatingBatches.filter(batch => payoutWeek(batch) === value), weekReview.mode)}
      busy={busy} error={reasonCopy[error] || error}
      onClose={() => { setWeekReview(undefined); if (error) void load(); }} onSubmit={submitWeekReview} />}
    {tab === 'wallets' && (walletLedgerSearch ? <WalletEntries rows={walletLedger} focused /> : <><Panel title="Agent wallets"><div className="table-wrap"><table><thead><tr><th>Agent</th><th>Wallet</th><th>Credit used / limit</th><th>Overdue</th></tr></thead><tbody>
      {activeAgents.map(agent => { const profile = agent.agentCommercialProfile; const used = Number(profile?.creditOutstanding ?? 0); return <tr key={agent.id}>
        <td>{agent.agentProfile?.legalBusinessName || agent.name}</td><td>{money(profile?.walletBalance ?? 0)}</td>
        <td>{Number(profile?.creditLimit) || used ? `${money(used)} / ${money(profile?.creditLimit ?? 0)}` : 'Wallet only'}</td>
        <td><OverdueAgentCredit aging={agent.creditAging} outstanding={used} includeStatement evidence={agent.creditStatementEvidence} /></td></tr>; })}
    </tbody></table>{!activeAgents.length && <p className="empty">No active agencies.</p>}</div></Panel>
    <AdminAgentCreditStatements agencies={agentBalances} currentUserId={currentUserId}
      initialAgencyId={new URLSearchParams(window.location.search).get('creditAgency') ?? ''}
      refreshAccounts={async () => setAgentBalances(await api.request<FinanceAgent[]>('/admin/agents'))} />
    <Panel title="Wallet credits awaiting approval"><p className="muted">Credits are requested by an Admin and post to the agent wallet only after a different Admin approves them. Decisions are recorded in the audit log.</p><div className="table-wrap"><table><thead><tr><th>Agent</th><th>Request ID</th><th>Requested by</th><th>Method</th><th>Reference</th><th>Reason</th><th className="right">Amount</th><th>Requested</th><th></th></tr></thead><tbody>{walletCreditApprovals.map((approval) => <tr key={approval.id}><td>{approval.ownerName || '—'}</td><td className="mono">{approval.publicCode || approval.id}</td><td>{approval.requesterName || '—'}</td><td>{(approval.paymentMethod || 'MANUAL').replaceAll('_', ' ')}</td><td className="mono">{approval.reference || '—'}</td><td>{approval.requestReason || '—'}</td><td className="right">{money(approval.amount, approval.currency || 'INR')}</td><td>{new Date(approval.updatedAt).toLocaleString()}</td><td className="right"><button className="btn small primary" disabled={busy || financeStaff || approval.canDecide === false} title={approval.canDecide === false ? 'The requester cannot approve their own credit.' : undefined} onClick={() => void decideWalletCredit(approval, 'approve')}>Verify &amp; credit</button> <button className="btn small" disabled={busy || financeStaff || approval.canDecide === false} onClick={() => void decideWalletCredit(approval, 'reject')}>Reject</button></td></tr>)}</tbody></table>{!walletCreditApprovals.length && <div className="empty">No wallet credits waiting for approval.</div>}</div></Panel>
    <WalletEntries rows={walletLedger} focused={false} /></>)}
    {tab === 'refunds' && <Panel title="Refunds"
      action={onOpenRefunds && <button className="btn small" onClick={onOpenRefunds}>Customer cancellation review</button>}>
      {(automatic.length > 0 || canReconcile) && <div className="booking-pay">
        <div className="bp-row" aria-label="Automatic refund totals">
          <strong>Test payments · Automatically refunded {money(automatic.filter(r=>r.status==='CONFIRMED').reduce((n,r)=>n+Number(r.amount),0),'INR')}</strong>
          <span>Processing {processing.length}</span><span>Needs attention {exceptions.length}</span>
        </div>
        <div className="bp-row" role="group" aria-label="Filter refunds">
          {['All','Automatic','Manual review','Processing','Failed',...(canReconcile?['Historical refunds']:[])].map(filter=>
            <button key={filter} className="btn small" aria-pressed={filter===refundFilter} onClick={()=>{filterRefunds(filter);showDetail('');}}>{filter}</button>)}
        </div>
      </div>}
      {refundFilter==='Historical refunds' && canReconcile ? <HistoricalWeatherRefunds onQueued={id=>{
        filterRefunds('Automatic');
        showDetail(id);
        void load();
      }}/> : <>
      {detailRefund?.autoReason && <section className="booking-pay" aria-label="Automatic refund details">
        <div className="bp-row"><strong>{detailRefund.publicCode} · {detailRefund.booking.publicCode || detailRefund.booking.bookingCode}</strong>
        <button className="btn small" onClick={()=>showDetail('')}>Close details</button></div>
        {['QA_CUSTOMER_PARTIAL','CUSTOMER_PARTIAL'].includes(detailRefund.autoReason) ?
          <p>Customer cancellation · Partial refund {money(detailRefund.amount,detailRefund.currency)} · Charge retained {money(detailRefund.cancellation.cancellationCharge ?? 0,detailRefund.currency)}</p> :
        <p>{detailRefund.autoReason==='CUSTOMER_FULL' ? 'Customer cancellation' : ['QA_WEATHER_FULL','WEATHER_FULL'].includes(detailRefund.autoReason) ? 'Vendor weather cancellation' :
          detailRefund.autoReason === 'WEATHER_REFUND_CHOSEN' ? 'Guest chose a weather refund' :
          detailRefund.autoReason === 'VENDOR_REJECTED' ? 'Vendor rejected' : 'Confirmation expired'} · Full refund to original payment · {money(detailRefund.amount,detailRefund.currency)}</p>}
        {detailRefund.cancellation.vendorSettlementResolution &&
          <p>Final vendor payable {money(detailRefund.cancellation.vendorSettlementResolution.finalVendorPayable ?? 0,detailRefund.currency)} · {detailRefund.cancellation.vendorSettlementResolution.reference?.includes('_RECOVERY:')
            ? detailRefund.vendorRecovery ? refundVendorRecoveryLabel(detailRefund) : 'Recovery due on prior payout' : ['QA_CUSTOMER_PARTIAL','CUSTOMER_PARTIAL'].includes(detailRefund.autoReason)
            ? 'Proportional vendor share' : 'Vendor entitlement reversed'}</p>}
        {detailRefund.historicalSimulation && <p>Historical simulation · Synthetic capture and refund only. No real money moved.</p>}
        <p>Gateway attempts {detailRefund.autoAttempts} · {detailRefund.externalReference || detailRefund.failureReason || 'Awaiting processing'}</p>
        {detailRefund.nextAttemptAt && <p>Next attempt {new Date(detailRefund.nextAttemptAt).toLocaleString('en-IN')}</p>}
        {detailRefund.status==='FAILED' && <button className="btn small" disabled={busy}
          onClick={()=>void run(()=>post('/admin/refunds/'+detailRefund.id+'/retry',{}))}>Retry automatic refund</button>}
      </section>}
      <div className="table-wrap"><table><thead><tr><th>Refund reference</th><th>Booking</th><th>Reason</th>
        <th className="right">Refund</th><th>Refund paid by</th><th>Recorded vendor recovery</th><th>Action</th></tr></thead>
        <tbody>{visibleRefunds.map(refund => {
          const needsReview = refund.reviewState === 'AWAITING_REVIEW' || refund.reviewState === 'REJECTED';
          const paymentLabel = refundPaymentLabel(refund);
          const failedRefundQuery = new URLSearchParams({ refundId: refund.id, tab: 'failed' });
          if (refund.booking.id) failedRefundQuery.set('bookingId', refund.booking.id);
          return <tr key={refund.id}>
            <td className="mono">{refund.publicCode || refund.id}</td>
            <td className="mono">{refund.booking.publicCode || refund.booking.bookingCode}
              {paymentLabel && <div><small>{paymentLabel}</small></div>}</td>
            <td>{refund.cancellation.reason}</td><td className="right">{money(refund.amount, refund.currency)}</td>
            <td>{refundFunderLabel(refund)}</td>
            <td>{refundVendorRecoveryLabel(refund)}</td>
            <td className="right">{refund.reviewState && <small>{refundReviewLabel(refund.reviewState)}</small>}
              {refund.autoReason ? <><Badge value={refund.status==='PENDING' ? 'PROCESSING' : refund.status}/>
              <button className="btn small" onClick={()=>showDetail(refund.id)}>View details</button></> :
              needsReview ? <button className="btn small primary" disabled={busy} onClick={() => setRefundReviewId(refund.id)}>Review refund</button> :
              refund.status === 'PENDING' ?
              <button className="btn small primary" disabled={busy} onClick={() => openRefundEvidence(refund)}>Record completion</button> :
              <><Badge value={refund.status} />{refund.externalReference && <small>{refund.externalReference}</small>}
                {refund.status === 'FAILED' && <a className="btn small" href={import.meta.env.BASE_URL + 'admin/refunds?' + failedRefundQuery}>Open failed refund</a>}
                {canRecordRefundFunder(refund) && <button className="btn small" disabled={busy} onClick={() => openRefundEvidence(refund)}>Record funder</button>}</>}
            </td>
          </tr>;
        })}</tbody></table>{!visibleRefunds.length && <div className="empty">No refunds recorded.</div>}</div>
      </>}
    </Panel>}
    {tab === 'invoices' && <>
      {!invoiceId && <FinanceTaxReports invoiceRevision={invoiceRevision} />}
      <Panel title={invoiceId ? 'Selected commission invoice' : 'Commission invoices'}
        action={invoiceId && <a className="btn small" href={import.meta.env.BASE_URL + 'admin/settlements?tab=invoices'}>Show all invoices</a>}>
        {!invoiceId && <>
          <p className="muted">Drafts use commission and GST amounts stored on the reconciled settlement batch. Issuing a draft requires a second Admin. Each invoice is linked to one batch and keeps a vendor and source-line snapshot.</p>
          <div className="form-grid three">
            <Field label="Reconciled settlement batch">
              <select value={invoiceBatchId} onChange={event => setInvoiceBatchId(event.target.value)}>
                <option value="">Select batch</option>
                {invoiceCandidates.filter(row => !commissionInvoiceBlockReason(row)).map(row => <option key={row.id} value={row.id}>
                  {row.publicCode || row.batchCode} · {vendorDirectory.get(row.vendorTenantId)?.name || row.vendorTenantId} · {money(row.netPayable, row.currency)}{row.simulatedInvoiceEligible && ' · Simulated (demo only)'}
                </option>)}
              </select>
            </Field>
            <button className="btn primary" disabled={!invoiceBatchId || busy} onClick={() => void createInvoiceDraft()}>{simulatedDraft ? 'Create simulated draft' : 'Create draft invoice'}</button>
          </div>
          {blockedInvoiceBatches.length > 0 && <div className="table-wrap">
            <table aria-label="Commission invoice eligibility">
              <thead><tr><th>Payout / batch</th><th>Vendor</th><th>Why an invoice is not available</th></tr></thead>
              <tbody>{blockedInvoiceBatches.map(row => <tr key={row.id}>
                <td className="mono">{row.payout?.publicCode || row.publicCode || row.batchCode}
                  <div className="muted">{row.publicCode || row.batchCode}</div></td>
                <td>{vendorDirectory.get(row.vendorTenantId)?.name || row.vendorTenantId}</td>
                <td>{commissionInvoiceBlockReason(row)}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        </>}
        <div className="table-wrap"><table>
          <thead><tr><th>Invoice ID</th><th>Vendor</th><th>Batch</th><th>Supplier GSTIN</th>
            <th className="right">Commission</th><th className="right">GST on commission</th>
            <th className="right">Total</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>{visibleInvoices.map(invoice => <tr key={invoice.id}>
            <td className="mono">{invoice.invoiceNumber}<small>FY {invoice.financialYear}</small>
              <button className="btn small" aria-label={`Copy ${invoice.invoiceNumber}`}
                onClick={() => void navigator.clipboard.writeText(invoice.invoiceNumber)}>Copy ID</button></td>
            <td>{invoice.vendorLegalName}</td>
            <td className="mono">{rows.find(row => row.id === invoice.settlementBatchId)?.publicCode || invoice.batchCode || invoice.settlementBatchId}</td>
            <td className="mono">{invoice.vendorGstin || '—'}</td>
            <td className="right">{money(invoice.commissionSubtotal, invoice.currency)}</td>
            <td className="right">{money(invoice.gstOnCommissionAmount, invoice.currency)}</td>
            <td className="right"><b>{money(invoice.totalAmount, invoice.currency)}</b></td>
            <td><Badge value={invoice.status} />{invoice.simulated ? <small>Simulated · Not a tax invoice</small> : invoice.testPayment && <small>Test payment</small>}</td>
            <td>{invoice.status === 'DRAFT' && (invoice.simulated ? invoice.canIssueSimulation : !invoice.testPayment) && <button className="btn small primary"
              disabled={busy || !currentUserId || currentUserId === invoice.createdById}
              title={currentUserId === invoice.createdById ? 'The draft creator cannot issue their own invoice.' : undefined}
              onClick={() => void issueInvoice(invoice)}>{invoice.simulated ? 'Issue simulated invoice' : 'Issue'}</button>}</td>
          </tr>)}</tbody>
        </table>{!visibleInvoices.length && <div className="empty">{invoiceId ? 'This commission invoice is unavailable.' : 'No commission invoices recorded.'}</div>}</div>
      </Panel>
    </>}
    {tab === 'banks' && !financeStaff && <AdminBankReviews />}
    {tab === 'adjustments' && <Panel title="Adjustment outlet scope"><Field label="Adjustment outlet"><select value={adjustmentOutletId} onChange={(e) => setAdjustmentOutletId(e.target.value)}><option value="">Vendor-wide (default outlet settlement)</option>{adjustmentOutlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}</select></Field></Panel>}
    {tab === 'reconciliation' && <AdminStatementReconciliation />}
    {tab === 'reconciliation' && <Panel title="Settlement outlet"><div className="form-grid two"><Field label="Vendor"><select aria-label="Settlement vendor" value={vendorId} onChange={(e) => setVendorId(e.target.value)}><option value="">Select vendor</option>{vendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}</select></Field><Field label="Outlet"><select aria-label="Settlement outlet" value={outletId} onChange={(e) => { setOutletId(e.target.value); setPreview(null); }}><option value="">Select outlet</option>{outlets.map((outlet) => <option key={outlet.id} value={outlet.id}>{outlet.name}{outlet.status === 'INACTIVE' ? ' (inactive)' : ''}</option>)}</select></Field></div></Panel>}
    {tab === 'reconciliation' && <Panel title="Reconciliation workspace"><p className="muted">Select a vendor and currency to preview eligible bookings, adjustments and holds before preparing a batch.</p><div className="form-grid three"><Field label="Vendor"><select value={vendorId} onChange={(e) => { setVendorId(e.target.value); setAdjustment((a) => ({ ...a, vendorTenantId: e.target.value })); }}><option value="">Select vendor</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field><Field label="Currency"><input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} /></Field><button className="btn primary" disabled={!vendorId || currency.length !== 3 || busy} onClick={() => void runPreview()}>Preview settlement</button></div>{preview && <><div className="rate-card"><b>Eligible lines · {money(preview.totals.netPayable, preview.currency)}</b><p className="muted">Fingerprint: <span className="mono">{preview.previewFingerprint}</span>. Select complete lines to include in the batch.</p><div className="table-wrap"><table><thead><tr><th>Select</th><th>Booking / line</th><th>Base</th><th>Adjustments</th><th>Net</th></tr></thead><tbody>{preview.eligibleLines.map((line: any) => { const checked = line.sourceEventIds.every((id: string) => selectedSourceEventIds.has(id)); return <tr key={line.sourceEventIds.join('-')}><td><input type="checkbox" aria-label={`Include ${line.bookingPublicCode || line.bookingId || 'standalone adjustment'}`} checked={checked} onChange={() => setSelectedSourceEventIds((current) => { const next = new Set(current); line.sourceEventIds.forEach((id: string) => checked ? next.delete(id) : next.add(id)); return next; })} /></td><td>{line.bookingPublicCode || line.bookingId || 'Standalone adjustment'}<br /><small>{line.lineType} · {line.sourceEventIds.length} source event(s)</small></td><td>{money(line.vendorPayableBase, preview.currency)}</td><td>{money(line.adjustmentAmount, preview.currency)}</td><td>{money(line.netVendorPayable, preview.currency)}</td></tr>; })}</tbody></table></div><button className="btn accent" disabled={busy || !preview.eligible || !selectedSourceEventIds.size} onClick={() => void createBatch()}>Create selected settlement batch</button></div><div className="rate-card"><b>Blocked and excluded</b>{preview.blocked.length ? <ul>{preview.blocked.map((b: any) => <li key={b.eventId}>{b.bookingPublicCode || b.bookingId || b.eventId}: {b.reasonCodes.map(humanReason).join('; ')}</li>)}</ul> : <p className="muted">No blocked rows.</p>}</div>{preview.alreadyAllocated?.length > 0 && <div className="rate-card"><b>Already included in a settlement</b><p className="muted">These source events cannot be settled again.</p><ul>{preview.alreadyAllocated.map((line: any) => <li key={line.eventId}>{line.bookingPublicCode || line.bookingId || line.eventId}</li>)}</ul></div>}</>}</Panel>}
    {tab === 'reconciliation' && <Panel title="Cancellation vendor settlements">
      {liabilityNotice && <p role="status" className="alert success">{liabilityNotice}</p>}
      {linkedCancellationId && <a className="btn small" href={import.meta.env.BASE_URL + 'admin/settlements?tab=reconciliation'}>Show all vendor settlements</a>}
      {visibleLiabilities.length ? <div className="table-wrap"><table aria-label="Vendor settlement adjustments">
        <thead><tr><th scope="col">Booking</th><th scope="col">Vendor</th><th scope="col">Original payable</th><th scope="col">Action</th></tr></thead>
        <tbody>{visibleLiabilities.map(liability => {
          const booking = liability.publicCode || liability.bookingCode;
          return <tr key={liability.cancellationId}>
            <td>{booking}</td>
            <td>{liability.vendor?.name || '—'}</td>
            <td>{liability.vendorPayable == null ? 'Unavailable' : money(liability.vendorPayable, liability.currency)}</td>
            <td><button type="button" className="btn small" aria-label={financeStaff ? `Review vendor settlement for ${booking}` : undefined}
              onClick={() => { setError(''); setLiabilityNotice(''); setActiveLiability(liability); }}>
              {financeStaff ? 'Review' : 'Resolve Vendor liability'}
            </button></td>
          </tr>;
        })}</tbody>
      </table></div> : !liabilityNotice && <p className="muted">{linkedCancellationId
        ? 'This cancellation has no open vendor settlement adjustment.'
        : 'No vendor settlement adjustments are pending.'}</p>}
    </Panel>}
    {tab === 'batches' && <Panel title="Settlement batches"><div className="table-wrap"><table><thead><tr><th>Batch</th><th>Vendor</th><th>Net payable</th><th>Lines</th><th>Status</th><th>Action</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td className="mono">{r.publicCode || r.batchCode}<small>{r.publicCode ? r.batchCode : ''}</small></td><td>{vendors.find((v) => v.id === r.vendorTenantId)?.name || r.vendorTenantId.slice(0, 8)}</td><td>{money(r.netPayable, r.currency)}</td><td>{r.lineCount}</td><td><Badge value={r.status} /></td><td>{r.status === 'PAYOUT_BLOCKED' && !r.hasTestPayments && <button className="btn small" disabled={busy} onClick={() => void run(() => post(`/admin/settlements/${r.id}/re-evaluate-payout-readiness`, {}))}>Re-evaluate payout readiness</button>}</td></tr>)}</tbody></table></div></Panel>}
    {tab === 'payouts' && <Panel title={reviewScope ? 'Waiting for your approval' : 'Payouts'}
      action={reviewScope && <button type="button" className="btn small" onClick={() => selectTab('payouts')}>Show all payouts</button>}>
      <div className="table-wrap"><table>
        <thead><tr><th>Payout ID</th><th>Vendor</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{payoutRows.map(payout => <tr className="payout-release-row" key={payout.id}>
          <td className="mono">{payout.publicCode || payout.id.slice(0, 8)}
            <small>{payout.publicBatchCode || payout.settlementBatch?.batchCode || ''}</small></td>
          <td>{vendorDirectory.get(payout.tenantId)?.name || '—'}</td>
          <td>{money(payout.amount, payout.currency)}
            {Number(payout.heldAmount || 0) > 0 && <small>Held {money(payout.heldAmount ?? 0, payout.currency)}</small>}</td>
          <td><Badge value={payoutStage(payout)} />
            {payout.failureReason && <p className="payout-failure-note">{payout.failureReason}</p>}
            <PayoutAttemptHistory attempts={payout.attempts} /></td>
          <td><div className="row-actions">
            <button type="button" className="btn small" aria-label={'Review payout ' + (payout.publicCode || payout.id)}
              onClick={() => reviewPayout(payout)}>Review</button>
            {payout.canManagePayouts && payout.status === 'READY_TO_RELEASE' && <button className="btn small" disabled={busy}
              onClick={() => openPayoutEvidence(payout, 'failure')}>Record failure</button>}
            {payout.canManagePayouts && payout.status === 'RELEASE_FAILED' && <button className="btn small" disabled={busy}
              onClick={() => void run(() => post('/admin/payouts/' + payout.id + '/retry', {}))}>Retry</button>}
            {payout.canManagePayouts && ['RELEASED', 'RECONCILIATION_REQUIRED'].includes(payout.status) && <button className="btn small"
              onClick={() => openPayoutEvidence(payout, 'reconcile')}>Reconcile</button>}
          </div></td>
        </tr>)}</tbody>
      </table></div>
      {!payoutRows.length && <p className="empty">No payouts in this view.</p>}
      {payoutId && !selectedPayout && <p className="empty">This payout is unavailable. <button className="btn small" onClick={clearPayoutSelection}>Dismiss</button></p>}
    </Panel>}
    {(tab === 'payouts' || tab === 'batch') && selectedPayout && !payoutAction && <AdminPayoutReview key={selectedPayout.id} payout={selectedPayout}
      vendorName={vendorDirectory.get(selectedPayout.tenantId)?.name} busy={busy} error={reasonCopy[error] || error}
      onClose={() => { clearPayoutSelection(); setError(''); }}
      onReconcile={() => openPayoutEvidence(selectedPayout, 'reconcile')}
      onAction={(action, body) => void payoutReviewAction(selectedPayout, action, body)} />}
    {tab === 'holds' && <Panel title="Settlement holds" className="finance-holds">
      <form className="form-grid four" onSubmit={event => { event.preventDefault(); createHold(); }}>
        <Field label="Scope"><select value={holdScope} onChange={event => {
          setHoldScope(event.target.value as HoldScope);
          setHoldTarget('');
          setHoldNotice('');
          setError('');
        }}>
          <option value="VENDOR">Vendor</option><option value="BOOKING">Booking</option><option value="FINANCIAL_EVENT">Financial event</option>
        </select></Field>
        {holdScope === 'VENDOR' ? <Field label="Vendor"><select value={holdTarget} onChange={event => setHoldTarget(event.target.value)}>
          <option value="">Select vendor</option>{vendors.map(vendor => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
        </select></Field> : <Field label={holdScope === 'BOOKING' ? 'Booking reference' : 'Financial event ID'}>
          <input required value={holdTarget} onChange={event => setHoldTarget(event.target.value)}
            placeholder={holdScope === 'BOOKING' ? 'Reference from Bookings' : 'Enter financial event ID'} />
        </Field>}
        <Field label="Reason"><input required value={holdReason} onChange={event => setHoldReason(event.target.value)} /></Field>
        <button className="btn primary" type="submit" disabled={!holdTarget.trim() || !holdReason.trim() || busy}>Create hold</button>
      </form>
      {holdNotice && <p role="status" className="alert success">{holdNotice}</p>}
      {holds.length === 0 ? <p className="empty">No active settlement holds.</p> : <>
        <p className="muted">Amounts cover open batches. A booking can be covered by more than one hold.</p>
        <div className="table-wrap"><table>
          <thead><tr><th>Vendor and target</th><th>Reason</th><th>Placed by</th><th className="right">Held on open batches</th><th>Action</th></tr></thead>
          <tbody>{holds.map(hold => <tr key={hold.id}>
            <td><b>{hold.vendorName}</b>
              {hold.booking && <small><a href={import.meta.env.BASE_URL + 'admin/bookings?' + new URLSearchParams({ bookingId: hold.booking.id })}>{hold.booking.reference}</a></small>}
              {hold.testPayment && <small>Test data</small>}
              {hold.scope === 'VENDOR' && <small>Vendor hold</small>}
              {hold.scope === 'FINANCIAL_EVENT' && <small>{hold.eventLabel || 'Financial event'}</small>}
            </td>
            <td>{hold.reason}{hold.reference && <small>{hold.reference}</small>}</td>
            <td>{hold.createdByName || 'Unavailable'}</td>
            <td className="right">{hold.openBatchAmounts?.map(({ amount, currency }) => money(amount, currency)).join(' · ') || '—'}</td>
            <td><button className="btn small" disabled={busy} onClick={() => {
              setHoldNotice('');
              setError('');
              setReasonAction({ path: '/admin/settlement-holds/' + encodeURIComponent(hold.id) + '/release',
                title: 'Release settlement hold',
                message: 'Hold reason: ' + hold.reason + ' Releasing this hold restores eligible amounts. Other active holds still apply.',
                confirmLabel: 'Release hold' });
            }}>Release</button></td>
          </tr>)}</tbody>
        </table></div>
      </>}
    </Panel>}
    {tab === 'adjustments' && <Panel title="Vendor adjustment"><p className="muted">Enter a signed amount: credit is positive, debit is negative. Adjustment creation and its audit record commit atomically.</p><div className="form-grid three"><Field label="Vendor"><select value={adjustment.vendorTenantId} onChange={(e) => setAdjustment({ ...adjustment, vendorTenantId: e.target.value })}><option value="">Select vendor</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field><Field label="Optional booking ID"><input value={adjustment.bookingId} onChange={(e) => setAdjustment({ ...adjustment, bookingId: e.target.value })} /></Field><Field label="Signed amount"><input inputMode="decimal" value={adjustment.signedAmount} onChange={(e) => setAdjustment({ ...adjustment, signedAmount: e.target.value })} /></Field><Field label="Currency"><input value={adjustment.currency} maxLength={3} onChange={(e) => setAdjustment({ ...adjustment, currency: e.target.value.toUpperCase() })} /></Field><Field label="Reason"><input value={adjustment.reason} onChange={(e) => setAdjustment({ ...adjustment, reason: e.target.value })} /></Field><Field label="Reference"><input value={adjustment.reference} onChange={(e) => setAdjustment({ ...adjustment, reference: e.target.value })} /></Field></div><button className="btn primary" disabled={!adjustment.vendorTenantId || !adjustment.reason.trim() || !adjustment.reference.trim() || busy} onClick={() => void run(async () => { await post('/admin/financial-events/vendor-adjustment', { ...adjustment, outletId: adjustmentOutletId || undefined, bookingId: adjustment.bookingId || undefined }); setAdjustment({ ...adjustment, reason: '', reference: '' }); })}>Post signed adjustment</button><div>{events.slice(0, 20).map((e) => <div className="rate-meta" key={e.id}><span>{e.type} · {e.reason || '—'} · {e.reference || '—'}</span><strong>{money(e.vendorAmount || e.amount || 0, e.currency)}</strong></div>)}</div></Panel>}
    {tab === 'policies' && <Panel title="Vendor settlement policy"><div className="form-grid four"><Field label="Vendor"><select value={vendorId} onChange={(e) => setVendorId(e.target.value)}><option value="">Select vendor</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field><Field label="Cycle mode"><select value={policy.cycleMode} onChange={(e) => setPolicy({ ...policy, cycleMode: e.target.value })}>{Object.entries(cycleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><small>Policy/configuration only; automatic scheduling is not implemented.</small></Field><Field label="Eligibility trigger"><select value={policy.eligibilityTrigger} onChange={(e) => setPolicy({ ...policy, eligibilityTrigger: e.target.value })}><option>BOOKING_CONFIRMED</option><option>SERVICE_REDEEMED</option><option>SERVICE_COMPLETED</option></select></Field><Field label="Delay days"><input type="number" min="0" value={policy.settlementDelayDays} onChange={(e) => setPolicy({ ...policy, settlementDelayDays: e.target.value })} /></Field>{policy.cycleMode === 'WEEKLY' && <Field label="Weekly day (0–6)"><input type="number" min="0" max="6" value={policy.weeklyDay} onChange={(e) => setPolicy({ ...policy, weeklyDay: e.target.value })} /></Field>}<Field label="Active"><input type="checkbox" checked={policy.active} onChange={(e) => setPolicy({ ...policy, active: e.target.checked, reviewRequired: e.target.checked ? false : policy.reviewRequired })} /></Field></div><p className="muted">{cycleLabels[policy.cycleMode]} mode is stored policy data. It does not schedule or execute payouts.</p><button className="btn primary" disabled={!vendorId || busy} onClick={() => void run(() => post(`/admin/vendor-settlement-policies/${vendorId}`, { ...policy, settlementDelayDays: Number(policy.settlementDelayDays), weeklyDay: policy.cycleMode === 'WEEKLY' ? Number(policy.weeklyDay) : undefined, expectedVersion: selectedPolicy?.version }))}>Save policy</button>{selectedPolicy && <p className="muted">Current version {selectedPolicy.version} · {selectedPolicy.active ? 'Active' : 'Inactive'} · {selectedPolicy.reviewRequired ? 'Review required' : 'Reviewed'}</p>}</Panel>}
    {tab === 'configuration' && config && <Panel title="Finance configuration">
      <p className={config.paymentCollectionMode === 'UNCONFIGURED' ? 'alert error' : 'muted'}>{collectionCopy[config.paymentCollectionMode]}</p>
      <div className="form-grid two">
        <Field label="Payment collection mode"><select disabled={!canConfigure} value={config.paymentCollectionMode} onChange={(e) => setConfig({ ...config, paymentCollectionMode: e.target.value })}>{['UNCONFIGURED', 'VOYA_COLLECTS', 'AGENT_COLLECTS', 'VENDOR_COLLECTS', 'EXTERNAL'].map((mode) => <option key={mode}>{mode}</option>)}</select></Field>
        <Field label="Base currency"><input disabled={!canConfigure} maxLength={3} value={config.baseCurrency} onChange={(e) => setConfig({ ...config, baseCurrency: e.target.value.toUpperCase() })} /></Field>
      </div>
      <h4>Tax settings</h4>
      <p className="muted">Configured GST on commission, TDS, and GST TCS rates are snapshotted with a booking’s confirmed financial event. Settlement previews use those recorded amounts, so later rate changes do not alter historical bookings.</p>
      <div className="form-grid three">
        <Field label="GST on commission (%)"><input disabled={!canConfigure} type="number" min="0" max="100" step="0.0001" value={config.gstOnCommissionPercent ?? ''} onChange={(e) => setConfig({ ...config, gstOnCommissionPercent: e.target.value })} placeholder="Not configured" /></Field>
        <Field label="TDS 194-O (%)"><input disabled={!canConfigure} type="number" min="0" max="100" step="0.0001" value={config.tds194OPercent ?? ''} onChange={(e) => setConfig({ ...config, tds194OPercent: e.target.value })} placeholder="Not configured" /></Field>
        <Field label="GST TCS (%)"><input disabled={!canConfigure} type="number" min="0" max="100" step="0.0001" value={config.gstTcsPercent ?? ''} onChange={(e) => setConfig({ ...config, gstTcsPercent: e.target.value })} placeholder="Not configured" /></Field>
      </div>
      {canConfigure ? <button className="btn primary" disabled={busy} onClick={() => void run(() => post('/admin/finance/configuration', { paymentCollectionMode: config.paymentCollectionMode, baseCurrency: config.baseCurrency, gstOnCommissionPercent: config.gstOnCommissionPercent === '' ? null : config.gstOnCommissionPercent, tds194OPercent: config.tds194OPercent === '' ? null : config.tds194OPercent, gstTcsPercent: config.gstTcsPercent === '' ? null : config.gstTcsPercent, expectedVersion: config.version }))}>Save configuration</button> : <p className="muted">A Super Admin manages finance configuration.</p>}
    </Panel>}
    {reasonAction && <FinanceReasonDialog action={reasonAction} busy={busy} error={error} onClose={() => { setReasonAction(null); setError(''); }} onSubmit={(reason) => void run(async () => { await post(reasonAction.path, { reason }); setReasonAction(null); setHoldNotice('Settlement hold released.'); })} />}
    <p className="muted admin-finance-operations-label">Settlement operations</p><div className="toolbar"><div className="chips">
      {tabs.filter(([value]) => !financeStaff || !['banks', 'policies', 'adjustments'].includes(value)).map(([value, label]) => <button key={value} className={`chip ${tab === value ? 'active' : ''}`} aria-pressed={tab === value} onClick={() => selectTab(value)}>{label}</button>)}
      {demoGateway && <button className={`chip ${tab === 'recoveries' ? 'active' : ''}`} aria-pressed={tab === 'recoveries'} onClick={() => selectTab('recoveries')}>Vendor recoveries</button>}
    </div></div>
    {activeRefund && <AdminRefundCompletion key={activeRefund.id} refund={activeRefund} busy={busy} error={error}
      onClose={() => { setActiveRefund(null); setError(''); }} onSubmit={evidence => void submitRefundEvidence(evidence)} />}
    {refundReviewId && <AdminRefundReview key={refundReviewId} refundId={refundReviewId} onClose={() => setRefundReviewId(undefined)}
      onDecision={() => { setRefundReviewId(undefined); void load(); }} />}
    {payoutAction && activePayout && <EvidenceDialog action={payoutAction} payout={activePayout} busy={busy} error={error} onClose={() => { setError(''); setPayoutAction(null); setActivePayout(null); }} onSubmit={(body) => void submitEvidence(body)} />}{activeLiability && <LiabilityDialog liability={activeLiability} busy={busy} error={error} onClose={() => { setError(''); setActiveLiability(null); }} onSubmit={financeStaff ? undefined : resolveLiability} />}</div>;
}
