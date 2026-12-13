CREATE TYPE "RefundFunder" AS ENUM ('VOYA', 'VENDOR', 'TRAVEL_AGENT', 'CHANNEL_PARTNER', 'OTHER');

ALTER TABLE "Refund" ADD COLUMN "funder" "RefundFunder";

-- Recover the funder from existing automated merchant refund confirmations.
UPDATE "Refund" AS refund
SET "funder" = 'VENDOR'
FROM "Booking" AS booking
WHERE booking.id = refund."bookingId"
  AND booking.channel = 'VENDOR_WEBSITE'
  AND refund.status = 'CONFIRMED'
  AND refund."websiteAttemptedAt" IS NOT NULL
  AND refund."confirmedById" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "FinancialEvent" AS event
    WHERE event."refundId" = refund.id
      AND event.type = 'REFUND_CONFIRMED'
      AND event.status = 'POSTED'
      AND event.reason = 'Vendor Razorpay refund'
      AND event."actorUserId" IS NULL
      AND event.reference = refund."externalReference"
  );
