ALTER TYPE "OrganizationRole" ADD VALUE IF NOT EXISTS 'CHECK_IN';
ALTER TABLE "VendorTeamInvitation" ADD COLUMN "fullName" TEXT, ADD COLUMN "mobile" TEXT;
ALTER TABLE "ReportSchedule" ADD COLUMN "teamKey" TEXT;
CREATE UNIQUE INDEX "ReportSchedule_teamKey_key" ON "ReportSchedule"("teamKey");
