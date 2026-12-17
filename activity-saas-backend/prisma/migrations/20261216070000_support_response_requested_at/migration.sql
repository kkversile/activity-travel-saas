ALTER TABLE "VendorSupportTicket"
ADD COLUMN "firstResponseRequestedAt" TIMESTAMP(3);

UPDATE "VendorSupportTicket" SET "firstResponseRequestedAt" = "createdAt";

-- Ask vendor opens an outbound conversation. Its response timer starts with the first inbound message.
WITH outreach AS (
  SELECT DISTINCT "entityId" AS "ticketId" FROM "AuditLog"
  WHERE "entityType" = 'VendorSupportTicket' AND action = 'CHANNEL_FEED_VENDOR_REQUESTED'
), inbound AS (
  SELECT outreach."ticketId", min(message."createdAt") AS received
  FROM outreach LEFT JOIN "VendorSupportMessage" message
    ON message."ticketId" = outreach."ticketId" AND NOT message."fromStaff"
  GROUP BY outreach."ticketId"
)
UPDATE "VendorSupportTicket" ticket
SET "firstResponseRequestedAt" = inbound.received,
    "firstResponseAt" = CASE
      WHEN ticket."firstResponseAt" >= inbound.received THEN ticket."firstResponseAt"
      ELSE (
        SELECT min(reply."createdAt") FROM "VendorSupportMessage" reply
        WHERE reply."ticketId" = ticket.id AND reply."fromStaff" AND reply."createdAt" > inbound.received
      )
    END
FROM inbound WHERE ticket.id = inbound."ticketId";

ALTER TABLE "VendorSupportTicket"
ALTER COLUMN "firstResponseRequestedAt" SET DEFAULT CURRENT_TIMESTAMP;
