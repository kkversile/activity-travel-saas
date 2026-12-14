CREATE TABLE "VendorProfileRevision" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "section" TEXT NOT NULL CHECK ("section" IN ('business', 'contacts')),
  "status" TEXT NOT NULL CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED')),
  "data" JSONB NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reason" TEXT
);
CREATE INDEX "VendorProfileRevision_tenantId_section_status_createdAt_idx"
  ON "VendorProfileRevision" ("tenantId", "section", "status", "createdAt");
CREATE UNIQUE INDEX "VendorProfileRevision_one_pending"
  ON "VendorProfileRevision" ("tenantId", "section") WHERE "status" = 'PENDING';
