CREATE TABLE "VendorWebsiteManageLink" (
    "orderId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "pendingToken" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "nextAttempt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "deliveredAt" TIMESTAMP(3),
    CONSTRAINT "VendorWebsiteManageLink_pkey" PRIMARY KEY ("orderId"),
    CONSTRAINT "VendorWebsiteManageLink_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "VendorWebsiteOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "VendorWebsiteManageLink_tokenHash_key" ON "VendorWebsiteManageLink"("tokenHash");
CREATE INDEX "VendorWebsiteManageLink_nextAttempt_idx" ON "VendorWebsiteManageLink"("nextAttempt");
CREATE INDEX "VendorWebsiteManageLink_expiresAt_idx" ON "VendorWebsiteManageLink"("expiresAt");
