-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "mockPayment" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "mockTransfer" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "PaymentOrder" ADD COLUMN     "bookingId" TEXT,
ADD COLUMN     "provider" TEXT NOT NULL DEFAULT 'LEGACY_SIMULATION';

-- CreateIndex
CREATE UNIQUE INDEX "PaymentOrder_bookingId_key" ON "PaymentOrder"("bookingId");

-- CreateIndex
CREATE INDEX "PaymentOrder_provider_state_updatedAt_idx" ON "PaymentOrder"("provider", "state", "updatedAt");

-- AddForeignKey
ALTER TABLE "PaymentOrder" ADD CONSTRAINT "PaymentOrder_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
