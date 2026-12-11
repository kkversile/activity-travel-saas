ALTER TYPE "CancellationInitiator" ADD VALUE 'GUEST';
ALTER TABLE "Refund" ADD COLUMN "websiteAttemptedAt" TIMESTAMP(3);
CREATE TABLE "VendorSocialAutopilot" (
  "tenantId" TEXT NOT NULL PRIMARY KEY REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "settings" JSONB NOT NULL,
  "configuredBy" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
ALTER TABLE "VendorSocialPost"
  ADD COLUMN "autopilotKey" TEXT,
  ADD COLUMN "autopilotProductId" TEXT,
  ADD COLUMN "plannedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "VendorSocialPost_tenantId_autopilotKey_key" ON "VendorSocialPost"("tenantId", "autopilotKey");
