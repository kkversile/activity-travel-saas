-- CreateEnum
CREATE TYPE "WeatherRescheduleStatus" AS ENUM ('PENDING', 'RESCHEDULED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "OptionSpecialTermsStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- AlterEnum
ALTER TYPE "BookingStatus" ADD VALUE 'WEATHER_RESCHEDULING';

-- CreateTable
CREATE TABLE "BookingWeatherReschedule" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "originalSessionId" TEXT NOT NULL,
    "originalSession" JSONB NOT NULL,
    "replacementSessionId" TEXT,
    "status" "WeatherRescheduleStatus" NOT NULL DEFAULT 'PENDING',
    "refundAllowed" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "openedById" TEXT NOT NULL,
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingWeatherReschedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OptionSpecialTerms" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "optionCode" TEXT NOT NULL,
    "optionName" TEXT NOT NULL,
    "model" "SupplierCommercialModel" NOT NULL,
    "pricingUnit" "PricingUnit" NOT NULL,
    "commissionPercent" DECIMAL(5,2),
    "activityFrom" DATE NOT NULL,
    "activityTo" DATE NOT NULL,
    "rates" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "OptionSpecialTermsStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT NOT NULL,
    "decidedById" TEXT,
    "decisionComment" TEXT,
    "decidedAt" TIMESTAMP(3),
    "approvedFrom" DATE,
    "withdrawnFrom" DATE,
    "withdrawnAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OptionSpecialTerms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BookingWeatherReschedule_bookingId_createdAt_idx" ON "BookingWeatherReschedule"("bookingId", "createdAt");

-- CreateIndex
CREATE INDEX "OptionSpecialTerms_option_date_idx" ON "OptionSpecialTerms"("productId", "optionCode", "activityFrom", "activityTo");

-- CreateIndex
CREATE INDEX "OptionSpecialTerms_status_createdAt_idx" ON "OptionSpecialTerms"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "BookingWeatherReschedule" ADD CONSTRAINT "BookingWeatherReschedule_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptionSpecialTerms" ADD CONSTRAINT "OptionSpecialTerms_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enforce a single open offer for each booking, even under concurrent retries.
CREATE UNIQUE INDEX "BookingWeatherReschedule_open_booking_key" ON "BookingWeatherReschedule"("bookingId") WHERE "status" = 'PENDING';
