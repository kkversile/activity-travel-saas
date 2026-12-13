CREATE TYPE "AdminReportScheduleFormat" AS ENUM ('CSV', 'XLSX');
CREATE TYPE "AdminReportDeliveryStatus" AS ENUM ('SENDING', 'SENT', 'FAILED', 'ACCESS_REVOKED');

CREATE TABLE "AdminReportSchedule" (
    "userId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "format" "AdminReportScheduleFormat" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" "AdminReportDeliveryStatus",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AdminReportSchedule_pkey" PRIMARY KEY ("userId", "reportId"),
    CONSTRAINT "AdminReportSchedule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AdminReportSchedule_enabled_nextRunAt_idx" ON "AdminReportSchedule"("enabled", "nextRunAt");
