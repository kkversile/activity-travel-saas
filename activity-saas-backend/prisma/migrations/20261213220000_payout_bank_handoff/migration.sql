ALTER TABLE "PayoutReleaseApprovalRequest"
  ALTER COLUMN "externalReference" DROP NOT NULL,
  ADD COLUMN "authorization" JSONB,
  ADD COLUMN "handoffAt" TIMESTAMP(3);
