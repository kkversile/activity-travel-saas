ALTER TABLE "PaymentGatewayConfig"
  ADD COLUMN "autoReject" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "autoExpiry" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "autoRetry" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "retryLimit" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "notifyFinance" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Refund"
  ADD COLUMN "autoReason" TEXT,
  ADD COLUMN "autoAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "autoRetryLimit" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "autoNotify" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "nextAttemptAt" TIMESTAMP(3),
  ADD CONSTRAINT "Refund_autoReason_check" CHECK ("autoReason" IN ('VENDOR_REJECTED','CONFIRMATION_EXPIRED'));
CREATE INDEX "Refund_status_nextAttemptAt_idx" ON "Refund"("status","nextAttemptAt");
