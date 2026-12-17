import { ForbiddenException } from '@nestjs/common';
import { AuthUser } from './auth.types';
import { hasPermission } from './permissions';

export const selectionRuleReviewType = 'SELECTION_RULE';
export const routedApprovalTypes = ['VENDOR_COMMERCIAL', 'PRICING_RULE', 'PLATFORM_COUPON', 'PRODUCT_MATCH', selectionRuleReviewType] as const;
export type RoutedApprovalType = typeof routedApprovalTypes[number];

export const canProposePlatformCoupon = (user: Pick<AuthUser, 'role' | 'staffRole'>) =>
  user.role === 'SUPER_ADMIN' || (user.role === 'ADMIN' && ['REVENUE', 'AGENT_MANAGER'].includes(user.staffRole ?? ''));

export const canProposeVendorCommercial = (user: Pick<AuthUser, 'role' | 'staffRole'>) =>
  user.role === 'SUPER_ADMIN' || (user.role === 'ADMIN' && (!user.staffRole || user.staffRole === 'SUPPLY'));

const reviewers: Record<RoutedApprovalType, string[]> = {
  VENDOR_COMMERCIAL: ['REVENUE'],
  PRICING_RULE: ['FINANCE'],
  PLATFORM_COUPON: [],
  PRODUCT_MATCH: ['QC'],
  [selectionRuleReviewType]: ['QC'],
};

export function canReviewApproval(user: Pick<AuthUser, 'role' | 'staffRole'>, type: RoutedApprovalType, superOnly = false) {
  if (type === selectionRuleReviewType && !superOnly) {
    return (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') && hasPermission(user, 'product.publish');
  }
  return user.role === 'SUPER_ADMIN' || (!superOnly && user.role === 'ADMIN' && reviewers[type].includes(user.staffRole || ''));
}

export function requireApprovalReviewer(user: AuthUser, type: RoutedApprovalType, superOnly = false) {
  if (!canReviewApproval(user, type, superOnly)) throw new ForbiddenException(superOnly ? 'A Super Admin must review this change.' : 'Your role cannot decide this approval.');
}

export function requiresSuperAdminForVendorChange(current: unknown, proposed: unknown) {
  return Math.abs(Math.round(Number(proposed ?? 0) * 10000) - Math.round(Number(current ?? 0) * 10000)) > 50000;
}
