import { DistributionCatalogService } from './distribution-catalog.service';
import { DistributionAuthContext } from './distribution.types';

describe('channel category codes', () => {
  it.each([
    ['MMT', 'ADVENTURE'],
    ['MakeMyTrip', 'ADVENTURE'],
    ['VOYA_WEB', undefined],
  ])('publishes the category for %s', async (channelCode, expected) => {
    const product = {
      status: 'LIVE', tenant: { kind: 'VENDOR', vendorProfile: { verificationStatus: 'VERIFIED' } },
      currentRevision: { status: 'PUBLISHED', category: 'ADVENTURE' },
    };
    const prisma = {
      productChannelMapping: { findMany: jest.fn().mockResolvedValue([{ productId: 'product', product }]) },
      variantChannelMapping: { findMany: jest.fn().mockResolvedValue([]) },
      ratePlanChannelMapping: { findMany: jest.fn().mockResolvedValue([]) },
      activityCategory: { findMany: jest.fn().mockResolvedValue([{ code: 'ADVENTURE', mmtCategoryCode: 'ADVENTURE' }]) },
    };
    const service = new DistributionCatalogService(prisma as any);
    const [result] = await service.products({ channelId: 'channel', channelCode } as DistributionAuthContext);
    expect(result.externalCategoryCode).toBe(expected);
    expect(prisma.activityCategory.findMany).toHaveBeenCalledTimes(expected ? 1 : 0);
  });
});
