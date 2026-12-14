ALTER TABLE "Product" ADD COLUMN "isTestData" BOOLEAN NOT NULL DEFAULT false;

-- Backfill dedicated, suspended QA listings. Commission exercises can use a production listing.
UPDATE "Product" p
SET "isTestData" = true
WHERE p.status = 'SUSPENDED'
  AND EXISTS (
    SELECT 1 FROM global_settings s
    WHERE s.key = 'qa-only.agent-product.' || p.id
      AND s."tenantId" = s.value->>'agentTenantId'
      AND s.value->>'productId' = p.id
      AND s.value->'qaOnly' = 'true'::jsonb
      AND s.value->>'documentStatus' = 'UNVERIFIED_TEST_FIXTURE'
      AND s.value->>'fixturePurpose' IS DISTINCT FROM 'COMMISSION_INVOICE'
  );
