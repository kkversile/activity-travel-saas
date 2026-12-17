CREATE TABLE "PortalSession" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "role" "UserRole" NOT NULL,
  "tenantId" TEXT,
  "staffFactorAt" TIMESTAMP(3),
  "demoStaff" BOOLEAN NOT NULL DEFAULT false,
  "device" TEXT NOT NULL,
  "persistent" BOOLEAN NOT NULL,
  "refreshHash" TEXT,
  "failedChecks" INTEGER NOT NULL DEFAULT 0,
  "rotation" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3) NOT NULL,
  "verifiedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "absoluteExpiry" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3)
);
CREATE INDEX "PortalSession_userId_revokedAt_idx" ON "PortalSession"("userId","revokedAt");
CREATE INDEX "PortalSession_expiresAt_idx" ON "PortalSession"("expiresAt");

-- Include admin resets, deactivation and account transfers in the same transaction.
CREATE FUNCTION voya_revoke_portal_sessions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "PortalSession" SET "revokedAt" = CURRENT_TIMESTAMP, "refreshHash" = NULL
    WHERE "userId" = NEW.id AND "revokedAt" IS NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER revoke_portal_sessions AFTER UPDATE ON "User" FOR EACH ROW
WHEN (OLD."passwordHash" IS DISTINCT FROM NEW."passwordHash" OR
      OLD."active" IS DISTINCT FROM NEW."active" OR
      OLD."role" IS DISTINCT FROM NEW."role" OR
      OLD."tenantId" IS DISTINCT FROM NEW."tenantId")
EXECUTE FUNCTION voya_revoke_portal_sessions();
