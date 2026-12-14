CREATE TYPE "CouponRedemptionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "PlatformCouponRedemption" (
    "id" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "fundingEventId" TEXT NOT NULL,
    "bookingReference" TEXT NOT NULL,
    "sourceReference" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "alreadyCounted" BOOLEAN NOT NULL DEFAULT false,
    "status" "CouponRedemptionStatus" NOT NULL DEFAULT 'PENDING',
    "reportedById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "reviewReason" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlatformCouponRedemption_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PlatformCouponRedemption_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "PlatformCouponRedemption_independent_review_check" CHECK ("reportedById" <> "reviewedById"),
    CONSTRAINT "PlatformCouponRedemption_review_status_check" CHECK (
        ("status" = 'PENDING' AND "reviewedById" IS NULL AND "reviewedAt" IS NULL) OR
        ("status" <> 'PENDING' AND "reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL)
    )
);

CREATE INDEX "PlatformCouponRedemption_couponId_status_createdAt_idx" ON "PlatformCouponRedemption"("couponId", "status", "createdAt");
CREATE INDEX "PlatformCouponRedemption_status_createdAt_idx" ON "PlatformCouponRedemption"("status", "createdAt");
CREATE UNIQUE INDEX "PlatformCouponRedemption_one_per_booking" ON "PlatformCouponRedemption"("bookingId") WHERE "status" IN ('PENDING', 'APPROVED');

ALTER TABLE "PlatformCouponRedemption" ADD CONSTRAINT "PlatformCouponRedemption_couponId_fkey"
    FOREIGN KEY ("couponId") REFERENCES "PlatformCoupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlatformCouponRedemption" ADD CONSTRAINT "PlatformCouponRedemption_bookingId_fkey"
    FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlatformCouponRedemption" ADD CONSTRAINT "PlatformCouponRedemption_fundingEventId_fkey"
    FOREIGN KEY ("fundingEventId") REFERENCES "FinancialEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlatformCouponRedemption" ADD CONSTRAINT "PlatformCouponRedemption_reportedById_fkey"
    FOREIGN KEY ("reportedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlatformCouponRedemption" ADD CONSTRAINT "PlatformCouponRedemption_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
