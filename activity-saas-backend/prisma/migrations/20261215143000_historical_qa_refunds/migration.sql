ALTER TABLE "Refund"
  DROP CONSTRAINT "Refund_autoReason_check",
  ADD CONSTRAINT "Refund_autoReason_check" CHECK (
    "autoReason" IN ('VENDOR_REJECTED', 'CONFIRMATION_EXPIRED', 'WEATHER_REFUND_CHOSEN',
                     'QA_WEATHER_FULL', 'QA_CUSTOMER_PARTIAL')
  );

-- Old events derive their value from the linked order or refund.
ALTER TABLE "PaymentTransaction" ADD COLUMN "amount" DECIMAL(14, 2);
