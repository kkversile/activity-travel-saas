CREATE TABLE "DistributionTrafficMinute" (
  "channelId" TEXT NOT NULL REFERENCES "DistributionChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "minute" TIMESTAMP(3) NOT NULL,
  "calls" INTEGER NOT NULL DEFAULT 0,
  "errors" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "DistributionTrafficMinute_pkey" PRIMARY KEY ("channelId", "minute")
);
CREATE INDEX "DistributionTrafficMinute_minute_idx" ON "DistributionTrafficMinute"("minute");

CREATE TABLE "DistributionProjectionFailure" (
  "sourceEventId" TEXT PRIMARY KEY,
  "channelId" TEXT,
  "resourceType" TEXT NOT NULL,
  "resourceId" TEXT NOT NULL,
  "errorCode" TEXT NOT NULL,
  "firstFailedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastFailedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "attempts" INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX "DistributionProjectionFailure_channelId_idx" ON "DistributionProjectionFailure"("channelId");
