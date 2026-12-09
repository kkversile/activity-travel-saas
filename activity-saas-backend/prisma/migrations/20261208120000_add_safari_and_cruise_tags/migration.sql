-- Add tags to existing catalogues while preserving configured tags and their order.
INSERT INTO "ActivitySubcategory" ("id", "categoryId", "code", "name", "displayOrder", "updatedAt")
SELECT
  gen_random_uuid()::text,
  category."id",
  tag.code,
  tag.name,
  COALESCE((SELECT MAX(existing."displayOrder") FROM "ActivitySubcategory" existing WHERE existing."categoryId" = category."id"), -1) + 1,
  CURRENT_TIMESTAMP
FROM (VALUES
  ('ADVENTURE_WATER_SPORTS', 'JEEP_SAFARI', 'Jeep Safari'),
  ('CRUISES_FERRIES', 'BACKWATER_CRUISE', 'Backwater Cruise')
) AS tag(category_code, code, name)
JOIN "ActivityCategory" category ON category."code" = tag.category_code
ON CONFLICT ("categoryId", "code") DO NOTHING;
