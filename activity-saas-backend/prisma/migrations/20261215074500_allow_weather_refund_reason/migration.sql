ALTER TABLE "Refund"
  DROP CONSTRAINT "Refund_autoReason_check",
  ADD CONSTRAINT "Refund_autoReason_check" CHECK (
    "autoReason" IN ('VENDOR_REJECTED', 'CONFIRMATION_EXPIRED', 'WEATHER_REFUND_CHOSEN')
  );
