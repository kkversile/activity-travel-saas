ALTER TABLE "PaymentGatewayConfig"
  ADD COLUMN "autoDirectWeather" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "autoCustomerFull" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "autoCustomerPartial" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "Refund"
  DROP CONSTRAINT "Refund_autoReason_check",
  ADD CONSTRAINT "Refund_autoReason_check" CHECK (
    "autoReason" IN ('VENDOR_REJECTED', 'CONFIRMATION_EXPIRED', 'WEATHER_REFUND_CHOSEN',
                     'QA_WEATHER_FULL', 'QA_CUSTOMER_PARTIAL', 'WEATHER_FULL',
                     'CUSTOMER_FULL', 'CUSTOMER_PARTIAL')
  );
