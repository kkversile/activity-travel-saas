-- Prisma stores timestamps in UTC. Correct only generated demo dates that lost the IST day.
UPDATE "Payout"
SET "dueDate" = ("createdAt" + INTERVAL '5 hours 30 minutes')::date
WHERE "mockTransfer" = true
  AND "dueDate" = "createdAt"::date
  AND "dueDate" <> ("createdAt" + INTERVAL '5 hours 30 minutes')::date;
