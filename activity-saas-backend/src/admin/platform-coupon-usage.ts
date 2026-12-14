import { Prisma, type PlatformCoupon } from '@prisma/client';

type CouponLimits = Pick<PlatformCoupon, 'id' | 'redeemedCount' | 'budgetAmount' | 'maxRedemptions'>;

export async function readPlatformCouponUsage(db: Prisma.TransactionClient, coupons: CouponLimits[]) {
  const totals = await db.platformCouponRedemption.groupBy({
    by: ['couponId', 'status', 'alreadyCounted'],
    where: { couponId: { in: coupons.map(coupon => coupon.id) }, status: { in: ['APPROVED', 'PENDING'] } },
    _count: { _all: true }, _sum: { amount: true },
  });
  const amounts = new Map(totals.map(total => [`${total.couponId}:${total.status}:${total.alreadyCounted}`, total]));
  return coupons.map(coupon => {
    const historical = amounts.get(coupon.id + ':APPROVED:true');
    const additional = amounts.get(coupon.id + ':APPROVED:false');
    const verifiedCount = (historical?._count._all ?? 0) + (additional?._count._all ?? 0);
    const bookings = Math.max(coupon.redeemedCount, historical?._count._all ?? 0) + (additional?._count._all ?? 0);
    const redemptionsWithoutAmount = bookings - verifiedCount;
    const spend = new Prisma.Decimal(historical?._sum.amount ?? 0).plus(additional?._sum.amount ?? 0);
    const verifiedSpend = spend.toFixed(2);
    const pendingRedemptions = (amounts.get(coupon.id + ':PENDING:true')?._count._all ?? 0)
      + (amounts.get(coupon.id + ':PENDING:false')?._count._all ?? 0);

    const overBudget = coupon.budgetAmount != null && spend.gt(coupon.budgetAmount);
    const budgetExhausted = coupon.budgetAmount != null && spend.gte(coupon.budgetAmount);
    const useLimitReached = coupon.maxRedemptions != null && bookings >= coupon.maxRedemptions;
    const budgetNeedsReconciliation = coupon.budgetAmount != null && redemptionsWithoutAmount > 0;
    const budgetRemaining = coupon.budgetAmount == null ? null
      : budgetExhausted ? '0.00'
      : budgetNeedsReconciliation ? null : new Prisma.Decimal(coupon.budgetAmount).minus(spend).toFixed(2);
    return {
      bookings, verifiedCount, verifiedSpend, redemptionsWithoutAmount, pendingRedemptions,
      budgetUsed: redemptionsWithoutAmount ? null : verifiedSpend,
      budgetRemaining, overBudget, budgetExhausted, useLimitReached, budgetNeedsReconciliation,
    };
  });
}

export function platformCouponActivationBlocker(
  coupon: Pick<PlatformCoupon, 'endsAt'>,
  usage: Awaited<ReturnType<typeof readPlatformCouponUsage>>[number],
  now = new Date(),
) {
  if (coupon.endsAt && coupon.endsAt < now) return 'The coupon’s validity period has ended.';
  if (usage.budgetExhausted) return 'This coupon has reached its budget.';
  if (usage.useLimitReached) return 'This coupon has reached its redemption limit.';
  if (usage.budgetNeedsReconciliation) return 'Reconcile historical coupon spend before activating this coupon.';
  return null;
}
