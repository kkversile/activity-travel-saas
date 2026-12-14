import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { lockVendorReview } from '../admin/vendor-onboarding-commercials';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../outbox/outbox.service';

const businessDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Kolkata' });

export function vendorCommercialEffectiveAt(effectiveOn: string | undefined, now = new Date()) {
  if (effectiveOn == null) return null;
  const midnight = new Date(effectiveOn + 'T00:00:00+05:30');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveOn) || !Number.isFinite(midnight.getTime()) || businessDay.format(midnight) !== effectiveOn) {
    throw new BadRequestException('Enter a valid effective date.');
  }
  if (effectiveOn < businessDay.format(now)) throw new BadRequestException('Choose today or a future effective date in India.');
  return midnight;
}

export const scheduledVendorCommercialWhere = {
  status: 'APPROVED', effectiveAt: { not: null }, appliedAt: null,
} satisfies Prisma.VendorCommercialChangeRequestWhereInput;

export const scheduledVendorCommercialSelect = {
  id: true, proposedSupplierModel: true, proposedCommissionPercent: true, effectiveAt: true, reviewedById: true,
} satisfies Prisma.VendorCommercialChangeRequestSelect;

export function dueVendorCommercialWhere(now: Date) {
  return { ...scheduledVendorCommercialWhere, effectiveAt: { lte: now } } satisfies Prisma.VendorCommercialChangeRequestWhereInput;
}

// The lock also serializes the first pricing save on the effective day with the scheduler.
export async function applyDueVendorCommercialChange(
  tx: Prisma.TransactionClient, tenantId: string, audit: AuditService, outbox: OutboxService, asOf?: Date,
) {
  await lockVendorReview(tx, tenantId);
  const now = asOf ?? new Date();
  const change = await tx.vendorCommercialChangeRequest.findFirst({
    where: { tenantId, ...dueVendorCommercialWhere(now) }, select: scheduledVendorCommercialSelect,
  });
  if (!change) return;

  const before = await tx.vendorProfile.findUniqueOrThrow({
    where: { tenantId }, select: { defaultSupplierModel: true, defaultSupplierCommissionPercent: true },
  });
  await tx.vendorProfile.update({ where: { tenantId }, data: {
    defaultSupplierModel: change.proposedSupplierModel, defaultSupplierCommissionPercent: change.proposedCommissionPercent,
  } });
  await tx.vendorCommercialChangeRequest.update({ where: { id: change.id }, data: { appliedAt: now } });
  const terms = {
    supplierModel: change.proposedSupplierModel, commissionPercent: change.proposedCommissionPercent?.toString() ?? null,
    effectiveAt: change.effectiveAt?.toISOString() ?? null, appliedAt: now.toISOString(),
  };
  const action = 'VENDOR_COMMERCIAL_CHANGE_APPLIED';
  await audit.write(tx, { tenantId, action, entityType: 'VendorCommercialChangeRequest', entityId: change.id,
    beforeState: before, afterState: terms, metadata: { reviewedById: change.reviewedById } });
  await outbox.enqueue(tx, { tenantId, eventType: action, aggregateType: 'VendorCommercialChangeRequest', aggregateId: change.id, payload: terms });
}
