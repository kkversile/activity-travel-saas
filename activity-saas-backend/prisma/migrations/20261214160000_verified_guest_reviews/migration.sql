ALTER TABLE "VendorReview"
  ADD COLUMN "bookingId" TEXT REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "topics" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "photos" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "reportedAt" TIMESTAMP(3),
  ADD COLUMN "reportReason" TEXT,
  ADD COLUMN "moderatedAt" TIMESTAMP(3),
  ADD COLUMN "moderationNote" TEXT;
CREATE UNIQUE INDEX "VendorReview_bookingId_key" ON "VendorReview"("bookingId");
CREATE INDEX "VendorReview_status_reviewedAt_idx" ON "VendorReview"("status","reviewedAt");

CREATE TABLE "ReviewInvite" (
  "id" TEXT PRIMARY KEY,
  "bookingId" TEXT NOT NULL REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "ReviewInvite_bookingId_key" ON "ReviewInvite"("bookingId");
CREATE TABLE "ReviewDelivery" (
  "id" TEXT PRIMARY KEY,
  "inviteId" TEXT NOT NULL REFERENCES "ReviewInvite"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "channel" TEXT NOT NULL, "kind" TEXT NOT NULL,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "sentAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "state" TEXT NOT NULL DEFAULT 'QUEUED'
);
CREATE UNIQUE INDEX "ReviewDelivery_inviteId_channel_kind_key" ON "ReviewDelivery"("inviteId","channel","kind");
CREATE INDEX "ReviewDelivery_state_dueAt_idx" ON "ReviewDelivery"("state","dueAt");
ALTER TABLE "BookingTraveller" ADD COLUMN "reviewWhatsApp" BOOLEAN NOT NULL DEFAULT false;
