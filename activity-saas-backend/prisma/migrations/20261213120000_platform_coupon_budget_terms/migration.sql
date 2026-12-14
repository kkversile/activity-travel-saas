ALTER TABLE "PlatformCoupon"
    ALTER COLUMN "startsAt" DROP NOT NULL,
    ALTER COLUMN "endsAt" DROP NOT NULL,
    ADD COLUMN "discountCap" DECIMAL(12,2),
    ADD COLUMN "minimumOrder" DECIMAL(12,2),
    ADD COLUMN "budgetAmount" DECIMAL(12,2),
    ADD COLUMN "firstBookingOnly" BOOLEAN NOT NULL DEFAULT false,
    ADD CONSTRAINT "PlatformCoupon_budget_terms_check" CHECK (
        ("discountCap" IS NULL OR ("discountType" = 'PERCENT' AND "discountCap" > 0))
        AND ("minimumOrder" IS NULL OR "minimumOrder" > 0)
        AND ("budgetAmount" IS NULL OR "budgetAmount" > 0)
    ),
    ADD CONSTRAINT "PlatformCoupon_validity_check" CHECK (
        ("startsAt" IS NULL AND "endsAt" IS NULL)
        OR ("startsAt" IS NOT NULL AND "endsAt" IS NOT NULL AND "startsAt" < "endsAt")
    );
