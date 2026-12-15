-- Keep expiry refunds that need staff action in the booking attention queue.
CREATE OR REPLACE VIEW "AdminBookingAttention" AS
WITH flags AS (
  SELECT id AS "bookingId", 'Vendor confirmation due' AS reason
  FROM "Booking"
  WHERE status = 'PENDING_VENDOR_CONFIRMATION'
    AND "confirmationDueAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + INTERVAL '6 hours'
  UNION ALL
  SELECT id, 'Manual review pending' FROM "Booking" WHERE status = 'PENDING_MANUAL_REVIEW'
  UNION ALL
  SELECT b.id, CASE WHEN r.status = 'FAILED' THEN 'Expiry refund failed' ELSE 'Expiry refund pending' END
  FROM "Refund" r JOIN "Booking" b ON b.id = r."bookingId"
  WHERE b."recordType" = 'CANONICAL' AND b.status = 'CONFIRMATION_EXPIRED'
    AND r."nextAttemptAt" IS NULL
    AND (r.status = 'FAILED' OR (r.status = 'PENDING' AND r."autoReason" IS NULL))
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
  SELECT b.id,
    CASE WHEN latest.id IS NULL THEN 'Partner voucher not published' ELSE 'Partner voucher awaiting download' END
  FROM "Booking" b
  JOIN "VoucherVersion" v ON v."bookingId" = b.id AND v.status = 'CURRENT'
  JOIN "DistributionChannel" channel ON channel.id = b."distributionChannelId"
  JOIN "FileAsset" file ON file.id = v."fileAssetId" AND file."tenantId" = b."vendorTenantId"
    AND file.purpose = 'BOOKING_VOUCHER' AND file.visibility = 'PRIVATE'
    AND file."mimeType" = 'application/pdf' AND file."archivedAt" IS NULL
  LEFT JOIN LATERAL (
    SELECT event.id
    FROM "DistributionEvent" event
    WHERE event."resourceType" = 'Booking' AND event."resourceId" = b.id AND event."channelId" = channel.id
      AND event.payload->>'eventType' = 'BOOKING_VOUCHER_RESENT' AND event.payload->>'voucherVersionId' = v.id
    ORDER BY event."createdAt" DESC, event.id DESC
    LIMIT 1
  ) latest ON true
  WHERE b.status = 'CONFIRMED' AND b."recordType" = 'CANONICAL'
    AND channel.type IN ('OTA', 'PARTNER_API')
    AND channel.code <> 'VOYA_AGENT' AND b.channel <> 'VOYA_AGENT'
    AND (
      (latest.id IS NULL AND channel.active AND EXISTS (
        SELECT 1 FROM "ChannelContract" contract
        WHERE contract."channelId" = channel.id AND contract.status = 'ACTIVE'
          AND 'EVENT_READ' = ANY(contract.capabilities)
          AND contract."effectiveFrom" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
          AND (contract."effectiveTo" IS NULL OR contract."effectiveTo" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))
      ))
      OR (latest.id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" receipt
        WHERE receipt."entityType" = 'DistributionEvent' AND receipt."entityId" = latest.id
          AND receipt.action = 'PARTNER_VOUCHER_DOWNLOADED'
      ))
    )
)
SELECT "bookingId", array_agg(DISTINCT reason ORDER BY reason) AS reasons
FROM flags GROUP BY "bookingId";
