import { SetMetadata } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { AuthUser } from '../common/auth.types';

export const PARTNER_SUPPORT_ROUTE = 'partner-support-route';
export const PartnerSupportRoute = () => SetMetadata(PARTNER_SUPPORT_ROUTE, true);

export function canStartPartnerSupport(actor: Pick<AuthUser, 'role' | 'staffRole'>, targetRole: UserRole) {
  if (targetRole !== UserRole.VENDOR && targetRole !== UserRole.TRAVEL_AGENT) return false;
  if (actor.role === UserRole.SUPER_ADMIN) return true;
  if (actor.role !== UserRole.ADMIN) return false;
  return actor.staffRole === 'OPERATIONS' ||
    (actor.staffRole === 'SUPPLY' && targetRole === UserRole.VENDOR) ||
    (actor.staffRole === 'AGENT_MANAGER' && targetRole === UserRole.TRAVEL_AGENT);
}
