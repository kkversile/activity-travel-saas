-- One row per booking with work still outstanding. Evaluate deadlines at read time.
CREATE VIEW "AdminBookingAttention" AS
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
)
SELECT "bookingId", array_agg(DISTINCT reason ORDER BY reason) AS reasons
FROM flags GROUP BY "bookingId";
