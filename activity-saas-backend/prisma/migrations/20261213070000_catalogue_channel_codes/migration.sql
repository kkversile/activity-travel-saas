ALTER TABLE "ActivityCategory" ADD COLUMN "mmtCategoryCode" TEXT;

UPDATE "ActivityCategory" AS c
SET "mmtCategoryCode" = mapping.mmt_code
FROM (VALUES
  ('ATTRACTIONS_LANDMARKS', 'ATTRACTION'),
  ('THEME_WATER_PARKS', 'THEME_PARK'),
  ('TOURS_SIGHTSEEING', 'TOUR'),
  ('ADVENTURE', 'ADVENTURE'),
  ('WATER_SPORTS_BEACH', 'WATER_SPORTS'),
  ('WILDLIFE_NATURE', 'WILDLIFE'),
  ('CRUISES_BOAT_RIDES', 'CRUISE'),
  ('CULTURE_WORKSHOPS', 'WORKSHOP'),
  ('FOOD_DRINK', 'FOOD'),
  ('WELLNESS', 'WELLNESS'),
  ('SHOWS_EVENTS', 'EVENT'),
  ('TRANSFERS', 'TRANSFER')
) AS mapping(code, mmt_code)
WHERE c.code = mapping.code;
