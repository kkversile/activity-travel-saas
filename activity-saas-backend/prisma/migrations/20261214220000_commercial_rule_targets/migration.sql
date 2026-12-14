ALTER TYPE "CommercialScopeType" ADD VALUE 'CATEGORY_CITY';
ALTER TYPE "CommercialScopeType" ADD VALUE 'AGENT_TIER';

ALTER TABLE "CommercialRule"
  ADD COLUMN "categoryCity" JSONB,
  ADD COLUMN "agentTier" TEXT;
