-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "mockOnDemand" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PaymentGatewayConfig" ADD COLUMN     "recoveryOverdueDays" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "recoveryReminderDays" INTEGER NOT NULL DEFAULT 7;

-- CreateTable
CREATE TABLE "VendorRecovery" (
    "id" TEXT NOT NULL,
    "vendorTenantId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "resolutionId" TEXT NOT NULL,
    "originalBatchId" TEXT NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "recovered" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reserved" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "remindedAt" TIMESTAMP(3),
    "escalatedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "VendorRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecoveryEntry" (
    "id" TEXT NOT NULL,
    "recoveryId" TEXT NOT NULL,
    "batchId" TEXT,
    "amount" DECIMAL(18,4) NOT NULL,
    "reference" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),

    CONSTRAINT "RecoveryEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VendorRecovery_refundId_key" ON "VendorRecovery"("refundId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorRecovery_resolutionId_key" ON "VendorRecovery"("resolutionId");

-- CreateIndex
CREATE INDEX "VendorRecovery_vendorTenantId_outletId_currency_closedAt_idx" ON "VendorRecovery"("vendorTenantId", "outletId", "currency", "closedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RecoveryEntry_reference_key" ON "RecoveryEntry"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "RecoveryEntry_batchId_recoveryId_key" ON "RecoveryEntry"("batchId", "recoveryId");

-- AddForeignKey
ALTER TABLE "VendorRecovery" ADD CONSTRAINT "VendorRecovery_refundId_fkey" FOREIGN KEY ("refundId") REFERENCES "Refund"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorRecovery" ADD CONSTRAINT "VendorRecovery_resolutionId_fkey" FOREIGN KEY ("resolutionId") REFERENCES "CancellationVendorSettlementResolution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryEntry" ADD CONSTRAINT "RecoveryEntry_recoveryId_fkey" FOREIGN KEY ("recoveryId") REFERENCES "VendorRecovery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecoveryEntry" ADD CONSTRAINT "RecoveryEntry_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "SettlementBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Explicit test runs can't change the once-per-week limit on normal payouts.
ALTER TABLE "Payout" ADD CONSTRAINT "mock_on_demand_only" CHECK
  (NOT "mockOnDemand" OR ("mockTransfer" AND "bankAccountId" IS NULL));
CREATE UNIQUE INDEX "payout_regular_week" ON "Payout"
 ("tenantId", "outletId", date_trunc('week', "createdAt"))
 WHERE "outletId" IS NOT NULL AND "recordType" = 'CANONICAL' AND NOT "mockOnDemand";
DROP INDEX "Payout_tenantId_outletId_week_canonical_key";
ALTER INDEX "payout_regular_week" RENAME TO "Payout_tenantId_outletId_week_canonical_key";
ALTER TABLE "VendorRecovery" ADD CONSTRAINT "recovery_amounts" CHECK (
  "amount" > 0 AND "recovered" >= 0 AND "reserved" >= 0 AND "recovered"+"reserved" <= "amount"
  AND ("closedAt" IS NOT NULL) = ("amount" = "recovered"));
ALTER TABLE "VendorRecovery" ADD FOREIGN KEY ("originalBatchId") REFERENCES "SettlementBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RecoveryEntry" ADD CONSTRAINT "positive_recovery" CHECK ("amount" > 0 AND ("batchId" IS NOT NULL OR "appliedAt" IS NOT NULL));
