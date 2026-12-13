CREATE TYPE "FinanceStatementSource" AS ENUM ('GATEWAY', 'MMT', 'WALLET');

CREATE TABLE "FinanceStatementComparison" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "requestId" TEXT NOT NULL,
    "source" "FinanceStatementSource" NOT NULL,
    "period" TEXT NOT NULL,
    "statementHash" TEXT NOT NULL,
    "statementRows" INTEGER NOT NULL,
    "voyaRows" INTEGER NOT NULL,
    "matchedRows" INTEGER NOT NULL,
    "differenceCount" INTEGER NOT NULL,
    "differences" JSONB NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "FinanceStatementComparison_requestId_key" ON "FinanceStatementComparison"("requestId");
CREATE INDEX "FinanceStatementComparison_period_source_createdAt_id_idx"
    ON "FinanceStatementComparison"("period", "source", "createdAt", "id");
