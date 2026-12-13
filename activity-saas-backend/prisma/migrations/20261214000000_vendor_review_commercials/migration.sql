ALTER TYPE "SettlementCycleMode" ADD VALUE 'FORTNIGHTLY';

ALTER TABLE "VendorProfile" ADD COLUMN "accountManagerId" TEXT;
ALTER TABLE "VendorProfile" ADD CONSTRAINT "VendorProfile_accountManagerId_fkey"
    FOREIGN KEY ("accountManagerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "VendorProfile_accountManagerId_idx" ON "VendorProfile"("accountManagerId");
