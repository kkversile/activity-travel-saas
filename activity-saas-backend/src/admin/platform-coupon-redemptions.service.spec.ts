import { Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { PlatformCouponRedemptionsService } from './platform-coupon-redemptions.service';

describe('Platform coupon booking source evidence', () => {
  const reviewer: AuthUser = { sub: 'reviewer', role: 'SUPER_ADMIN', email: 'reviewer@example.test', tenantId: null };
  const booking = {
    channel: 'VOYA_WEB', distributionChannel: null, operationalSnapshot: null, websiteOrder: null,
    createdAt: new Date('2026-12-14T04:00:00Z'), amount: new Prisma.Decimal(1500),
    financialEvents: [{ id: 'funding', amount: new Prisma.Decimal(100), components: { promotionFunder: 'VOYA' } }],
  };

  it.each([
    { label: 'legacy website alias', source: { channel: ' Direct - Voya ' }, expectedChannel: 'DIRECT - VOYA', blocker: null },
    { label: 'first-party aliases agree', source: { distributionChannel: { code: 'VOYA_WEB' },
      operationalSnapshot: { channelSnapshot: { code: 'VOYA_APP' } } }, expectedChannel: 'VOYA_APP', blocker: null },
    { label: 'partner origin', source: { distributionChannel: { code: 'VOYA_WEB' },
      operationalSnapshot: { channelSnapshot: { code: 'MMT' } } }, expectedChannel: null, blocker: 'Use a Voya website or app' },
    { label: 'linked partner', source: { distributionChannel: { code: 'COASTAL_API' } },
      expectedChannel: null, blocker: 'Use a Voya website or app' },
    { label: 'vendor storefront order', source: { websiteOrder: { id: 'storefront-order' } },
      expectedChannel: null, blocker: 'This booking originated on a vendor storefront' },
  ])('checks $label before approval', async ({ source, expectedChannel, blocker }) => {
    const db = {
      platformCouponRedemption: { findFirst: jest.fn().mockResolvedValue({
        status: 'PENDING', reportedById: 'maker', bookingId: 'booking', fundingEventId: 'funding',
        amount: new Prisma.Decimal(100), coupon: { status: 'ACTIVE', approvedById: 'approver', discountType: 'FIXED',
          discountValue: new Prisma.Decimal(100), redeemedCount: 0 },
      }) },
      booking: { findFirst: jest.fn().mockResolvedValue({ ...booking, ...source }) },
    };
    const service = new PlatformCouponRedemptionsService(db as unknown as PrismaService, {} as AuditService);
    const result = await service.details(reviewer, 'coupon', 'evidence');
    expect(result.bookingEvidence?.channel ?? null).toEqual(expectedChannel);
    if (blocker) expect(result.approvalBlocker).toContain(blocker);
    else expect(result.approvalBlocker).toBeNull();
  });
});
