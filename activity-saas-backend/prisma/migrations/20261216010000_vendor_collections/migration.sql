-- AlterTable
ALTER TABLE "PaymentGatewayConfig" ADD COLUMN     "finalNoticeDays" INTEGER NOT NULL DEFAULT 25,
ADD COLUMN     "repeatDays" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "restrictDays" INTEGER NOT NULL DEFAULT 45,
ADD COLUMN     "secondNoticeDays" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "suspensionReviewDays" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "writeOffReviewDays" INTEGER NOT NULL DEFAULT 90;

-- AlterTable
ALTER TABLE "VendorRecovery" ADD COLUMN     "decisionNote" TEXT,
ADD COLUMN     "extensionUntil" TIMESTAMP(3),
ADD COLUMN     "requestNote" TEXT,
ADD COLUMN     "requestType" TEXT,
ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "writtenOff" DECIMAL(18,4) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "RecoveryNotice" (
    "id" TEXT NOT NULL,
    "recoveryId" TEXT NOT NULL,
    "milestone" TEXT NOT NULL,
    "channels" TEXT[],
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReserveTerms" (
    "outletId" TEXT NOT NULL,
    "percent" INTEGER NOT NULL,
    "days" INTEGER NOT NULL,
    "acceptedBy" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReserveTerms_pkey" PRIMARY KEY ("outletId")
);

-- CreateTable
CREATE TABLE "SecurityFund" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "kind" TEXT NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "remaining" DECIMAL(18,4) NOT NULL,
    "days" INTEGER,
    "fundedAt" TIMESTAMP(3),
    "releaseAt" TIMESTAMP(3),
    "returned" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "returnedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SecurityFund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecoveryNotice_recoveryId_milestone_key" ON "RecoveryNotice"("recoveryId", "milestone");

-- CreateIndex
CREATE UNIQUE INDEX "SecurityFund_reference_key" ON "SecurityFund"("reference");

-- CreateIndex
CREATE INDEX "SecurityFund_outletId_currency_returnedAt_idx" ON "SecurityFund"("outletId", "currency", "returnedAt");

-- AddForeignKey
ALTER TABLE "RecoveryNotice" ADD CONSTRAINT "RecoveryNotice_recoveryId_fkey" FOREIGN KEY ("recoveryId") REFERENCES "VendorRecovery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReserveTerms" ADD CONSTRAINT "ReserveTerms_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "VendorOutlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SecurityFund" ADD CONSTRAINT "SecurityFund_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "VendorOutlet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "VendorRecovery" DROP CONSTRAINT "recovery_amounts",
  ADD CONSTRAINT "recovery_amounts" CHECK (
    "amount" > 0 AND "reserved" >= 0 AND "recovered" >= 0 AND "writtenOff" >= 0
    AND "recovered"+"writtenOff"+"reserved" <= "amount"
    AND ("closedAt" IS NOT NULL) = ("amount" = "recovered"+"writtenOff"));
ALTER TABLE "ReserveTerms" ADD CONSTRAINT "reserve_limits" CHECK
  ("percent" BETWEEN 0 AND 30 AND "days" BETWEEN 1 AND 180);
ALTER TABLE "SecurityFund" ADD CONSTRAINT "security_amounts" CHECK (
  "amount" > 0 AND "remaining" BETWEEN 0 AND "amount" AND "returned" BETWEEN 0 AND "amount"-"remaining" AND "kind" IN ('DEPOSIT','RESERVE')
  AND ("returnedAt" IS NULL OR ("fundedAt" IS NOT NULL AND "remaining" = 0)));
