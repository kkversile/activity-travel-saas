DO $migration$
DECLARE
  setting_id TEXT;
  configured_languages JSONB;
BEGIN
  PERFORM pg_advisory_xact_lock(184723, 4);
  PERFORM pg_advisory_xact_lock(184723, 3);

  SELECT "id", "value" INTO setting_id, configured_languages
  FROM "global_settings"
  WHERE "tenantId" IS NULL AND "key" = 'PRODUCT_GUIDE_LANGUAGES'
  ORDER BY "createdAt", "id"
  LIMIT 1;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(configured_languages) = 'array'
      THEN configured_languages ELSE '[]'::jsonb END) AS item(value)
    WHERE lower(btrim(normalize(item.value, NFKC))) = 'japanese'
  ) THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM "global_settings"
    WHERE "tenantId" IS NULL AND "key" = 'catalogue.retired-reference-choices'
      AND "value"->'language' @> '["japanese"]'::jsonb
  ) AND NOT EXISTS (
    SELECT 1
    FROM "ProductRevision" r
    WHERE EXISTS (
      SELECT 1 FROM (
        SELECT unnest(r."guideLanguages") AS name
        UNION ALL
        SELECT r."sourcePayload" #>> '{prototype,guideLanguages}'
          WHERE jsonb_typeof(r."sourcePayload" #> '{prototype,guideLanguages}') = 'string'
        UNION ALL
        SELECT jsonb_array_elements_text(CASE
          WHEN jsonb_typeof(r."sourcePayload" #> '{prototype,guideLanguages}') = 'array'
          THEN r."sourcePayload" #> '{prototype,guideLanguages}' ELSE '[]'::jsonb END)
      ) languages
      CROSS JOIN LATERAL regexp_split_to_table(languages.name, '[,|]') AS token(value)
      WHERE lower(btrim(regexp_replace(normalize(token.value, NFKC), '[[:space:]]+', ' ', 'g'))) = 'japanese'
    )
  ) THEN
    RETURN;
  END IF;

  IF setting_id IS NULL THEN
    INSERT INTO "global_settings" ("id", "key", "value", "updatedAt")
    VALUES (gen_random_uuid()::text, 'PRODUCT_GUIDE_LANGUAGES', '["Japanese"]'::jsonb, CURRENT_TIMESTAMP);
  ELSE
    UPDATE "global_settings"
    SET "value" = CASE WHEN jsonb_typeof(configured_languages) = 'array'
      THEN configured_languages || '["Japanese"]'::jsonb
      ELSE jsonb_build_array(configured_languages, 'Japanese') END,
      "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = setting_id;
  END IF;
END
$migration$;
