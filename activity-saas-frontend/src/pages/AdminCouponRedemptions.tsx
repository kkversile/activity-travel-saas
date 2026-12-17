import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Field, Loading } from '../components/Ui';
import { money } from './admin-agent-data';

type Redemption = {
  id: string; amount: string; bookingReference: string; sourceReference: string; createdAt: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED'; reportedById: string; alreadyCounted: boolean;
  reportedBy: { fullName: string }; reviewedBy?: { fullName: string } | null; reviewReason?: string | null;
};
type RedemptionEvidence = Redemption & {
  terms?: {
    discountType: string; discountValue: string; discountCap: string | null; minimumOrder: string | null;
    firstBookingOnly: boolean; startsAt: string | null; endsAt: string | null;
  };
  bookingEvidence?: { bookedAt: string; channel: string; total: string; postedVoyaFunding: string | null } | null;
  approvalBlocker?: string | null;
};
type Page = { items: Redemption[]; page: number; pageSize: number; total: number };
const status = { PENDING: 'Awaiting review', APPROVED: 'Verified', REJECTED: 'Rejected' };
const channels: Record<string, string> = {
  VOYA_WEB: 'Voya website', VOYA_WEBSITE: 'Voya website', VOYA_APP: 'Voya app', 'DIRECT - VOYA': 'Voya direct',
};
const recordDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

