ALTER TABLE "Promotion" ADD COLUMN "adminPauseReason" TEXT;

CREATE INDEX "BookingEconomicsSnapshot_vendorPromotionId_idx"
    ON "BookingEconomicsSnapshot" (("promotionContext" ->> 'vendorPromotionId'));
