CREATE TABLE "ProductMasterMatchRejection" (
    "productId" TEXT NOT NULL,
    "experienceMasterId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductMasterMatchRejection_pkey" PRIMARY KEY ("productId", "experienceMasterId")
);

CREATE INDEX "ProductMasterMatchRejection_experienceMasterId_idx" ON "ProductMasterMatchRejection"("experienceMasterId");

ALTER TABLE "ProductMasterMatchRejection" ADD CONSTRAINT "ProductMasterMatchRejection_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductMasterMatchRejection" ADD CONSTRAINT "ProductMasterMatchRejection_experienceMasterId_fkey"
    FOREIGN KEY ("experienceMasterId") REFERENCES "ExperienceMaster"("id") ON DELETE CASCADE ON UPDATE CASCADE;
