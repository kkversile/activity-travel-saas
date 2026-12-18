ALTER TABLE "VendorWebsite"
  ADD COLUMN "domain" TEXT,
  ADD COLUMN "domainToken" TEXT,
  ADD COLUMN "verifiedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "VendorWebsite_domain_key" ON "VendorWebsite"("domain");
CREATE TABLE "WebsiteVisit" (
  "tenantId" TEXT NOT NULL REFERENCES "VendorWebsite"("tenantId") ON DELETE CASCADE ON UPDATE CASCADE,
  "visitor" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("tenantId", "visitor")
);
CREATE INDEX "WebsiteVisit_tenantId_seenAt_idx" ON "WebsiteVisit"("tenantId", "seenAt");
