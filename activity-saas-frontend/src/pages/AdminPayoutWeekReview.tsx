import { useEffect, useRef, useState } from 'react';
import { ErrorBox, money } from '../components/Ui';

export type PayoutWeekMode = 'approve' | 'handoff';
export type PayoutWeekRow = {
  id: string; approvalId?: string; reference: string; vendor: string; bank: string;
  amount: string | number; held: string | number; currency: string; maker?: string; exclusion?: string;
};
export type PayoutWeekSelection = { weekStart: string; approvalIds: string[] };

const weekDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function weekLabel(week: string) {
  const first = new Date(week + 'T00:00:00Z');
  const last = new Date(first);
  last.setUTCDate(last.getUTCDate() + 6);
  return weekDate.format(first) + ' – ' + weekDate.format(last) + ' ' + last.getUTCFullYear();
}

function WeekSelection({ rows, week, mode, busy, onSubmit }: {
  rows: PayoutWeekRow[]; week: string; mode: PayoutWeekMode; busy: boolean;
  onSubmit: (selection: PayoutWeekSelection) => void;
}) {
  const eligible = rows.filter(row => row.approvalId && !row.exclusion);
  const [selected, setSelected] = useState(() => new Set(eligible.map(row => row.id)));
  const active = eligible.filter(row => selected.has(row.id));
  const excluded = rows.filter(row => row.exclusion);
  const totals = new Map<string, number>();
  for (const row of active) totals.set(row.currency, (totals.get(row.currency) ?? 0) + Number(row.amount));
  return <>
    {eligible.length > 0 ? <ul className="payout-week-rows">
      {eligible.map(row => <li key={row.id}>
        <label>
          <input type="checkbox" checked={selected.has(row.id)} disabled={busy}
            aria-label={`Select ${row.vendor}, ${row.reference}`}
            onChange={event => {
              const next = new Set(selected);
              if (event.target.checked) next.add(row.id);
              else next.delete(row.id);
              setSelected(next);
            }} />
          <span><b>{row.vendor}</b><small>{[row.reference, row.bank, row.maker && 'Prepared by ' + row.maker].filter(Boolean).join(' · ')}</small></span>
        </label>
        <div className="payout-week-amount"><strong>{money(row.amount, row.currency)}</strong>
          {Number(row.held) > 0 && <small>Held {money(row.held, row.currency)}</small>}</div>
      </li>)}
    </ul> : <p className="empty">No payouts available for this step in the selected week.</p>}
    {totals.size > 0 && <dl className="platform-settings-facts payout-week-totals">
      {[...totals].map(([currency, total]) => <div key={currency}><dt>Selected total · {currency}</dt><dd>{money(total, currency)}</dd></div>)}
    </dl>}
    {excluded.length > 0 && <details className="advanced-details" open>
      <summary>Excluded payouts ({excluded.length})</summary>
      <ul className="payout-week-exclusions">{excluded.map(row => <li key={row.id}>
        <b>{row.vendor}</b> · {row.reference}<small>{row.exclusion}</small>
      </li>)}</ul>
    </details>}
    <div className="row-actions">
      <button className="btn primary" type="button" disabled={busy || !active.length}
        onClick={() => onSubmit({ weekStart: week, approvalIds: active.map(row => row.approvalId!) })}>
        {mode === 'approve' ? 'Approve selected payouts' : 'Download approved handoff'} {active.length > 0 && `(${active.length})`}
      </button>
    </div>
  </>;
}

export default function AdminPayoutWeekReview({ mode, weeks, initialWeek, rowsForWeek, busy, error, onClose, onSubmit }: {
  mode: PayoutWeekMode; weeks: string[]; initialWeek: string; rowsForWeek: (week: string) => PayoutWeekRow[];
  busy: boolean; error: string; onClose: () => void; onSubmit: (selection: PayoutWeekSelection) => void;
}) {
  const view = useRef<HTMLDialogElement>(null);
  const [week, setWeek] = useState(initialWeek);
  useEffect(() => {
    const dialog = view.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={view} aria-labelledby="payout-week-heading" className="admin-payout-drawer admin-payout-week"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => {
      if (!busy && event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) onClose();
    }}>
    <div className="modal-head"><h3 id="payout-week-heading">{mode === 'approve' ? 'Review weekly payouts' : 'Prepare weekly bank handoff'}</h3>
      <button type="button" className="btn small" disabled={busy} onClick={onClose}>Close</button></div>
    <label className="field"><span>Payout week</span><select value={week} disabled={busy} onChange={event => setWeek(event.target.value)}>
      {weeks.map(value => <option key={value} value={value}>{weekLabel(value)}</option>)}
    </select></label>
    {error && <ErrorBox error={error} />}
    <WeekSelection key={week} rows={rowsForWeek(week)} week={week} mode={mode} busy={busy} onSubmit={onSubmit} />
  </dialog>;
}