export default function AdminCouponRedemptions({ coupon, recordId, canReport, canReview, currentUserId, onClose, onRecordChange, refreshCoupons }: {
  coupon: { id: string; code: string; redemptionsWithoutAmount?: number }; recordId?: string | null; canReport: boolean; canReview: boolean;
  currentUserId: string; onClose: () => void; onRecordChange: (id: string | null) => void; refreshCoupons: () => Promise<void>;
}) {
  const path = '/admin/platform-coupons/' + coupon.id + '/redemptions';
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const [page, setPage] = useState(1);
  const [records, setRecords] = useState<Page>();
  const [detail, setDetail] = useState<RedemptionEvidence>();
  const [detailError, setDetailError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = detail?.id === recordId ? detail : undefined;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    let live = true;
    api.request<Page>(path + '?page=' + page).then(data => { if (live) setRecords(data); })
      .catch(cause => { if (live) setError(message(cause)); });
    return () => { live = false; };
  }, [path, page]);

  useEffect(() => {
    setDetail(undefined);
    setDetailError('');
    setReason('');
    setError('');
    if (!recordId) return;
    let live = true;
    api.request<RedemptionEvidence>(path + '/' + encodeURIComponent(recordId)).then(data => { if (live) setDetail(data); })
      .catch(cause => { if (live) setDetailError(message(cause)); });
    return () => { live = false; };
  }, [path, recordId]);

  async function reload() {
    await Promise.all([api.request<Page>(path + '?page=' + page).then(setRecords), refreshCoupons()]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const data = { bookingReference: fields.get('bookingReference'), amount: fields.get('amount'),
      sourceReference: fields.get('sourceReference'), alreadyCounted: fields.has('alreadyCounted') };
    const key = JSON.stringify(data);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.request(path, { method: 'POST', body: JSON.stringify({ ...data, requestId: request.current.id }) });
      request.current = null;
      setFormOpen(false);
      setNotice('Evidence submitted for independent review.');
      await reload();
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  async function decide(decision: 'APPROVED' | 'REJECTED') {
    if (!selected || busy || (decision === 'APPROVED' && selected.approvalBlocker)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.request(path + '/' + selected.id + '/review', { method: 'POST', body: JSON.stringify({
        decision, ...(decision === 'REJECTED' ? { reason: reason.trim() } : {}),
      }) });
      if (dialog.current && new URLSearchParams(window.location.search).get('redemptionId') === selected.id) {
        onRecordChange(null);
        setNotice(decision === 'APPROVED' ? 'Redemption verified. Coupon spend has been updated.' : 'Redemption evidence rejected.');
      }
      await reload();
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }

  const reviewAllowed = Boolean(canReview && currentUserId && selected?.status === 'PENDING' && currentUserId !== selected.reportedById);
  const terms = selected?.terms;
  const booking = selected?.bookingEvidence;
  return <dialog ref={dialog} className="modal-card coupon-redemption-dialog" aria-labelledby="coupon-redemption-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="modal-body">
      <header className="modal-head"><h3 id="coupon-redemption-title">{coupon.code} redemptions</h3>
        <button type="button" className="btn small" onClick={onClose} disabled={busy}>Close</button></header>
      {notice && <p className="alert success" role="status">{notice}</p>}
      {error && <ErrorBox error={error} />}
      {selected ? <>
        <h4>{selected.status === 'PENDING' ? 'Review redemption evidence' : 'Redemption evidence'}</h4>
        <dl className="booking-facts">
          <dt>Booking</dt><dd>{selected.bookingReference}</dd>
          {booking && <>
            <dt>Booked on</dt><dd>{recordDate.format(new Date(booking.bookedAt))} · {channels[booking.channel] || booking.channel}</dd>
            <dt>Recorded booking total</dt><dd>{money(booking.total)}</dd>
            <dt>Currently posted Voya funding</dt><dd>{booking.postedVoyaFunding === null ? 'No single funding record' : money(booking.postedVoyaFunding)}</dd>
          </>}
          <dt>Source receipt</dt><dd>{selected.sourceReference}</dd>
          <dt>Submitted discount</dt><dd>{money(selected.amount)}</dd>
          <dt>Redemption count</dt><dd>{selected.alreadyCounted ? 'Included in historical count' : 'Additional redemption'}</dd>
          <dt>Submitted by</dt><dd>{selected.reportedBy.fullName}</dd>
          <dt>Status</dt><dd>{status[selected.status]}</dd>
          {selected.reviewedBy && <><dt>Reviewed by</dt><dd>{selected.reviewedBy.fullName}</dd></>}
          {selected.reviewReason && <><dt>Reason</dt><dd>{selected.reviewReason}</dd></>}
        </dl>
        {terms && <>
          <h4>Approved coupon terms</h4>
          <dl className="booking-facts">
            <dt>Offer</dt><dd>{terms.discountType === 'PERCENT' ? `${terms.discountValue}% off` : `${money(terms.discountValue)} off`}</dd>
            {terms.discountCap !== null && <><dt>Maximum discount</dt><dd>{money(terms.discountCap)}</dd></>}
            {terms.minimumOrder !== null && <><dt>Minimum order</dt><dd>{money(terms.minimumOrder)}</dd></>}
            {terms.firstBookingOnly && <><dt>Eligibility</dt><dd>First booking only</dd></>}
            {terms.startsAt && <><dt>Starts</dt><dd>{recordDate.format(new Date(terms.startsAt))}</dd></>}
            {terms.endsAt && <><dt>Ends</dt><dd>{recordDate.format(new Date(terms.endsAt))}</dd></>}
          </dl>
        </>}
        {selected.approvalBlocker && <div className="alert warning" role="alert">{selected.approvalBlocker}</div>}
        {selected.status === 'PENDING' && <p className="muted">{reviewAllowed
          ? 'Check the coupon code, eligibility and discount against the source receipt.'
          : 'A different Super Admin must review the evidence.'}</p>}
        {reviewAllowed && <Field label="Reason if rejecting"><textarea rows={2} maxLength={500} value={reason}
          onChange={event => setReason(event.target.value)} /></Field>}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => onRecordChange(null)}>Back to redemptions</button>
          {reviewAllowed && <>
            <button type="button" className="btn" disabled={busy || !reason.trim()} onClick={() => void decide('REJECTED')}>Reject evidence</button>
            <button type="button" className="btn primary" disabled={busy || Boolean(selected.approvalBlocker)} onClick={() => void decide('APPROVED')}>Verify redemption</button>
          </>}
        </div>
      </> : recordId ? <>
        {detailError ? <ErrorBox error={detailError} /> : <Loading text="Loading redemption evidence…" />}
        <button type="button" className="btn" disabled={busy} onClick={() => onRecordChange(null)}>Back to redemptions</button>
      </> : <>
        {canReport && <div><button type="button" className="btn small" aria-expanded={formOpen}
          onClick={() => setFormOpen(!formOpen)}>{formOpen ? 'Close evidence form' : 'Record redemption evidence'}</button></div>}
        {formOpen && canReport && <form className="form-grid three" onSubmit={event => void submit(event)}>
          <p className="muted">Use a Voya website or app booking with a posted Voya-funded discount. Enter the receipt reference that shows this coupon.</p>
          <Field label="Booking reference"><input name="bookingReference" maxLength={80} required /></Field>
          <Field label="Source receipt reference"><input name="sourceReference" maxLength={160} required /></Field>
          <Field label="Voya-funded discount (₹)"><input name="amount" type="number" min=".01" max="9999999999.99" step=".01" required /></Field>
          {Boolean(coupon.redemptionsWithoutAmount) && <label className="row">
            <input type="checkbox" name="alreadyCounted" /> This redemption is already included in the historical count
          </label>}
          <div><button type="submit" className="btn primary" disabled={busy}>Submit evidence</button></div>
        </form>}
        {!records ? !error && <Loading /> : records.items.length ? <>
          <div className="table-wrap" role="region" aria-label="Coupon redemption records" tabIndex={0}><table>
            <thead><tr><th>Booking</th><th>Source receipt</th><th>Discount</th><th>Submitted</th><th>Status</th><th /></tr></thead>
            <tbody>{records.items.map(row => <tr key={row.id}>
              <td>{row.bookingReference}</td><td>{row.sourceReference}</td><td>{money(row.amount)}</td>
              <td>{recordDate.format(new Date(row.createdAt))}<small>{row.reportedBy.fullName}</small></td>
              <td><Badge value={status[row.status]} /></td>
              <td><button type="button" className="btn small" aria-label={`Open evidence for ${row.bookingReference}`}
                onClick={() => { setNotice(''); onRecordChange(row.id); }}>{row.status === 'PENDING' && canReview ? 'Review' : 'View'}</button></td>
            </tr>)}</tbody>
          </table></div>
          {records.total > records.pageSize && <div className="modal-actions" aria-label="Redemption pages">
            <button type="button" className="btn small" disabled={page <= 1 || page !== records.page} onClick={() => setPage(page - 1)}>Previous</button>
            <button type="button" className="btn small" disabled={page * records.pageSize >= records.total || page !== records.page}
              onClick={() => setPage(page + 1)}>Next</button>
          </div>}
        </> : <p>No redemption evidence recorded.</p>}
      </>}
    </div>
  </dialog>;
}
