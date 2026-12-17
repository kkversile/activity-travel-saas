BEGIN;

-- Only a bank account imported from onboarding has this source. Existing
-- beneficiaries and explicit owner-created changes keep their own lifecycle.
ALTER TABLE "VendorBankAccount" ADD COLUMN "onboardingApplicationId" TEXT;
CREATE UNIQUE INDEX "VendorBankAccount_onboardingApplicationId_key"
  ON "VendorBankAccount" ("onboardingApplicationId");

WITH queued AS (
  INSERT INTO "VendorBankAccount" (
    "id", "tenantId", "onboardingApplicationId", "accountNumberCiphertext",
    "accountNumberMasked", "bankName", "ifsc", "accountHolder", "accountType",
    "proofDocumentId", "verificationStatus", "updatedAt"
  )
  SELECT gen_random_uuid()::text, a."tenantId", a.id, a."bankAccountCiphertext",
    a."bankAccountMasked", a."bankName", upper(a."ifscCode"), a."accountHolderName",
    a."accountType", f.id, 'PENDING', CURRENT_TIMESTAMP
  FROM "VendorOnboardingApplication" a
  JOIN "VendorDocument" d ON d."tenantId" = a."tenantId" AND d.type = 'BANK_PROOF'
  JOIN LATERAL (
    SELECT "fileAssetId", status, "expiresAt" FROM "VendorDocumentVersion"
    WHERE "vendorDocumentId" = d.id ORDER BY "versionNumber" DESC LIMIT 1
  ) v ON true
  JOIN "FileAsset" f ON f.id = v."fileAssetId" AND f."tenantId" = a."tenantId"
  WHERE a.status = 'APPROVED' AND a."bankOwnershipConfirmed"
    AND a."bankVerificationStatus" = 'PENDING'
    AND d."currentStatus" = 'VERIFIED' AND v.status = 'VERIFIED'
    AND (v."expiresAt" IS NULL OR v."expiresAt" > CURRENT_TIMESTAMP)
    AND f."archivedAt" IS NULL AND f.purpose = 'VENDOR_DOCUMENT'
    AND btrim(a."bankAccountCiphertext") <> '' AND btrim(a."bankAccountMasked") <> ''
    AND btrim(a."bankName") <> '' AND btrim(a."accountHolderName") <> ''
    AND btrim(a."ifscCode") <> '' AND btrim(a."accountType") <> ''
    AND NOT EXISTS (SELECT 1 FROM "VendorBankAccount" b WHERE b."tenantId" = a."tenantId")
  ON CONFLICT ("onboardingApplicationId") DO NOTHING
  RETURNING id, "tenantId"
)
INSERT INTO "AuditLog" (id, "tenantId", action, "entityType", "entityId", "afterState")
SELECT gen_random_uuid()::text, "tenantId", 'VENDOR_BANK_ACCOUNT_BACKFILLED',
       'VendorBankAccount', id, '{"verificationStatus":"PENDING"}'::jsonb FROM queued;

COMMIT;
