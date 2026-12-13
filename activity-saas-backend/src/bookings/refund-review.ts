import { RefundReviewDecision, RefundStatus } from '@prisma/client';

export function refundReviewState(refund: { reviewDecision: RefundReviewDecision | null; status: RefundStatus; booking: { channel: string } }) {
  if (refund.booking.channel === 'VENDOR_WEBSITE') return 'CHANNEL_MANAGED';
  return refund.reviewDecision ?? (refund.status === RefundStatus.PENDING ? 'AWAITING_REVIEW' : null);
}
