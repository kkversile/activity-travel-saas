import { PlatformCouponStatus, UserRole, type PlatformCoupon } from '@prisma/client';
import { simulationAvailable } from '../bookings/payment-flow';
import type { AuthUser } from '../common/auth.types';

type CouponTerms = Pick<PlatformCoupon, 'code' | 'status' | 'createdById' | 'createdAt' |
  'discountType' | 'discountValue' | 'budgetAmount' | 'maxRedemptions' | 'firstBookingOnly'>;

// DEMOQA10 is a one-use checkout test. This approval exception expires one week after submission.
export function canSelfApproveDemoCoupon(actor: AuthUser, coupon: CouponTerms) {
  return process.env.PORT === '4417' && simulationAvailable() &&
    actor.role === UserRole.SUPER_ADMIN && actor.demoStaff === true && !actor.isImpersonating &&
    actor.sub === process.env.VOYA_DEMO_SUPER_ADMIN_ID && actor.sub === coupon.createdById &&
    coupon.code === 'DEMOQA10' && coupon.status === PlatformCouponStatus.PENDING_APPROVAL &&
    coupon.createdAt.getTime() + 7 * 86_400_000 > Date.now() &&
    coupon.discountType === 'FIXED' && coupon.discountValue.equals(10) &&
    coupon.budgetAmount?.equals(10) === true && coupon.maxRedemptions === 1 && coupon.firstBookingOnly;
}
