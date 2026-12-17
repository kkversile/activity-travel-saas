import type { Payout } from './AdminSettlements';
import { hasPreparedBankHandoff } from './AdminPayoutReview';

function singleStaffName(payouts: Payout[], field: 'requestedBy' | 'reviewedBy') {
  const names = new Set(payouts.map(payout => payout.releaseApproval?.[field]?.fullName?.trim()));
  if (names.size === 1) return names.values().next().value;
}

function hasBankReference(payout: Payout) {
  const approval = payout.releaseApproval;
  return payout.attempts?.some(attempt => attempt.status === 'RELEASE_RECORDED' && Boolean(attempt.externalReference)) ||
    (['RELEASED', 'RECONCILIATION_REQUIRED', 'RECONCILED'].includes(payout.status) &&
      approval?.status === 'APPROVED' && Boolean(approval.externalReference));
}

export default function AdminPayoutProgress({ payouts }: { payouts: Payout[] }) {
  const submitted = payouts.filter(payout => payout.releaseApproval != null);
  const maker = singleStaffName(submitted, 'requestedBy');
  const pending = submitted.filter(payout => payout.status === 'READY_TO_RELEASE' &&
    payout.releaseApproval?.status === 'PENDING' && payout.authorizationCurrent !== false).length;
  const needsReview = submitted.filter(payout => payout.status === 'READY_TO_RELEASE' &&
    payout.releaseApproval?.status !== 'REJECTED' && payout.authorizationCurrent === false && !hasPreparedBankHandoff(payout)).length;
  const approved = submitted.filter(payout => payout.releaseApproval?.status === 'APPROVED' &&
    (payout.authorizationCurrent !== false || hasPreparedBankHandoff(payout)));
  const checker = singleStaffName(approved, 'reviewedBy');
  const handoffs = approved.filter(hasPreparedBankHandoff);
  const references = payouts.filter(hasBankReference).length;
  const waitingForReference = handoffs.filter(payout => payout.status === 'READY_TO_RELEASE' && !hasBankReference(payout)).length;

  return <ol className="finance-flow" aria-label="Payout workflow">
    <li data-state={submitted.length ? 'recorded' : undefined}>
      <strong>Prepare batch</strong>
      <span>{submitted.length} submitted</span>
      {maker && <small>Prepared by {maker}</small>}
    </li>
    <li data-state={pending || needsReview ? 'attention' : approved.length ? 'recorded' : undefined}>
      <strong>Second approval</strong>
      <span>{approved.length} approved · {pending} awaiting approval</span>
      {checker && <small>Checked by {checker}</small>}
      {needsReview > 0 && <small>{needsReview} {needsReview === 1 ? 'payout needs' : 'payouts need'} a fresh review</small>}
    </li>
    <li data-state={handoffs.length ? 'recorded' : undefined}>
      <strong>Prepare approved bank handoff</strong>
      <span>{handoffs.length} prepared</span>
    </li>
    <li data-state={waitingForReference ? 'attention' : references ? 'recorded' : undefined}>
      <strong>Record bank reference</strong>
      <span>{references} recorded · {waitingForReference} awaiting reference</span>
    </li>
  </ol>;
}
