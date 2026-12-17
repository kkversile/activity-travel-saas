CREATE TABLE "VendorAgreementRecord" (
    "tenantId" TEXT NOT NULL,
    "effectiveFrom" DATE,
    "renewalDate" DATE,
    "autoRenews" BOOLEAN,
    "rateParity" TEXT,
    "vendorCancellation" TEXT,
    "fileAssetId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "VendorAgreementRecord_pkey" PRIMARY KEY ("tenantId")
);

CREATE INDEX "VendorAgreementRecord_fileAssetId_idx" ON "VendorAgreementRecord"("fileAssetId");

ALTER TABLE "VendorAgreementRecord" ADD CONSTRAINT "VendorAgreementRecord_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "VendorProfile"("tenantId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VendorAgreementRecord" ADD CONSTRAINT "VendorAgreementRecord_fileAssetId_fkey"
    FOREIGN KEY ("fileAssetId") REFERENCES "FileAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
