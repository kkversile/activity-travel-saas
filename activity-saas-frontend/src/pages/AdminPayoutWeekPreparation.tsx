import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox, money } from '../components/Ui';
import { weekLabel } from './AdminPayoutWeekReview';

type PreparationRow = {
  vendorTenantId: string; outletId: string; currency: string; vendor: string; outlet: string;
  dueDate: string | null; bank: string | null; amount: string; eligibleLines: number; blockedEvents: number;
  exclusion: string | null; previewFingerprint: string; reviewFingerprint: string | null;
};
type Week = { weekStart: string; through: string; rows: PreparationRow[] };
type Receipt = { payoutId: string; payoutCode: string; approvalId: string };
type PreparedPayout = Receipt & { weekStart: string; rowKey: string };
const excl: Record<string, string> = {
  WEEKLY_VENDOR_PAYOUT_ALREADY_EXISTS: 'A payout already exists for this outlet this week.',
  PAYOUT_WEEK_NOT_DUE: 'This outlet’s payout day is later this week.',
  PAYOUT_OUTLET_INACTIVE: 'Outlet is inactive.',
  PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED: 'Bank account needs verification.',
  PAYOUT_BANK_CURRENCY_MISMATCH: 'The verified bank account uses a different currency.',
  PAYOUT_WEEK_NO_PAYABLE_BALANCE: 'There is no positive payable balance.',
  SETTLEMENT_POLICY_INVALID: 'Review the weekly day in the settlement policy.',
  PAYMENT_COLLECTION_MODEL_NOT_VOYA_COLLECTS: 'The finance configuration does not authorize Voya to collect.',
  PAYOUT_WEEK_PREPARATION_STALE: 'Payout details changed. Reload the preview before trying again.',
  SETTLEMENT_PREVIEW_STALE: 'Payable lines changed. Reload the preview before trying again.',
};
const description = (value: string) => excl[value] || value;
const rowKey = (row: PreparationRow) => row.outletId + ':' + row.currency;

export default function AdminPayoutWeekPreparation({ onClose }: {
  onClose: (result?: { weekStart: string; prepared: number }) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const attempts = useRef(new Map<string, string>());
  const [week, setWeek] = useState<Week>();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [receipts, setReceipts] = useState<PreparedPayout[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(true);

  async function loadWeek() {
    setBusy(true);
    setLoadError('');
    setWeek(undefined);
    setSelected(new Set());
    setRowErrors({});
    try { setWeek(await api.request<Week>('/admin/payout-weeks/preparation')); }
    catch (cause) { setLoadError(cause instanceof Error ? cause.message : 'Could not load weekly payouts.'); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    void loadWeek();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);

  const preparedCount = receipts.length;
  const preparedRows = new Set(receipts.filter(receipt => receipt.weekStart === week?.weekStart).map(receipt => receipt.rowKey));
  const ready = (week?.rows ?? []).filter(row => row.reviewFingerprint && !preparedRows.has(rowKey(row)));
  const excluded = (week?.rows ?? []).filter(row => row.exclusion && !preparedRows.has(rowKey(row)));
  const active = ready.filter(row => selected.has(rowKey(row)));

  function close() {
    if (!busy) onClose(preparedCount ? { weekStart: receipts[preparedCount - 1].weekStart, prepared: preparedCount } : undefined);
  }

  async function prepare() {
    if (!week || busy || !active.length) return;
    setBusy(true);
    setRowErrors({});
    for (const row of active) {
      const key = rowKey(row);
      const fingerprint = row.reviewFingerprint!;
      const requestId = attempts.current.get(fingerprint) || crypto.randomUUID();
      attempts.current.set(fingerprint, requestId);
      try {
        const receipt = await api.request<Receipt>('/admin/payout-weeks/prepare', {
          method: 'POST',
          body: JSON.stringify({
            weekStart: week.weekStart, through: week.through, vendorTenantId: row.vendorTenantId,
            outletId: row.outletId, currency: row.currency, previewFingerprint: row.previewFingerprint,
            reviewFingerprint: fingerprint, requestId,
          }),
        });
        setReceipts(current => [...current, { ...receipt, weekStart: week.weekStart, rowKey: key }]);
        setSelected(current => { const next = new Set(current); next.delete(key); return next; });
      } catch (cause) {
        setRowErrors(current => ({ ...current, [key]: description(cause instanceof Error ? cause.message : 'Preparation failed.') }));
      }
    }
    setBusy(false);
  }

  return <dialog ref={dialogRef} className="admin-payout-drawer admin-payout-week" aria-labelledby="payout-week-preparation-heading"
    onCancel={event => { event.preventDefault(); close(); }}>
    <div className="modal-head"><h3 id="payout-week-preparation-heading">Prepare weekly payouts</h3>
      <button className="btn small" type="button" disabled={busy} onClick={close}>Close</button></div>
    {week && <p>Week of {weekLabel(week.weekStart)}</p>}
    <p>Prepare due balances and send each selected payout for second approval.</p>
    {loadError && <ErrorBox error={loadError} />}
    {!week && busy && <p role="status">Checking payout policies and balances…</p>}
    {ready.length > 0 && <>
      <button className="btn small" type="button" disabled={busy} onClick={() => setSelected(new Set(ready.map(rowKey)))}>Select all payable outlets</button>
      <ul className="payout-week-rows">{ready.map(row => {
        const key = rowKey(row);
        return <li key={key}><div className="payout-week-selection">
          <label><input type="checkbox" disabled={busy} checked={selected.has(key)} aria-label={`Select ${row.vendor}, ${row.outlet}, ${row.currency}`}
            onChange={event => {
              const checked = event.target.checked;
              setSelected(current => { const next = new Set(current); if (checked) next.add(key); else next.delete(key); return next; });
            }} />
            <span><b>{row.vendor}</b><small>{row.outlet} · {row.eligibleLines} payable lines · {row.bank}</small>
              {row.blockedEvents > 0 && <small>{row.blockedEvents} blocked source events</small>}</span></label>
          {rowErrors[key] && <small role="alert">{rowErrors[key]}</small>}
        </div><b className="payout-week-amount">{money(row.amount, row.currency)}</b></li>;
      })}</ul>
    </>}
    {excluded.length > 0 && <details className="advanced-details" open><summary>Excluded outlets ({excluded.length})</summary>
      <ul className="payout-week-exclusions">{excluded.map(row => <li key={rowKey(row)}>
        <b>{row.vendor}</b> · {row.outlet} · {row.currency}
        <small>{description(row.exclusion!)}{row.dueDate && ' · Due ' + row.dueDate}</small>
      </li>)}</ul></details>}
    {week && !week.rows.length && <p>No unsettled activity under active weekly policies.</p>}
    {preparedCount > 0 && <div className="alert success" role="status">
      {preparedCount} {preparedCount === 1 ? 'payout sent' : 'payouts sent'} for second approval.
      <ul>{receipts.map(receipt => <li key={receipt.payoutId}>{receipt.payoutCode}</li>)}</ul>
    </div>}
    <div className="row-actions">
      <button className="btn primary" type="button" disabled={busy || !active.length} onClick={() => void prepare()}>
        {busy && week ? 'Preparing payouts…' : 'Send for second approval'}{active.length > 0 && ` (${active.length})`}
      </button>
      <button className="btn" type="button" disabled={busy} onClick={() => void loadWeek()}>Reload preview</button>
    </div>
  </dialog>;
}
