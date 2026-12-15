ALTER TABLE "User" ADD COLUMN "lastActiveAt" TIMESTAMP(3);

UPDATE "User" AS staff
SET "lastActiveAt" = sessions.last_used
FROM (
  SELECT "userId", max("lastUsedAt") AS last_used
  FROM "PortalSession"
  WHERE role IN ('ADMIN', 'SUPER_ADMIN')
  GROUP BY "userId"
) AS sessions
WHERE staff.id = sessions."userId"
  AND staff.role IN ('ADMIN', 'SUPER_ADMIN')
  AND (staff."lastLoginAt" IS NULL OR staff."lastLoginAt" < sessions.last_used);
