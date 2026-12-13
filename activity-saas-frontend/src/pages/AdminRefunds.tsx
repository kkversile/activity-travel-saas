import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading, Panel, money } from '../components/Ui';

type CancellationRow = { cancellationId: string; bookingCode: string; publicCode?: string | null; vendor?: { name: string } | null; agent?: { name: string } | null; initiator: string; reasonCategory: string; reason: string; bookingAmount: string; currency: string; cancellationCharge: string; refundEntitlement: string; financialState: string; cancelledAt: string };
type RefundRow = { id: string; publicCode?: string | null; amount: string | number; currency: string; status: 'PENDING' | 'CONFIRMED' | 'FAILED'; externalReference?: string | null; failureReason?: string | null; booking: { bookingCode: string; publicCode?: string | null; customerName: string }; cancellation: { id: string; financialState: string; reason: string } };
type Tab = 'review' | 'pending' | 'failed' | 'refunded';

const tabs: Array<[Tab, string]> = [['review', 'Pending financial review'], ['pending', 'Pending refunds'], ['failed', 'Failed refunds'], ['refunded', 'Refunded']];
const decimalPattern = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;
function minorUnits(value: string) { const [whole, fraction = ''] = value.split('.'); return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')); }

export default function AdminRefunds({ canResolve = true, canManageRefunds = true }: {
  canResolve?: boolean; canManageRefunds?: boolean;
} = {}) {
  const [bookingId] = useState(() => new URLSearchParams(window.location.search).get('bookingId'));
  const [refundId] = useState(() => new URLSearchParams(window.location.search).get('refundId'));

  const [tab, setTab] = useState<Tab>(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    return tabs.find(([value]) => value === requested)?.[0] ?? 'review';
  }); const [reviews, setReviews] = useState<CancellationRow[]>([]); const [refunds, setRefunds] = useState<RefundRow[]>([]); const [error, setError] = useState(''); const [loading, setLoading] = useState(true); const [resolution, setResolution] = useState<CancellationRow | null>(null); const [refundAction, setRefundAction] = useState<{ row: RefundRow; kind: 'confirm' | 'fail' } | null>(null); const [charge, setCharge] = useState(''); const [entitlement, setEntitlement] = useState(''); const [reason, setReason] = useState(''); const [externalReference, setExternalReference] = useState(''); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState('');

  async function load() {
    setLoading(true);
    setError('');
    const refundQuery = new URLSearchParams();
    const cancellationQuery = new URLSearchParams({ financialState: 'CANCELLED_PENDING_FINANCIAL' });
    if (bookingId) {
      refundQuery.set('bookingId', bookingId);
      cancellationQuery.set('bookingId', bookingId);
    }
    try {
      const [reviewRows, refundRows] = await Promise.all([
        api.request<CancellationRow[]>('/admin/cancellations?' + cancellationQuery),
        api.request<RefundRow[]>('/admin/refunds' + (refundQuery.size ? '?' + refundQuery : '')),
      ]);
      setReviews(reviewRows);
      const selectedRefunds = refundId ? refundRows.filter(row => row.id === refundId) : refundRows;
      setRefunds(selectedRefunds);
      if ((refundId || bookingId && !reviewRows.length) && selectedRefunds.length === 1) {
        const status = selectedRefunds[0].status;
        setTab(status === 'PENDING' ? 'pending' : status === 'FAILED' ? 'failed' : 'refunded');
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
  function openRefundAction(row: RefundRow, kind: 'confirm' | 'fail') { if (!canManageRefunds) return; setError(''); setNotice(''); setRefundAction({ row, kind }); setExternalReference(''); setNote(''); setReason(''); }
  async function submitRefundAction() { if (!canManageRefunds || !refundAction) return; const { row, kind } = refundAction; if (kind === 'confirm' ? !externalReference.trim() : !reason.trim()) return; setBusy(true); try { await api.request(`/admin/refunds/${row.id}/${kind}`, { method: 'POST', body: JSON.stringify(kind === 'confirm' ? { externalReference, note } : { reason }) }); setRefundAction(null); setNotice(kind === 'confirm' ? 'Refund completion recorded.' : 'Refund marked failed. You can retry it from Failed refunds.'); window.dispatchEvent(new Event('voya:approvals-changed')); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function retry(row: RefundRow) { if (!canManageRefunds || busy) return; setNotice(''); setBusy(true); try { await api.request(`/admin/refunds/${row.id}/retry`, { method: 'POST' }); setNotice('Refund returned to Pending refunds.'); window.dispatchEvent(new Event('voya:approvals-changed')); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  const visibleRefunds = useMemo(() => refunds.filter((row) => tab === 'pending' ? row.status === 'PENDING' : tab === 'failed' ? row.status === 'FAILED' : tab === 'refunded' ? row.status === 'CONFIRMED' : false), [refunds, tab]);
  if (loading) return <Loading />;
  const scopedCode = reviews[0]?.publicCode || reviews[0]?.bookingCode || refunds[0]?.booking.publicCode || refunds[0]?.booking.bookingCode;
  return <><h2>Cancellation &amp; refunds</h2>
    {(bookingId || refundId) && <div className="toolbar"><span>{scopedCode ? `Booking ${scopedCode}` : refundId ? 'Selected refund' : 'Selected booking'}</span>
      <a className="btn" href={import.meta.env.BASE_URL + 'admin/refunds'}>Show all bookings</a></div>}{notice && <div className="alert success" role="status">{notice}</div>}{error && !resolution && !refundAction && <ErrorBox error={error} />}<div className="toolbar"><div className="chips">{tabs.map(([value, label]) => <button key={value} onClick={() => setTab(value)} aria-pressed={tab === value} className={`chip ${tab === value ? 'active' : ''}`}>{label}</button>)}</div></div>{tab === 'review' ? <Panel title="Pending financial review"><div className="table-wrap"><table><thead><tr><th>Booking</th><th>Vendor</th><th>Agent</th><th>Initiator</th><th>Reason</th><th>Booking amount</th><th>Action</th></tr></thead><tbody>{reviews.map((row) => <tr key={row.cancellationId}><td className="mono">{row.publicCode || row.bookingCode}</td><td>{row.vendor?.name || '—'}</td><td>{row.agent?.name || '—'}</td><td>{row.initiator}</td><td>{row.reasonCategory}<br /><small>{row.reason}</small></td><td>{money(row.bookingAmount)} {row.currency}</td><td>{canResolve ? <button className="btn accent small" onClick={() => openResolution(row)}>Resolve financial</button> : <span className="muted">Pending financial review</span>}</td></tr>)}</tbody></table></div>{!reviews.length && <div className="empty">No cancellations require financial review.</div>}</Panel> : <Panel title={tabs.find(([value]) => value === tab)?.[1]}><div className="table-wrap"><table><thead><tr><th>Booking</th><th>Customer</th><th>Amount</th><th>Status</th><th>Failure/reference</th><th>Action</th></tr></thead><tbody>{visibleRefunds.map((row) => <tr key={row.id}><td className="mono">{row.booking.publicCode || row.booking.bookingCode}{row.publicCode && <small>{row.publicCode}</small>}</td><td>{row.booking.customerName}</td><td>{money(row.amount)} {row.currency}</td><td>{row.status}</td><td>{row.failureReason || row.externalReference || '—'}</td><td>{canManageRefunds && row.status === 'PENDING' && <><button className="btn accent small" disabled={busy} onClick={() => openRefundAction(row, 'confirm')}>Record refund completion</button><button className="btn small" disabled={busy} onClick={() => openRefundAction(row, 'fail')}>Mark failed</button></>}{canManageRefunds && row.status === 'FAILED' && <button className="btn small" disabled={busy} onClick={() => void retry(row)}>{busy ? 'Retrying…' : 'Retry'}</button>}{row.status === 'CONFIRMED' && <span className="muted">Recorded</span>}</td></tr>)}</tbody></table></div>{!visibleRefunds.length && <div className="empty">No refunds in this queue.</div>}</Panel>}{resolution && <div className="modal-backdrop"><div className="voucher-modal booking-detail" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}><div className="modal-head"><h3>Resolve financial outcome</h3><button className="btn small" disabled={busy} onClick={() => setResolution(null)}>Close</button></div>{error && <ErrorBox error={error} />}<p><b>{resolution.publicCode || resolution.bookingCode}</b> · Booking amount {money(resolution.bookingAmount, resolution.currency)} {resolution.currency}</p><label className="field"><span>Cancellation charge</span><input inputMode="decimal" value={charge} onChange={(e) => setCharge(e.target.value)} /></label><label className="field"><span>Refund entitlement</span><input inputMode="decimal" value={entitlement} onChange={(e) => setEntitlement(e.target.value)} /></label><p className="muted">Charge + refund must equal {money(resolution.bookingAmount, resolution.currency)} {resolution.currency}.</p><label className="field"><span>Resolution reason</span><textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label><button className="btn accent" disabled={busy || !decimalPattern.test(charge) || !decimalPattern.test(entitlement) || !reason.trim()} onClick={() => void resolve()}>{busy ? 'Saving…' : 'Save financial resolution'}</button></div></div>}{refundAction && <div className="modal-backdrop"><div className="voucher-modal booking-detail" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}><div className="modal-head"><h3>{refundAction.kind === 'confirm' ? 'Record refund completion' : 'Mark refund failed'}</h3><button className="btn small" disabled={busy} onClick={() => setRefundAction(null)}>Close</button></div>{error && <ErrorBox error={error} />}<p><b>{refundAction.row.booking.publicCode || refundAction.row.booking.bookingCode}</b> · {money(refundAction.row.amount)} {refundAction.row.currency}</p>{refundAction.kind === 'confirm' ? <><p className="muted">Record a completed refund using its payment reference. This action records the outcome; it does not transfer funds.</p><label className="field"><span>External reference</span><input value={externalReference} onChange={(e) => setExternalReference(e.target.value)} /></label><label className="field"><span>Optional note</span><textarea value={note} onChange={(e) => setNote(e.target.value)} /></label></> : <label className="field"><span>Failure reason</span><textarea value={reason} onChange={(e) => setReason(e.target.value)} /></label>}<button className="btn accent" disabled={busy || (refundAction.kind === 'confirm' ? !externalReference.trim() : !reason.trim())} onClick={() => void submitRefundAction()}>{busy ? 'Saving…' : refundAction.kind === 'confirm' ? 'Record completion' : 'Record failure'}</button></div></div>}</>;
}
