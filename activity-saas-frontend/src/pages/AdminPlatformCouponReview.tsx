import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { ErrorBox, Loading } from '../components/Ui';

type CouponReview = {
  code: string;
  name: string;
  publicCode: string | null;
  queueCode: string | null;
  requesterName: string | null;
  createdAt: string;
  status: 'PENDING_APPROVAL' | 'ACTIVE' | 'PAUSED' | 'REJECTED';
  discountType: string;
  discountValue: string;
  discountCap: string | null;
  minimumOrder: string | null;
  budgetAmount: string | null;
  maxRedemptions: number | null;
  firstBookingOnly: boolean;
  startsAt: string | null;
  endsAt: string | null;
  canDecide: boolean;
  demoSelfApproval?: boolean;
  approvalBlocker: string | null;
  decisionReason?: string | null;
  usage: {
    bookings: number;
    verifiedSpend: string;
    budgetUsed: string | null;
    budgetRemaining: string | null;
    redemptionsWithoutAmount: number;
  };
};

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const money = (amount: string) => inr.format(Number(amount));
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const indiaDate = (value: string) => date.format(new Date(value));
const statuses: Record<CouponReview['status'], string> = {
  PENDING_APPROVAL: 'Waiting for approval', ACTIVE: 'Approved', PAUSED: 'Paused', REJECTED: 'Rejected',
};

function CouponTerms({ coupon }: { coupon: CouponReview }) {
  const offer = coupon.discountType === 'PERCENT' ? Number(coupon.discountValue) + '% off' : money(coupon.discountValue) + ' off';
  const discount = [
    offer, coupon.discountCap && `max ${money(coupon.discountCap)}`,
    coupon.minimumOrder && `orders from ${money(coupon.minimumOrder)}`, coupon.firstBookingOnly && 'first booking only',
  ].filter(Boolean).join(' · ');
  const spend = coupon.usage.budgetUsed == null ? `${money(coupon.usage.verifiedSpend)} verified` : money(coupon.usage.budgetUsed);
  const uses = coupon.maxRedemptions == null ? `${coupon.usage.bookings} recorded · unlimited`
    : `${coupon.usage.bookings} / ${coupon.maxRedemptions} uses`;
  const validity = coupon.startsAt && coupon.endsAt ? `${indiaDate(coupon.startsAt)} to ${indiaDate(coupon.endsAt)}`
    : coupon.startsAt ? `From ${indiaDate(coupon.startsAt)}` : coupon.endsAt ? `Through ${indiaDate(coupon.endsAt)}` : 'Always';

  return <dl className="queue-review-details vendor-review-commercial-history">
    <div><dt>Code</dt><dd><strong>{coupon.code}</strong>{coupon.publicCode && <small>{coupon.publicCode}</small>}</dd></div>
    <div><dt>Discount</dt><dd>{discount}</dd></div>
    <div><dt>Funded by</dt><dd>Voya</dd></div>
    <div><dt>Budget</dt><dd>{coupon.budgetAmount ? `${spend} / ${money(coupon.budgetAmount)}` : `${spend} used · no budget set`}
      <small>{uses}</small>
      {coupon.usage.budgetRemaining != null && <small>{money(coupon.usage.budgetRemaining)} remaining</small>}
      {coupon.usage.redemptionsWithoutAmount > 0 && <small>{coupon.usage.redemptionsWithoutAmount} redemptions need spend verification</small>}
    </dd></div>
    <div><dt>Valid</dt><dd>{validity}<small>Website &amp; app only</small></dd></div>
  </dl>;
}

export default function AdminPlatformCouponReview({ id, onClose, onDecided }: {
  id: string; onClose: () => void; onDecided: (decision: 'approve' | 'reject') => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [coupon, setCoupon] = useState<CouponReview>();
  const [loadError, setLoadError] = useState('');
  const [decisionError, setDecisionError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const current = dialog.current;
    if (current && !current.open) current.showModal();
    return () => { if (current?.open) current.close(); };
  }, []);
  useEffect(() => {
    let active = true;
    setLoadError('');
    setCoupon(undefined);
    void api.request<CouponReview>(`/admin/work-queue/platform-coupon/${encodeURIComponent(id)}/review`)
      .then(data => { if (active) setCoupon(data); })
      .catch(error => { if (active) setLoadError((error as Error).message); });
    return () => { active = false; };
  }, [id, attempt]);

  async function decide(decision: 'approve' | 'reject') {
    const reason = comment.trim();
    if (busy || !coupon?.canDecide ||
      (decision === 'approve' ? Boolean(coupon.approvalBlocker) : coupon.demoSelfApproval || !reason)) return;
    setBusy(true);
    setDecisionError('');
    try {
      await api.request(`/admin/work-queue/PLATFORM_COUPON/${encodeURIComponent(id)}/decision`, {
        method: 'POST', body: JSON.stringify({ decision, reason: reason || undefined }),
      });
      onDecided(decision);
    } catch (error) {
      setDecisionError((error as Error).message);
      if (error instanceof ApiError && (error.status === 409 || error.status === 404)) setAttempt(value => value + 1);
    } finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="queue-credit-drawer" aria-label="Review coupon"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => {
      if (!busy && event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) onClose();
    }}>
    <div className="panel-head">
      <h3>{coupon ? `${coupon.code} · ${coupon.name}` : 'Coupon review'}</h3>
      <button type="button" className="btn small" disabled={busy} onClick={onClose}>Close review</button>
    </div>
    {decisionError && <ErrorBox error={decisionError} />}
    {loadError ? <><ErrorBox error={loadError} /><button type="button" className="btn small" onClick={() => setAttempt(value => value + 1)}>Retry review</button></>
      : !coupon ? <Loading text="Loading coupon review…" /> : <>
        <p className="muted">{[coupon.queueCode, 'Coupon', coupon.requesterName && `From ${coupon.requesterName}`, indiaDate(coupon.createdAt)].filter(Boolean).join(' · ')}</p>
        <CouponTerms coupon={coupon} />
        {coupon.approvalBlocker && <p className="alert error" role="status">{coupon.approvalBlocker}</p>}
        {coupon.canDecide ? <>
          {coupon.demoSelfApproval ? <p className="muted">This demo coupon can be approved by its creator for the checkout test.</p>
            : <label className="field"><span>Comment (required to reject)</span>
              <textarea placeholder="Visible to the submitter" maxLength={500} value={comment} disabled={busy}
                onChange={event => setComment(event.target.value)} />
            </label>}
          <div className="modal-actions">
            <button type="button" className="btn primary" disabled={busy || Boolean(coupon.approvalBlocker)} onClick={() => void decide('approve')}>Approve coupon</button>
            {!coupon.demoSelfApproval && <button type="button" className="btn vendor-review-reject" disabled={busy || !comment.trim()} onClick={() => void decide('reject')}>Reject</button>}
          </div>
        </> : <>
          <p>{coupon.status === 'PENDING_APPROVAL' ? 'A different Super Admin must review this coupon.' : statuses[coupon.status]}</p>
          {coupon.decisionReason && <p className="muted">{coupon.decisionReason}</p>}
        </>}
      </>}
  </dialog>;
}
