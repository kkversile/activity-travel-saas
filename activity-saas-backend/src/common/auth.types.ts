import { OrganizationRole, UserRole } from '@prisma/client';

export interface AuthUser {
  sub: string;
  sid?: string;
  email: string;
  fullName?: string;
  role: UserRole;
  tenantId: string | null;
  staffFactorVersion?: number;
  demoStaff?: boolean;
  staffRole?: string | null;
  organizationRole?: OrganizationRole | null;
  active?: boolean;
  mustChangePassword?: boolean;
  isImpersonating?: boolean;
  partnerSupportPreview?: boolean;
  impersonationExpiresAt?: string;
  impersonationSessionId?: string;
  impersonatorId?: string;
  impersonatorEmail?: string;
  impersonatorRole?: UserRole;
  impersonatorStaffRole?: string | null;
}
