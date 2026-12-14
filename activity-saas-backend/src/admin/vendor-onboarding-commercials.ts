import { Prisma } from '@prisma/client';
import { requiresSuperAdminForVendorChange } from '../common/work-queue-approval-roles';

export const initialCommissionReviewLimit = 15;

export const initialVendorReviewSelect = {
  vendorOnboarding: { select: { status: true } },
  auditLogs: {
    where: { action: { in: ['VENDOR_ONBOARDING_APPROVED', 'VENDOR_VERIFIED', 'VENDOR_UNVERIFIED'] } },
    select: { id: true }, take: 1,
  },
} satisfies Prisma.TenantSelect;

type VendorReviewState = {
  vendorOnboarding: { status: string } | null;
  auditLogs: { id: string }[];
};

export function isInitialVendorReview(status: string | undefined, tenant?: VendorReviewState | null) {
  return (status === 'PENDING' || status === 'SUSPENDED') && Boolean(tenant?.vendorOnboarding &&
    tenant.vendorOnboarding.status !== 'APPROVED' && tenant.auditLogs.length === 0);
}

export function needsInitialCommissionReview(model: string | null | undefined, percent: unknown) {
  return model === 'COMMISSIONABLE' && Math.round(Number(percent ?? 0) * 10000) > initialCommissionReviewLimit * 10000;
}

export function vendorCommercialReviewNeedsSuperAdmin(
  current: unknown,
  proposed: { proposedSupplierModel: string; proposedCommissionPercent: unknown },
  initialReview: boolean,
) {
  return !(initialReview && needsInitialCommissionReview(proposed.proposedSupplierModel, proposed.proposedCommissionPercent))
    && requiresSuperAdminForVendorChange(current, proposed.proposedCommissionPercent);
}

export const pendingVendorCommercialSelect = {
  proposedSupplierModel: true, proposedCommissionPercent: true,
} satisfies Prisma.VendorCommercialChangeRequestSelect;

export async function hasUnapprovedInitialCommission(
  tx: Prisma.TransactionClient,
  tenantId: string,
  model: string | null,
  percent: Prisma.Decimal | null,
) {
  if (!needsInitialCommissionReview(model, percent)) return false;
  const approval = await tx.vendorCommercialChangeRequest.findFirst({
    where: { tenantId, status: 'APPROVED', proposedSupplierModel: 'COMMISSIONABLE', proposedCommissionPercent: percent, reviewedAt: { not: null },
      OR: [{ effectiveAt: null }, { appliedAt: { not: null } }],
    },
    select: { id: true },
  });
  return !approval;
}

// Serialize commercial decisions and activation for the same vendor.
export async function lockVendorReview(tx: Prisma.TransactionClient, tenantId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR NO KEY UPDATE`;
}
