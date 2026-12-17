ALTER TABLE "DistributionProjectionFailure"
ADD COLUMN "affectedChannelIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Manual catalogue events retain the intended destinations in the outbox.
UPDATE "DistributionProjectionFailure" AS failure
SET "affectedChannelIds" = ARRAY(
  SELECT channel.id
  FROM "DistributionChannel" AS channel
  WHERE channel.id = failure."channelId"
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
        CASE WHEN jsonb_typeof(source.payload->'targets') = 'array'
          THEN source.payload->'targets' ELSE '[]'::jsonb END
      ) AS target
      WHERE target->>'channelId' = channel.id
    )
  ORDER BY channel.id
)
FROM "OutboxEvent" AS source
WHERE source.id = failure."sourceEventId"
  AND source."eventType" IN ('PRODUCT_FEED_REFRESH', 'PRODUCT_TEST_DATA_CHANGED');
