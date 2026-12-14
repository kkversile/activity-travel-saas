import { DistributionCatalogService } from './distribution-catalog.service';
import { DistributionAuthContext } from './distribution.types';

describe('channel category codes', () => {
  it.each([
    ['MMT', 'ADVENTURE', 'ADVENTURE'],
    ['MakeMyTrip', '  Adventure  ', 'ADVENTURE'],
    ['MMT', 'Label shared by two categories', null],
    ['MMT', 'Unknown category', null],
    ['VOYA_WEB', 'Adventure', undefined],
  ])('publishes the category for %s and revision value %s', async (channelCode, category, expected) => {
    const product = {
      status: 'LIVE', tenant: { kind: 'VENDOR', vendorProfile: { verificationStatus: 'VERIFIED' } },
      currentRevision: { status: 'PUBLISHED', category },
    };
    const prisma = {
      productChannelMapping: { findMany: jest.fn().mockResolvedValue([{ productId: 'product', product }]) },
      variantChannelMapping: { findMany: jest.fn().mockResolvedValue([]) },
      ratePlanChannelMapping: { findMany: jest.fn().mockResolvedValue([]) },
      activityCategory: { findMany: jest.fn().mockResolvedValue([
        { code: 'ADVENTURE', name: 'Adventure', mmtCategoryCode: 'ADVENTURE' },
        { code: 'OTHER_ONE', name: 'Label shared by two categories', mmtCategoryCode: 'FIRST' },
        { code: 'OTHER_TWO', name: 'Label shared by two categories', mmtCategoryCode: 'SECOND' },
      ]) },
    };
    const service = new DistributionCatalogService(prisma as any);
    const [result] = await service.products({ channelId: 'channel', channelCode } as DistributionAuthContext);
    expect(result.externalCategoryCode).toBe(expected);
    expect(prisma.activityCategory.findMany).toHaveBeenCalledTimes(channelCode === 'VOYA_WEB' ? 0 : 1);
  });
});
