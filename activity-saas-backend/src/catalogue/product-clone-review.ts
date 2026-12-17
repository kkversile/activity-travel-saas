import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { currentCloneAgreement, eligibleCloneVersion, cloneLocalDay } from './product-clone-pricing';

export const cloneReviewSections = ['LOCATION', 'ITINERARY', 'MEDIA', 'RATES', 'AVAILABILITY', 'FULFILMENT'] as const;
export type CloneReviewSection = typeof cloneReviewSections[number];

export const cloneLocationReviewSections = ['LOCATION', 'ITINERARY', 'MEDIA', 'RATES', 'AVAILABILITY', 'FULFILMENT'] as const;

export function cloneWarnings(value: Prisma.JsonValue) {
  const warnings = (value as { warnings?: unknown } | null)?.warnings;
  return Array.isArray(warnings) ? warnings.filter((warning): warning is string => typeof warning === 'string') : [];
}

export async function assertCloneReviewComplete(tx: Prisma.TransactionClient, productId: string) {
  const clone = await tx.productCloneRequest?.findUnique({ where: { targetProductId: productId }, select: { reviewRequired: true } });
  if (clone?.reviewRequired.length) throw new ConflictException({
    code: 'CLONE_REVIEW_REQUIRED', message: 'Confirm the remaining copied sections in the draft before submitting.',
    details: { sections: clone.reviewRequired },
  });
  return Boolean(clone);
}

export async function assertCloneCommercialCurrent(
  tx: Prisma.TransactionClient, product: { id: string; tenantId: string; currency: string }, editorV2: boolean,
) {
  const now = new Date();
  const today = cloneLocalDay(now, 'Asia/Kolkata');
  const agreement = await currentCloneAgreement(tx, product.tenantId, now);
  const plans = await tx.ratePlan.findMany({
    where: { status: 'ACTIVE', validTo: { gte: today }, variant: { productId: product.id, status: 'ACTIVE', archivedAt: null } },
    include: { commercialVersions: { where: {
      status: { in: ['ACTIVE', 'DRAFT'] }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: today } }],
    }, include: { travellerPrices: true } } },
  });
  for (const plan of plans) for (const rate of plan.commercialVersions) {
    const agreementPricing = (rate.sourcePayload as Prisma.JsonObject | null)?.agreementPricing === true;
    const commissionChanged = agreementPricing && rate.supplierModel === 'COMMISSIONABLE' &&
      (rate.supplierCommissionPercent == null || !rate.supplierCommissionPercent.equals(agreement?.defaultSupplierCommissionPercent ?? -1));
    if (commissionChanged || !eligibleCloneVersion(rate, product, plan, editorV2, agreement))
      throw new ConflictException({
        code: 'CLONE_RATE_REVIEW_REQUIRED',
        message: 'The cloned rates need to be saved against the current vendor agreement before this draft can continue.',
      });
  }
}
