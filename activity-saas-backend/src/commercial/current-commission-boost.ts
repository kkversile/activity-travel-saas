import { Prisma } from '@prisma/client';

export const commissionBoostVersionWhere = {
  status: 'ACTIVE', supplierModel: 'COMMISSIONABLE', sourcePayload: { path: ['commissionBoost', 'percent'], gt: 0 },
  ratePlan: { status: 'ACTIVE', variant: { status: { not: 'ARCHIVED' }, product: { deletedAt: null, isTestData: false } } },
} satisfies Prisma.RatePlanCommercialVersionWhereInput;

type CommissionVersion = {
  sourcePayload: Prisma.JsonValue;
  supplierCommissionPercent: Prisma.Decimal | number | null;
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

export function commissionBoostTerms(sourcePayload: Prisma.JsonValue) {
  return (sourcePayload as { commissionBoost?: { percent?: number; from?: string; to?: string; weekdays?: string[] } } | null)?.commissionBoost;
}

export function currentCommissionBoost(version: CommissionVersion, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const boost = commissionBoostTerms(version.sourcePayload);
  const agreement = Number(version.supplierCommissionPercent);
  const offered = Number(boost?.percent);
  if (!boost || !(offered > agreement && offered <= 40)) return null;
  const from = [version.effectiveFrom.toISOString().slice(0, 10), boost.from].filter(Boolean).sort().pop()!;
  const lastEffectiveDay = version.effectiveTo ? new Date(+version.effectiveTo - 1).toISOString().slice(0, 10) : undefined;
  const to = [lastEffectiveDay, boost.to].filter(Boolean).sort()[0];
  if (to && (to < today || to < from)) return null;
  return { agreement, offered, from, to, weekdays: Array.isArray(boost.weekdays) ? boost.weekdays : [],
    status: from > today ? 'Scheduled' : 'In effect' };
}
