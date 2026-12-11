INSERT INTO "DistributionChannel" ("id", "code", "name", "type", "active", "createdAt", "updatedAt")
VALUES ('d1bdef05-77b0-4e33-8cf1-3c95e48734cd', 'VENDOR_WEBSITE', 'Vendor website', 'DIRECT', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

ALTER TABLE "Booking" DROP CONSTRAINT "Booking_canonical_integrity_check";
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_canonical_integrity_check" CHECK (
  "recordType" = 'LEGACY' OR (
    (
      ("channel" <> 'VENDOR_WEBSITE' AND "agentTenantId" IS NOT NULL AND "agentUserId" IS NOT NULL)
      OR ("channel" = 'VENDOR_WEBSITE' AND "agentTenantId" IS NULL AND "agentUserId" IS NULL
          AND "distributionChannelId" IS NOT NULL AND "sessionId" IS NOT NULL AND "bookingMode" = 'INSTANT')
    ) AND "productRevisionId" IS NOT NULL AND "variantId" IS NOT NULL AND
    "ratePlanId" IS NOT NULL AND ("sessionId" IS NOT NULL OR "openValidFrom" IS NOT NULL) AND
    "bookingMode" IS NOT NULL AND "idempotencyKey" IS NOT NULL AND
    "requestFingerprint" IS NOT NULL AND "serviceTimezone" IS NOT NULL AND
    "capacityConsumption" IS NOT NULL
  )
);
