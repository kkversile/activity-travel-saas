CREATE TABLE "OpenActivityLocation" (
    "id" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "aliases" TEXT[] NOT NULL,
    "aliasKeys" TEXT[] NOT NULL,
    "address" TEXT NOT NULL,
    "addressKey" TEXT NOT NULL,
    "locality" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "stateCode" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lon" DOUBLE PRECISION NOT NULL,
    "pinType" TEXT NOT NULL,
    "addressPrecision" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "license" TEXT NOT NULL,
    "licenseUrl" TEXT NOT NULL,
    "osmUrl" TEXT NOT NULL,
    "wikidataUrl" TEXT,
    "verification" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OpenActivityLocation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OpenActivityLocation_pin_fields_check" CHECK (
        "lat" BETWEEN 6 AND 38 AND "lon" BETWEEN 67 AND 98 AND
        "name" <> '' AND "nameKey" <> '' AND "address" <> '' AND "state" <> ''
    )
);

CREATE UNIQUE INDEX "OpenActivityLocation_sourceKey_key" ON "OpenActivityLocation"("sourceKey");
CREATE INDEX "OpenActivityLocation_nameKey_idx" ON "OpenActivityLocation"("nameKey");
CREATE INDEX "OpenActivityLocation_addressKey_idx" ON "OpenActivityLocation"("addressKey");
CREATE INDEX "OpenActivityLocation_aliasKeys_idx" ON "OpenActivityLocation" USING GIN ("aliasKeys");
