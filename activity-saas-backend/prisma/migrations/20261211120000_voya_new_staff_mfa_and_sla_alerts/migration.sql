ALTER TABLE "BookingSnapshot" ADD COLUMN "addOns" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "User" ADD COLUMN "staffSlaLead" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "StaffAuthenticator" (
  "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "secret" TEXT NOT NULL,
  "enabledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastCounter" INTEGER NOT NULL
);

CREATE TABLE "StaffEnrollmentTicket" (
  "userId" TEXT PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "StaffLoginChallenge" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "passwordProof" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "consumedAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "enrollmentProof" TEXT,
  "pendingSecret" TEXT
);
CREATE INDEX "StaffLoginChallenge_userId_createdAt_idx" ON "StaffLoginChallenge"("userId", "createdAt");
CREATE INDEX "StaffLoginChallenge_expiresAt_idx" ON "StaffLoginChallenge"("expiresAt");

CREATE TABLE "StaffSlaAlert" (
  "id" TEXT PRIMARY KEY,
  "recipientId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "workType" TEXT NOT NULL,
  "referenceId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "businessDate" DATE NOT NULL,
  "workingMinutes" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "readAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "StaffSlaAlert_recipientId_workType_referenceId_businessDate_key" ON "StaffSlaAlert"("recipientId", "workType", "referenceId", "businessDate");
CREATE INDEX "StaffSlaAlert_recipientId_readAt_createdAt_idx" ON "StaffSlaAlert"("recipientId", "readAt", "createdAt");
