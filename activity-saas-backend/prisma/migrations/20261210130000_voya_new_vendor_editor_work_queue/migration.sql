ALTER TABLE "User" ADD COLUMN "staffRole" TEXT CHECK ("staffRole" IN ('SUPPLY', 'QC', 'OPERATIONS', 'FINANCE', 'REVENUE', 'AGENT_MANAGER'));
ALTER TABLE "ScheduleSlotTemplate" ADD COLUMN "defaultCapacity" INTEGER;
ALTER TABLE "ScheduleSlotTemplate" ADD CONSTRAINT "ScheduleSlotTemplate_defaultCapacity_check" CHECK ("defaultCapacity" >= 0);

CREATE TABLE "RatePlanCalendarPrice" (
  "ratePlanId" TEXT NOT NULL REFERENCES "RatePlan"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "scheduleTemplateId" TEXT NOT NULL REFERENCES "ScheduleTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "serviceDate" DATE NOT NULL,
  "slotKey" TEXT NOT NULL,
  "prices" JSONB NOT NULL,
  PRIMARY KEY ("ratePlanId", "scheduleTemplateId", "serviceDate", "slotKey")
);

CREATE TABLE "ScheduleCalendarOverride" (
  "scheduleTemplateId" TEXT NOT NULL REFERENCES "ScheduleTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "serviceDate" DATE NOT NULL,
  "slotKey" TEXT NOT NULL,
  "capacity" INTEGER CHECK ("capacity" >= 0),
  "closed" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("scheduleTemplateId", "serviceDate", "slotKey")
);

CREATE TABLE "AdminWorkItem" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "type" TEXT NOT NULL,
  "referenceId" TEXT NOT NULL,
  "assigneeId" TEXT,
  "checklist" JSONB,
  "decision" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decidedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "AdminWorkItem_type_referenceId_key" ON "AdminWorkItem"("type", "referenceId");
CREATE INDEX "AdminWorkItem_assigneeId_idx" ON "AdminWorkItem"("assigneeId");

-- Preserve the IDs and labels already referenced by older product revisions.
INSERT INTO "ActivityCategory" ("id", "code", "name", "displayOrder", "updatedAt")
SELECT gen_random_uuid(), c.code, c.name, c.rank, CURRENT_TIMESTAMP
FROM (VALUES
  ('ATTRACTIONS_LANDMARKS', 'Attractions & landmarks', 1),
  ('THEME_WATER_PARKS', 'Theme & water parks', 2),
  ('TOURS_SIGHTSEEING', 'Tours & sightseeing', 3),
  ('ADVENTURE', 'Adventure', 4),
  ('WATER_SPORTS_BEACH', 'Water sports & beach', 5),
  ('WILDLIFE_NATURE', 'Wildlife & nature', 6),
  ('CRUISES_BOAT_RIDES', 'Cruises & boat rides', 7),
  ('CULTURE_WORKSHOPS', 'Culture & workshops', 8),
  ('FOOD_DRINK', 'Food & drink', 9),
  ('WELLNESS', 'Wellness', 10),
  ('SHOWS_EVENTS', 'Shows & events', 11),
  ('TRANSFERS', 'Transfers', 12)
) AS c(code, name, rank)
ON CONFLICT ("code") DO UPDATE SET "name" = EXCLUDED."name", "displayOrder" = EXCLUDED."displayOrder", "updatedAt" = CURRENT_TIMESTAMP;

