CREATE TABLE "SavedActivityLocation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "addressKey" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lon" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SavedActivityLocation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SavedActivityLocation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SavedActivityLocation_tenantId_nameKey_lat_lon_key" ON "SavedActivityLocation"("tenantId", "nameKey", "lat", "lon");
CREATE INDEX "SavedActivityLocation_tenantId_addressKey_idx" ON "SavedActivityLocation"("tenantId", "addressKey");
