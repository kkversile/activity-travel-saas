CREATE TYPE "AgentCreditStatementStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "AgentCreditStatement" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "statementDate" DATE NOT NULL,
    "reference" TEXT NOT NULL,
    "undatedBalance" DECIMAL(18,2) NOT NULL,
    "priorBalance" DECIMAL(18,2) NOT NULL,
    "proposedBalance" DECIMAL(18,2) NOT NULL,
    "invoices" JSONB NOT NULL,
    "inputFingerprint" TEXT NOT NULL,
    "status" "AgentCreditStatementStatus" NOT NULL DEFAULT 'PENDING',
    "version" INTEGER,
    "submittedById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "reviewReason" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AgentCreditStatement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AgentCreditStatement_balance_check" CHECK ("undatedBalance" >= 0 AND "proposedBalance" >= "undatedBalance"),
    CONSTRAINT "AgentCreditStatement_independent_review_check" CHECK ("reviewedById" <> "submittedById"),
    CONSTRAINT "AgentCreditStatement_review_status_check" CHECK (("status" = 'PENDING' AND "reviewedAt" IS NULL AND "reviewedById" IS NULL) OR ("status" <> 'PENDING' AND "reviewedAt" IS NOT NULL AND "reviewedById" IS NOT NULL)),
    CONSTRAINT "AgentCreditStatement_version_check" CHECK (("status" = 'APPROVED' AND "version" IS NOT NULL AND "version" > 0) OR ("status" <> 'APPROVED' AND "version" IS NULL))
);

CREATE UNIQUE INDEX "AgentCreditStatement_tenantId_version_key"
    ON "AgentCreditStatement"("tenantId", "version");

CREATE INDEX "AgentCreditStatement_tenantId_status_version_idx"
    ON "AgentCreditStatement"("tenantId", "status", "version");

CREATE UNIQUE INDEX "AgentCreditStatement_one_pending"
    ON "AgentCreditStatement"("tenantId") WHERE "status" = 'PENDING';

ALTER TABLE "AgentCreditStatement" ADD CONSTRAINT "AgentCreditStatement_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentCreditStatement" ADD CONSTRAINT "AgentCreditStatement_submittedById_fkey"
    FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentCreditStatement" ADD CONSTRAINT "AgentCreditStatement_reviewedById_fkey"
    FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
