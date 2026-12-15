import type { Prisma } from '@prisma/client';

const pendingOwnerInvitation = { role: 'OWNER', status: 'INVITED' } satisfies Prisma.VendorTeamInvitationWhereInput;
const activeAgencyOwner = { role: 'TRAVEL_AGENT', organizationRole: 'OWNER', active: true } satisfies Prisma.UserWhereInput;
const openAgencyStatuses = ['PENDING', 'CHANGES_REQUESTED'] as const;

export const agencyOwnerCounts = {
  vendorTeamInvitations: { where: pendingOwnerInvitation },
  users: { where: activeAgencyOwner },
} satisfies Prisma.TenantCountOutputTypeSelect;

// Older applications can exist without an owner invitation.
export const agencyApplicationReady = {
  kind: 'TRAVEL_AGENT',
  NOT: { vendorTeamInvitations: { some: pendingOwnerInvitation }, users: { none: activeAgencyOwner } },
} satisfies Prisma.TenantWhereInput;

export const agencyDirectoryApplications = {
  kind: 'TRAVEL_AGENT',
  OR: [
    { agentProfile: { is: { verificationStatus: { in: [...openAgencyStatuses] } } } },
    // The directory treats older agency records without a profile as applications.
    { agentProfile: { is: null } },
  ],
} satisfies Prisma.TenantWhereInput;

export function isAwaitingAgencyOwner(counts?: { vendorTeamInvitations: number; users: number }) {
  return Boolean(counts?.vendorTeamInvitations && counts.users === 0);
}

export function isOpenAgencyApplication(status?: string) {
  return openAgencyStatuses.some(openStatus => openStatus === status);
}
