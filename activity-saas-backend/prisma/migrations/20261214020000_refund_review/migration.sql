CREATE TYPE "RefundReviewDecision" AS ENUM ('APPROVED', 'REJECTED');

ALTER TABLE "Refund"
  ADD COLUMN "reviewDecision" "RefundReviewDecision",
  ADD COLUMN "reviewedById" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "reviewReason" TEXT;

-- Refund decisions now belong to Finance. Release historical non-Finance claims on pending manual refunds.
UPDATE "AdminWorkItem" AS work
SET "assigneeId" = NULL, "updatedAt" = CURRENT_TIMESTAMP
FROM "Refund" AS refund, "Booking" AS booking, "BookingCancellation" AS cancellation, "User" AS assignee
WHERE work.type = 'REFUND' AND work."referenceId" = refund.id
  AND refund."bookingId" = booking.id AND booking.channel <> 'VENDOR_WEBSITE'
  AND refund."cancellationId" = cancellation.id
  AND refund.status = 'PENDING' AND work."assigneeId" = assignee.id
  AND (NOT assignee.active OR (assignee.role <> 'SUPER_ADMIN'
    AND (assignee.role <> 'ADMIN' OR (assignee."staffRole" IS NOT NULL AND assignee."staffRole" <> 'FINANCE')))
    OR assignee.id = COALESCE(refund."createdById", cancellation."initiatedByUserId"));
