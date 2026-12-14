CREATE TABLE "SavedActivityLocationAlias" (
    "locationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    CONSTRAINT "SavedActivityLocationAlias_pkey" PRIMARY KEY ("locationId", "key"),
    CONSTRAINT "SavedActivityLocationAlias_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "SavedActivityLocation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SavedActivityLocationAlias_key_idx" ON "SavedActivityLocationAlias"("key");
