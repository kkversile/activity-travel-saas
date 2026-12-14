CREATE TABLE "DistributionTrafficDay" (
  "channelId" TEXT NOT NULL,
  "day" DATE NOT NULL,
  "calls" BIGINT NOT NULL DEFAULT 0,
  "errors" BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT "DistributionTrafficDay_pkey" PRIMARY KEY ("channelId", "day"),
  CONSTRAINT "DistributionTrafficDay_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "DistributionChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "DistributionTrafficDay_day_idx" ON "DistributionTrafficDay"("day");

INSERT INTO "DistributionTrafficDay" ("channelId", "day", "calls", "errors")
SELECT "channelId", minute::date, sum(calls), sum(errors)
FROM "DistributionTrafficMinute"
GROUP BY "channelId", minute::date;
