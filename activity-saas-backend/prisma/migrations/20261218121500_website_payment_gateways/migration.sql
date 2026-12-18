ALTER TABLE "VendorWebsiteGateway" ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'RAZORPAY', ADD COLUMN "mode" TEXT;
ALTER TABLE "VendorWebsiteOrder" ADD COLUMN "paymentSession" TEXT;
