CREATE TYPE "SupportSource" AS ENUM ('VENDOR', 'AGENT', 'DISPUTE');
CREATE TYPE "SupportPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');
ALTER TYPE "VendorSupportStatus" ADD VALUE 'INVESTIGATING' BEFORE 'RESOLVED';

ALTER TABLE "VendorSupportTicket"
  ADD COLUMN "source" "SupportSource" NOT NULL DEFAULT 'VENDOR',
  ADD COLUMN "priority" "SupportPriority" NOT NULL DEFAULT 'MEDIUM',
  ADD COLUMN "assigneeId" TEXT,
  ADD COLUMN "firstResponseAt" TIMESTAMP(3),
  ADD COLUMN "resolvedAt" TIMESTAMP(3),
  ADD CONSTRAINT "VendorSupportTicket_assigneeId_fkey"
    FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "VendorSupportTicket" AS ticket
SET "firstResponseAt" = response."createdAt"
FROM (
  SELECT "ticketId", min("createdAt") AS "createdAt"
  FROM "VendorSupportMessage" WHERE "fromStaff"
  GROUP BY "ticketId"
) AS response
WHERE ticket.id = response."ticketId";

UPDATE "VendorSupportTicket" AS ticket
SET "resolvedAt" = resolution."createdAt"
FROM (
  SELECT "entityId", max("createdAt") AS "createdAt"
  FROM "AuditLog"
  WHERE "entityType" = 'VendorSupportTicket'
    AND "action" IN ('SUPPORT_TICKET_REPLIED', 'SUPPORT_TICKET_STATUS_CHANGED')
    AND "afterState"->>'status' = 'RESOLVED'
  GROUP BY "entityId"
) AS resolution
WHERE ticket.id = resolution."entityId" AND ticket.status = 'RESOLVED';

CREATE INDEX "VendorSupportTicket_source_status_updatedAt_idx" ON "VendorSupportTicket"("source", "status", "updatedAt");
CREATE INDEX "VendorSupportTicket_bookingId_source_status_idx" ON "VendorSupportTicket"("bookingId", "source", "status");
CREATE INDEX "VendorSupportTicket_assigneeId_idx" ON "VendorSupportTicket"("assigneeId");
CREATE INDEX "VendorSupportTicket_firstResponseAt_idx" ON "VendorSupportTicket"("firstResponseAt");
CREATE INDEX "VendorSupportTicket_resolvedAt_idx" ON "VendorSupportTicket"("resolvedAt");

CREATE UNIQUE INDEX "VendorSupportTicket_one_open_dispute"
ON "VendorSupportTicket"("bookingId") WHERE "source" = 'DISPUTE' AND "status" <> 'RESOLVED';
