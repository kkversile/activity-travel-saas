ALTER TABLE "Booking" ADD COLUMN "openValidFrom" DATE, ADD COLUMN "openValidTo" DATE;
ALTER TABLE "BookingSnapshot" ALTER COLUMN "sessionId" DROP NOT NULL;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_open_validity_check" CHECK (
  ("openValidFrom" IS NULL AND "openValidTo" IS NULL)
  OR ("openValidFrom" IS NOT NULL AND "openValidTo" IS NOT NULL AND "openValidTo" >= "openValidFrom" AND "openValidTo" - "openValidFrom" < 365)
);
ALTER TABLE "Booking" DROP CONSTRAINT "Booking_canonical_integrity_check";
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_canonical_integrity_check" CHECK (
  "recordType" = 'LEGACY' OR (
    "agentTenantId" IS NOT NULL AND "agentUserId" IS NOT NULL AND
    "productRevisionId" IS NOT NULL AND "variantId" IS NOT NULL AND
    "ratePlanId" IS NOT NULL AND ("sessionId" IS NOT NULL OR "openValidFrom" IS NOT NULL) AND
    "bookingMode" IS NOT NULL AND "idempotencyKey" IS NOT NULL AND
    "requestFingerprint" IS NOT NULL AND "serviceTimezone" IS NOT NULL AND
    "capacityConsumption" IS NOT NULL
  )
);
