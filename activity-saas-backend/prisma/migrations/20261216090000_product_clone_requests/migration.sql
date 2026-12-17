CREATE TYPE "ProductCloneAvailabilityStatus" AS ENUM ('PENDING', 'NEEDS_REVIEW', 'COMPLETE');

CREATE TABLE "ProductCloneRequest" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "sourceProductId" TEXT NOT NULL,
    "sourceRevisionId" TEXT NOT NULL,
    "targetProductId" TEXT,
    "targetRevisionId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "payloadFingerprint" TEXT NOT NULL,
    "responsePayload" JSONB,
    "availabilityStatus" "ProductCloneAvailabilityStatus" NOT NULL DEFAULT 'COMPLETE',
    "reviewRequired" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "progress" JSONB,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "nextRetryAt" TIMESTAMP(3),
    "leaseExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductCloneRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductCloneRequest_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ProductCloneRequest_tenant_key" ON "ProductCloneRequest"("tenantId", "idempotencyKey");
CREATE UNIQUE INDEX "ProductCloneRequest_targetProductId_key" ON "ProductCloneRequest"("targetProductId");
CREATE INDEX "ProductCloneRequest_availability_retry_idx" ON "ProductCloneRequest"("availabilityStatus", "nextRetryAt");
