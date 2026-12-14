-- Preserve historical offers and manual refunds. Only new explicit weather choices opt in.
ALTER TYPE "WeatherRescheduleStatus" ADD VALUE IF NOT EXISTS 'REFUND_REQUESTED';
ALTER TYPE "WeatherRescheduleStatus" ADD VALUE IF NOT EXISTS 'REFUND_FAILED';
ALTER TABLE "BookingWeatherReschedule" ADD COLUMN "sourceCategory" "CancellationReasonCategory";
ALTER TABLE "PaymentGatewayConfig" ADD COLUMN "autoWeather" BOOLEAN NOT NULL DEFAULT true;
