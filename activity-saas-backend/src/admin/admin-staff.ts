import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';

export const staffDirectorySelect = {
  id: true, email: true, fullName: true, role: true, staffRole: true, active: true, lastLoginAt: true, lastActiveAt: true,
  authenticator: { select: { enabledAt: true } },
  staffEnrollmentTicket: { select: { expiresAt: true } },
} as const satisfies Prisma.UserSelect;

type StaffDirectoryRow = Prisma.UserGetPayload<{ select: typeof staffDirectorySelect }>;

export function staffDirectoryEntry(row: StaffDirectoryRow) {
  const { authenticator, staffEnrollmentTicket, lastActiveAt, ...staff } = row;
  const lastLoginAt = staff.lastLoginAt;
  return {
    ...staff,
    lastActiveAt: lastActiveAt && (!lastLoginAt || lastActiveAt > lastLoginAt) ? lastActiveAt : lastLoginAt,
    twoStepEnabled: Boolean(authenticator),
    setupExpiresAt: staffEnrollmentTicket?.expiresAt ?? null,
  };
}

export async function issueStaffSetup(tx: Prisma.TransactionClient, userId: string) {
  const setupCode = randomBytes(24).toString('base64url');
  const tokenHash = createHash('sha256').update(setupCode).digest('hex');
  const expiresAt = new Date(Date.now() + 7 * 86_400_000);
  await tx.staffEnrollmentTicket.upsert({
    where: { userId }, create: { userId, tokenHash, expiresAt }, update: { tokenHash, expiresAt },
  });
  return { setupCode, expiresAt };
}
