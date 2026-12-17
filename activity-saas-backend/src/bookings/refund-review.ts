import { RefundReviewDecision, RefundStatus, type BookingCancellation, type Refund } from '@prisma/client';

export function refundReviewState(refund: { autoReason?: string | null; reviewDecision: RefundReviewDecision | null; status: RefundStatus; booking: { channel: string } }) {
  if (refund.booking.channel === 'VENDOR_WEBSITE') return 'CHANNEL_MANAGED';
  if (refund.autoReason) return 'AUTOMATIC';
  return refund.reviewDecision ?? (refund.status === RefundStatus.PENDING ? 'AWAITING_REVIEW' : null);
}

type BookingRefundSource = {
  channel: string;
  cancellation?: (Pick<BookingCancellation, 'id' | 'financialState'> & {
    refund?: Pick<Refund, 'id' | 'status' | 'reviewDecision' | 'autoReason'> | null;
  }) | null;
};

export function bookingRefundWorkflow(booking: BookingRefundSource) {
  const cancellation = booking.cancellation;
  if (cancellation?.financialState === 'CANCELLED_PENDING_FINANCIAL') {
    return { refundTab: 'review' as const, cancellationId: cancellation.id, refundId: null, refundReviewState: null, openRefundApproval: false };
  }
  const refund = cancellation?.refund;
  if (!refund) return null;
  const review = refundReviewState({ ...refund, booking });
  const refundTab = refund.status === 'PENDING' ? (review === 'REJECTED' ? 'rejected' : 'pending')
    : refund.status === 'FAILED' ? 'failed' : refund.status === 'CONFIRMED' ? 'refunded' : null;
  if (!refundTab) return null;
  return { refundTab, cancellationId: null, refundId: refund.id, refundReviewState: review,
    openRefundApproval: refund.status === 'PENDING' && (review === 'AWAITING_REVIEW' || review === 'REJECTED') };
}