INSERT INTO "ActivitySubcategory" ("id", "categoryId", "code", "name", "displayOrder", "updatedAt")
SELECT gen_random_uuid(), c.id, s.code, s.name, s.rank, CURRENT_TIMESTAMP
FROM (VALUES
  ('ATTRACTIONS_LANDMARKS', 'MONUMENTS_FORTS', 'Monuments & forts', 1),
  ('ATTRACTIONS_LANDMARKS', 'MUSEUMS_GALLERIES', 'Museums & galleries', 2),
  ('ATTRACTIONS_LANDMARKS', 'TEMPLES_DARSHAN_PASSES', 'Temples & darshan passes', 3),
  ('ATTRACTIONS_LANDMARKS', 'VIEWPOINTS_OBSERVATION_DECKS', 'Viewpoints & observation decks', 4),
  ('ATTRACTIONS_LANDMARKS', 'ZOOS_AQUARIUMS', 'Zoos & aquariums', 5),
  ('ATTRACTIONS_LANDMARKS', 'GARDENS_PARKS', 'Gardens & parks', 6),
  ('ATTRACTIONS_LANDMARKS', 'LIGHT_SOUND_SHOWS', 'Light & sound shows', 7),
  ('THEME_WATER_PARKS', 'AMUSEMENT_PARKS', 'Amusement parks', 1),
  ('THEME_WATER_PARKS', 'WATER_PARKS', 'Water parks', 2),
  ('THEME_WATER_PARKS', 'SNOW_PARKS', 'Snow parks', 3),
  ('THEME_WATER_PARKS', 'ADVENTURE_PARKS', 'Adventure parks', 4),
  ('THEME_WATER_PARKS', 'INDOOR_PLAY_ZONES', 'Indoor play zones', 5),
  ('TOURS_SIGHTSEEING', 'CITY_TOURS', 'City tours', 1),
  ('TOURS_SIGHTSEEING', 'HERITAGE_WALKS', 'Heritage walks', 2),
  ('TOURS_SIGHTSEEING', 'DAY_TRIPS', 'Day trips', 3),
  ('TOURS_SIGHTSEEING', 'VILLAGE_RURAL_TOURS', 'Village & rural tours', 4),
  ('TOURS_SIGHTSEEING', 'PILGRIMAGE_TOURS', 'Pilgrimage tours', 5),
  ('TOURS_SIGHTSEEING', 'NIGHT_TOURS', 'Night tours', 6),
  ('TOURS_SIGHTSEEING', 'PHOTOGRAPHY_WALKS', 'Photography walks', 7),
  ('ADVENTURE', 'TREKKING_HIKING', 'Trekking & hiking', 1),
  ('ADVENTURE', 'PARAGLIDING', 'Paragliding', 2),
  ('ADVENTURE', 'BUNGEE_ZIPLINE', 'Bungee & zipline', 3),
  ('ADVENTURE', 'ROCK_CLIMBING_RAPPELLING', 'Rock climbing & rappelling', 4),
  ('ADVENTURE', 'RIVER_RAFTING', 'River rafting', 5),
  ('ADVENTURE', 'ATV_OFF_ROAD', 'ATV & off-road', 6),
  ('ADVENTURE', 'SKIING_SNOW_SPORTS', 'Skiing & snow sports', 7),
  ('ADVENTURE', 'HOT_AIR_BALLOON', 'Hot air balloon', 8),
  ('ADVENTURE', 'SKYDIVING', 'Skydiving', 9),
  ('WATER_SPORTS_BEACH', 'SCUBA_DIVING', 'Scuba diving', 1),
  ('WATER_SPORTS_BEACH', 'SNORKELLING', 'Snorkelling', 2),
  ('WATER_SPORTS_BEACH', 'PARASAILING', 'Parasailing', 3),
  ('WATER_SPORTS_BEACH', 'JET_SKI', 'Jet ski', 4),
  ('WATER_SPORTS_BEACH', 'BANANA_BUMPER_RIDES', 'Banana & bumper rides', 5),
  ('WATER_SPORTS_BEACH', 'KAYAKING_SUP', 'Kayaking & SUP', 6),
  ('WATER_SPORTS_BEACH', 'SEA_WALK', 'Sea walk', 7),
  ('WATER_SPORTS_BEACH', 'SURFING', 'Surfing', 8),
  ('WATER_SPORTS_BEACH', 'SPEED_BOAT_RIDES', 'Speed boat rides', 9),
  ('WILDLIFE_NATURE', 'JUNGLE_SAFARIS', 'Jungle safaris', 1),
  ('WILDLIFE_NATURE', 'BIRDWATCHING', 'Birdwatching', 2),
  ('WILDLIFE_NATURE', 'NATURE_WALKS', 'Nature walks', 3),
  ('WILDLIFE_NATURE', 'CAMPING_GLAMPING', 'Camping & glamping', 4),
  ('WILDLIFE_NATURE', 'STARGAZING', 'Stargazing', 5),
  ('CRUISES_BOAT_RIDES', 'HOUSEBOATS', 'Houseboats', 1),
  ('CRUISES_BOAT_RIDES', 'SHIKARA_RIDES', 'Shikara rides', 2),
  ('CRUISES_BOAT_RIDES', 'RIVER_CRUISES', 'River cruises', 3),
  ('CRUISES_BOAT_RIDES', 'SUNSET_DINNER_CRUISES', 'Sunset & dinner cruises', 4),
  ('CRUISES_BOAT_RIDES', 'FERRY_TICKETS', 'Ferry tickets', 5),
  ('CULTURE_WORKSHOPS', 'CULTURAL_DANCE_SHOWS', 'Cultural & dance shows', 1),
  ('CULTURE_WORKSHOPS', 'COOKING_CLASSES', 'Cooking classes', 2),
  ('CULTURE_WORKSHOPS', 'ART_CRAFT_WORKSHOPS', 'Art & craft workshops', 3),
  ('CULTURE_WORKSHOPS', 'POTTERY', 'Pottery', 4),
  ('CULTURE_WORKSHOPS', 'MUSIC_DANCE_CLASSES', 'Music & dance classes', 5),
  ('FOOD_DRINK', 'FOOD_WALKS', 'Food walks', 1),
  ('FOOD_DRINK', 'TEA_COFFEE_ESTATE_TOURS', 'Tea & coffee estate tours', 2),
  ('FOOD_DRINK', 'VINEYARD_TOURS', 'Vineyard tours', 3),
  ('FOOD_DRINK', 'BREWERY_TOURS', 'Brewery tours', 4),
  ('FOOD_DRINK', 'DINING_EXPERIENCES', 'Dining experiences', 5),
  ('WELLNESS', 'YOGA', 'Yoga', 1),
  ('WELLNESS', 'AYURVEDA_SPA', 'Ayurveda & spa', 2),
  ('WELLNESS', 'MEDITATION_RETREATS', 'Meditation retreats', 3),
  ('SHOWS_EVENTS', 'CONCERTS_LIVE_MUSIC', 'Concerts & live music', 1),
  ('SHOWS_EVENTS', 'COMEDY', 'Comedy', 2),
  ('SHOWS_EVENTS', 'NEW_YEAR_FESTIVAL_PARTIES', 'New Year & festival parties', 3),
  ('SHOWS_EVENTS', 'SPORTS_EVENTS', 'Sports events', 4),
  ('SHOWS_EVENTS', 'THEATRE', 'Theatre', 5),
  ('TRANSFERS', 'AIRPORT_TRANSFERS', 'Airport transfers', 1),
  ('TRANSFERS', 'POINT_TO_POINT', 'Point-to-point', 2),
  ('TRANSFERS', 'BOAT_FERRY_TRANSFERS', 'Boat & ferry transfers', 3)
) AS s(category, code, name, rank)
JOIN "ActivityCategory" c ON c.code = s.category
ON CONFLICT ("categoryId", "code") DO UPDATE SET "name" = EXCLUDED."name", "displayOrder" = EXCLUDED."displayOrder", "updatedAt" = CURRENT_TIMESTAMP;
