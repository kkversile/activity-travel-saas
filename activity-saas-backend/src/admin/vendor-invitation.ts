import { Prisma, UserRole } from '@prisma/client';
import type { AuthUser } from '../common/auth.types';
import { hasPermission } from '../common/permissions';
import { canProposeVendorCommercial } from '../common/work-queue-approval-roles';

export const activeSupplyManager = { role: UserRole.ADMIN, staffRole: 'SUPPLY', active: true } satisfies Prisma.UserWhereInput;

export const canAssignSupplyManager = (actor: AuthUser) =>
  canProposeVendorCommercial(actor) && hasPermission(actor, 'vendor.profile.edit');

export async function supplyManagerChoices(db: Pick<Prisma.TransactionClient, 'user'>) {
  const managers = await db.user.findMany({
    where: activeSupplyManager,
    select: { id: true, fullName: true, email: true }, orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
  });
  const names = new Map<string, number>();
  for (const { fullName } of managers) {
    const key = fullName.toLowerCase();
    names.set(key, (names.get(key) ?? 0) + 1);
  }
  return managers.map(({ id, fullName, email }) => ({
    id, fullName, ...((names.get(fullName.toLowerCase()) ?? 0) > 1 ? { email } : {}),
  }));
}

export function vendorInvitationPhone(input?: string | null) {
  const value = input?.trim().replace(/[\s()-]/g, '') ?? '';
  if (/^[6-9]\d{9}$/.test(value)) return '+91' + value;
  if (/^91[6-9]\d{9}$/.test(value)) return '+' + value;
  return /^\+[1-9]\d{9,14}$/.test(value) ? value : null;
}
