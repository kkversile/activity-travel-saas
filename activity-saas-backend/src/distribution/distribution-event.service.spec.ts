import { DistributionEventType } from '@prisma/client';
import { DistributionEventProjectorService } from './distribution-event.service';

describe('DistributionEventProjectorService', () => {
  it('classifies simplified activity pricing invalidation as a rate change', () => {
    const service = new DistributionEventProjectorService({} as any);
    expect((service as any).classify({ eventType: 'ACTIVITY_PRICES_PROJECTIONS_INVALIDATE', aggregateType: 'Product' })).toBe(DistributionEventType.RATE_CHANGED);
  });
});

it('replays a manual product push only to its originally recorded channel feeds', async () => {
  const service = new DistributionEventProjectorService({} as any);
  const targets = [{ channelId: 'selected', externalResourceCode: 'SKU-1' }];
  const event = { eventType: 'PRODUCT_FEED_REFRESH', aggregateType: 'Product', aggregateId: 'product', payload: { targets } };
  expect((service as any).classify(event)).toBe(DistributionEventType.PRODUCT_CHANGED);
  expect(await (service as any).routes({}, event, DistributionEventType.PRODUCT_CHANGED)).toEqual(targets);
});
