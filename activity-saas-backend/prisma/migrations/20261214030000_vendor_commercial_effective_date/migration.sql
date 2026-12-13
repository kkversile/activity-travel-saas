ALTER TABLE "VendorCommercialChangeRequest"
  ADD COLUMN "effectiveAt" TIMESTAMP(3),
  ADD COLUMN "appliedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "VendorCommercialChangeRequest_scheduled_tenant_key"
  ON "VendorCommercialChangeRequest"("tenantId")
  WHERE "status" = 'APPROVED' AND "effectiveAt" IS NOT NULL AND "appliedAt" IS NULL;

CREATE INDEX "VendorCommercialChangeRequest_due_idx"
  ON "VendorCommercialChangeRequest"("effectiveAt")
  WHERE "status" = 'APPROVED' AND "effectiveAt" IS NOT NULL AND "appliedAt" IS NULL;
