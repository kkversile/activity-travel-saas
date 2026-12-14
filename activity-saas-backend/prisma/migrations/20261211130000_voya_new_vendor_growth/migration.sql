-- CreateEnum
CREATE TYPE "VendorSupportStatus" AS ENUM ('OPEN', 'WAITING_VENDOR', 'RESOLVED');

-- CreateEnum
CREATE TYPE "SocialProvider" AS ENUM ('FACEBOOK', 'INSTAGRAM', 'GOOGLE_BUSINESS', 'YOUTUBE');

-- CreateEnum
CREATE TYPE "SocialDeliveryStatus" AS ENUM ('SCHEDULED', 'SENDING', 'POSTED', 'FAILED', 'NEEDS_REVIEW', 'CANCELED');

-- CreateEnum
CREATE TYPE "WebsiteOrderStatus" AS ENUM ('CREATING', 'AWAITING_PAYMENT', 'CONFIRMED', 'EXPIRED', 'FAILED', 'REFUND_REQUIRED', 'REFUNDING', 'REFUNDED', 'REFUND_REVIEW');

-- CreateTable
CREATE TABLE "VendorSupportTicket" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "bookingId" TEXT,
    "subject" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "status" "VendorSupportStatus" NOT NULL DEFAULT 'OPEN',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorSupportTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorSupportMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "fromStaff" BOOLEAN NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorSupportMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorWebsite" (
    "tenantId" TEXT NOT NULL,
    "slug" TEXT,
    "draft" JSONB NOT NULL,
    "published" JSONB,
    "publishedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorWebsite_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "VendorWebsiteGateway" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "webhookKey" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VendorWebsiteGateway_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorWebsiteOrder" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "gatewayId" TEXT NOT NULL,
    "attempt" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "status" "WebsiteOrderStatus" NOT NULL DEFAULT 'CREATING',
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "holdId" TEXT NOT NULL,
    "providerOrderId" TEXT,
    "providerPaymentId" TEXT,
    "providerRefundId" TEXT,
    "bookingId" TEXT,
    "checkout" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorWebsiteOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorSocialOAuth" (
    "stateHash" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "SocialProvider" NOT NULL,
    "verifier" TEXT,
    "targets" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "VendorSocialOAuth_pkey" PRIMARY KEY ("stateHash")
);

-- CreateTable
CREATE TABLE "VendorSocialConnection" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" "SocialProvider" NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "credentials" TEXT NOT NULL,
    "connectedBy" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorSocialConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorSocialPost" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "caption" TEXT NOT NULL,
    "mediaUrl" TEXT,
    "scheduledAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VendorSocialPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VendorSocialDelivery" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "status" "SocialDeliveryStatus" NOT NULL DEFAULT 'SCHEDULED',
    "nextAttempt" TIMESTAMP(3) NOT NULL,
    "claimedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "externalId" TEXT,
    "lastError" TEXT,
    "postedAt" TIMESTAMP(3),

    CONSTRAINT "VendorSocialDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VendorSupportTicket_code_key" ON "VendorSupportTicket"("code");

-- CreateIndex
CREATE INDEX "VendorSupportTicket_tenantId_updatedAt_idx" ON "VendorSupportTicket"("tenantId", "updatedAt");

-- CreateIndex
CREATE INDEX "VendorSupportTicket_status_updatedAt_idx" ON "VendorSupportTicket"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "VendorSupportMessage_ticketId_createdAt_idx" ON "VendorSupportMessage"("ticketId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "VendorWebsite_slug_key" ON "VendorWebsite"("slug");

-- CreateIndex
CREATE INDEX "VendorWebsiteGateway_tenantId_active_idx" ON "VendorWebsiteGateway"("tenantId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "VendorWebsiteOrder_quoteId_key" ON "VendorWebsiteOrder"("quoteId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorWebsiteOrder_holdId_key" ON "VendorWebsiteOrder"("holdId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorWebsiteOrder_providerOrderId_key" ON "VendorWebsiteOrder"("providerOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorWebsiteOrder_providerPaymentId_key" ON "VendorWebsiteOrder"("providerPaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorWebsiteOrder_providerRefundId_key" ON "VendorWebsiteOrder"("providerRefundId");

-- CreateIndex
CREATE UNIQUE INDEX "VendorWebsiteOrder_bookingId_key" ON "VendorWebsiteOrder"("bookingId");

-- CreateIndex
CREATE INDEX "VendorWebsiteOrder_status_expiresAt_idx" ON "VendorWebsiteOrder"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "VendorWebsiteOrder_tenantId_attempt_key" ON "VendorWebsiteOrder"("tenantId", "attempt");

-- CreateIndex
CREATE INDEX "VendorSocialOAuth_expiresAt_idx" ON "VendorSocialOAuth"("expiresAt");

-- CreateIndex
CREATE INDEX "VendorSocialConnection_tenantId_active_idx" ON "VendorSocialConnection"("tenantId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "VendorSocialConnection_tenantId_provider_externalId_key" ON "VendorSocialConnection"("tenantId", "provider", "externalId");

-- CreateIndex
CREATE INDEX "VendorSocialPost_tenantId_updatedAt_idx" ON "VendorSocialPost"("tenantId", "updatedAt");

-- CreateIndex
CREATE INDEX "VendorSocialDelivery_status_nextAttempt_idx" ON "VendorSocialDelivery"("status", "nextAttempt");

-- CreateIndex
CREATE UNIQUE INDEX "VendorSocialDelivery_postId_connectionId_key" ON "VendorSocialDelivery"("postId", "connectionId");

-- AddForeignKey
ALTER TABLE "VendorSupportTicket" ADD CONSTRAINT "VendorSupportTicket_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorSupportMessage" ADD CONSTRAINT "VendorSupportMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "VendorSupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorWebsite" ADD CONSTRAINT "VendorWebsite_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorWebsiteGateway" ADD CONSTRAINT "VendorWebsiteGateway_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "VendorWebsite"("tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorWebsiteOrder" ADD CONSTRAINT "VendorWebsiteOrder_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "VendorWebsite"("tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorWebsiteOrder" ADD CONSTRAINT "VendorWebsiteOrder_gatewayId_fkey" FOREIGN KEY ("gatewayId") REFERENCES "VendorWebsiteGateway"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorWebsiteOrder" ADD CONSTRAINT "VendorWebsiteOrder_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorSocialConnection" ADD CONSTRAINT "VendorSocialConnection_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorSocialPost" ADD CONSTRAINT "VendorSocialPost_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorSocialDelivery" ADD CONSTRAINT "VendorSocialDelivery_postId_fkey" FOREIGN KEY ("postId") REFERENCES "VendorSocialPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VendorSocialDelivery" ADD CONSTRAINT "VendorSocialDelivery_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "VendorSocialConnection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
