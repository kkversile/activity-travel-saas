import type { RefundReviewState } from './AdminRefundCompletion';

export type RefundTab = 'review' | 'pending' | 'rejected' | 'failed' | 'refunded';
export type RefundWorkflow = {
  refundTab: RefundTab;
  cancellationId?: string | null;
  refundId?: string | null;
  refundReviewState?: RefundReviewState | null;
  openRefundApproval?: boolean;
};

export function refundWorkflowHref(bookingId: string, workflow: RefundWorkflow, supportTicketId?: string | null) {
  const params = new URLSearchParams({ bookingId, tab: workflow.refundTab });
  if (supportTicketId) params.set('supportTicketId', supportTicketId);
  if (workflow.cancellationId) params.set('cancellationId', workflow.cancellationId);
  if (workflow.refundId) params.set('refundId', workflow.refundId);
  if (workflow.openRefundApproval) params.set('openReview', '1');
  return import.meta.env.BASE_URL + 'admin/refunds?' + params;
}

export function refundWorkflowLabel(workflow: RefundWorkflow) {
  if (workflow.openRefundApproval) return 'Open refund review';
  if (workflow.refundTab === 'review') return 'Open cancellation review';
  if (workflow.refundReviewState === 'AUTOMATIC') return 'Open automatic refund';
  if (workflow.refundReviewState === 'CHANNEL_MANAGED') return 'Open vendor website refund';
  return 'Open refund record';
}

export function bookingRecordHref(bookingId: string, supportTicketId?: string) {
  const params = new URLSearchParams({ bookingId });
  if (supportTicketId) params.set('supportTicketId', supportTicketId);
  return import.meta.env.BASE_URL + 'admin/bookings?' + params;
}

export function supportCaseHref(bookingId: string, ticketId: string) {
  return import.meta.env.BASE_URL + 'admin/support?' + new URLSearchParams({ bookingId, ticketId });
}
