ALTER TABLE "ExperienceSelectionRuleSet"
  ADD COLUMN "factorBasis" TEXT NOT NULL DEFAULT 'OPERATIONAL_QUALITY',
  ADD CONSTRAINT "ExperienceSelectionRuleSet_factor_basis_check"
    CHECK ("factorBasis" IN ('OPERATIONAL_QUALITY', 'ACCEPTANCE_AND_LIVE_SLOT'));

CREATE INDEX "BookingEvent_eventType_createdAt_idx" ON "BookingEvent"("eventType", "createdAt");
