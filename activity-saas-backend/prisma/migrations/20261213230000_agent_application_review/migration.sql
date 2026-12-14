ALTER TYPE "AgentVerificationStatus" ADD VALUE 'CHANGES_REQUESTED';
ALTER TYPE "AgentVerificationStatus" ADD VALUE 'REJECTED';

ALTER TABLE "AgentProfile"
    ADD COLUMN "applicationEvidence" JSONB,
    ADD COLUMN "applicationResponse" TEXT;
