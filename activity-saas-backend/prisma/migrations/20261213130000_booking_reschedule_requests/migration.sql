CREATE TYPE "BookingRescheduleStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

CREATE TABLE "BookingRescheduleRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "bookingId" TEXT NOT NULL REFERENCES "Booking"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
    "requestKey" TEXT NOT NULL,
    "status" "BookingRescheduleStatus" NOT NULL DEFAULT 'PENDING',
    "originalVersion" INTEGER NOT NULL,
    "originalSession" JSONB NOT NULL,
    "requestedSessionId" TEXT NOT NULL,
    "requestedSession" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decisionNote" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "BookingRescheduleRequest_bookingId_requestKey_key"
    ON "BookingRescheduleRequest"("bookingId", "requestKey");
CREATE INDEX "BookingRescheduleRequest_bookingId_createdAt_idx"
    ON "BookingRescheduleRequest"("bookingId", "createdAt");
CREATE UNIQUE INDEX "BookingRescheduleRequest_pending_booking_key"
    ON "BookingRescheduleRequest"("bookingId") WHERE status = 'PENDING';

-- One row per booking with work still outstanding. Evaluate deadlines at read time.
CREATE OR REPLACE VIEW "AdminBookingAttention" AS
WITH flags AS (
  SELECT id AS "bookingId", 'Vendor confirmation due' AS reason
  FROM "Booking"
  WHERE status = 'PENDING_VENDOR_CONFIRMATION'
    AND "confirmationDueAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + INTERVAL '6 hours'
  UNION ALL
  SELECT id, 'Manual review pending' FROM "Booking" WHERE status = 'PENDING_MANUAL_REVIEW'
  UNION ALL
  SELECT "bookingId", 'Reschedule request pending'
  FROM "BookingWeatherReschedule" WHERE status = 'PENDING'
  UNION ALL
  SELECT r."bookingId", 'Reschedule request pending'
  FROM "BookingRescheduleRequest" r JOIN "Booking" b ON b.id = r."bookingId"
  WHERE r.status = 'PENDING' AND b.status = 'CONFIRMED'
  UNION ALL
  SELECT "bookingId", 'Open booking support ticket'
  FROM "VendorSupportTicket" WHERE "bookingId" IS NOT NULL AND status <> 'RESOLVED'
  UNION ALL
  SELECT f."bookingId", 'Voucher generation failed'
  FROM "BookingFulfilment" f JOIN "Booking" b ON b.id = f."bookingId"
  WHERE f."generationStatus" = 'FAILED' AND b.status = 'CONFIRMED'
  UNION ALL
  SELECT s."bookingId", 'Voucher sharing failed'
  FROM "VoucherShareEvent" s
  JOIN "VoucherVersion" v ON v.id = s."voucherVersionId" AND v.status = 'CURRENT'
  JOIN "Booking" b ON b.id = s."bookingId" AND b.status = 'CONFIRMED'
  WHERE s.status = 'FAILED' AND NOT EXISTS (
    SELECT 1 FROM "VoucherShareEvent" later
    WHERE later."voucherVersionId" = s."voucherVersionId" AND later.channel = s.channel
      AND later."recipientMasked" IS NOT DISTINCT FROM s."recipientMasked"
      AND (later."createdAt", later.id) > (s."createdAt", s.id)
  )
  UNION ALL
  SELECT b.id, 'Partner voucher awaiting download'
  FROM "Booking" b
  JOIN "VoucherVersion" v ON v."bookingId" = b.id AND v.status = 'CURRENT'
  JOIN LATERAL (
    SELECT event.id
    FROM "DistributionEvent" event
    WHERE event."resourceType" = 'Booking' AND event."resourceId" = b.id AND event."channelId" = b."distributionChannelId"
      AND event.payload->>'eventType' = 'BOOKING_VOUCHER_RESENT' AND event.payload->>'voucherVersionId' = v.id
    ORDER BY event."createdAt" DESC, event.id DESC
    LIMIT 1
  ) latest ON true
  WHERE b.status = 'CONFIRMED' AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" receipt
    WHERE receipt."entityType" = 'DistributionEvent' AND receipt."entityId" = latest.id
      AND receipt.action = 'PARTNER_VOUCHER_DOWNLOADED'
  )
)
SELECT "bookingId", array_agg(DISTINCT reason ORDER BY reason) AS reasons
FROM flags GROUP BY "bookingId";
