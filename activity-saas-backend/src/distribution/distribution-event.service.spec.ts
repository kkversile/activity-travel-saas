import { DistributionEventType } from '@prisma/client';
import { DistributionEventProjectorService } from './distribution-event.service';

describe('DistributionEventProjectorService', () => {
  it('classifies simplified activity pricing invalidation as a rate change', () => {
    const service = new DistributionEventProjectorService({} as any);
    expect((service as any).classify({ eventType: 'ACTIVITY_PRICES_PROJECTIONS_INVALIDATE', aggregateType: 'Product' })).toBe(DistributionEventType.RATE_CHANGED);
  });

  it('retries the selected outstanding event without moving the general cursor', async () => {
    const event = { id: 'selected', eventType: 'MAPPING_CHANGED', aggregateType: 'DistributionChannel', aggregateId: 'channel',
      payload: { channelId: 'channel' }, createdAt: new Date('2026-12-13T08:00:00Z') };
    const cursor = { lastCreatedAt: new Date('2026-12-13T07:00:00Z'), lastEventId: 'earlier' };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      outboxEvent: { findMany: jest.fn().mockResolvedValue([event]) },
      distributionProjectionCursor: { findUnique: jest.fn().mockResolvedValue(cursor), upsert: jest.fn() },
      distributionChannel: { findUnique: jest.fn().mockResolvedValue({ id: 'channel' }) },
      distributionEvent: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      distributionProjectionFailure: { findUnique: jest.fn().mockResolvedValueOnce({ sourceEventId: event.id }).mockResolvedValue(null), deleteMany: jest.fn() },
    };
    const projector = new DistributionEventProjectorService({ $transaction: (action: (db: typeof tx) => unknown) => action(tx) } as never);
    await expect(projector.project(1, event.id)).resolves.toMatchObject({ inspected: 1, projected: 1, cursor });
    expect(tx.outboxEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: event.id }, take: 1 }));
    expect(tx.distributionProjectionCursor.upsert).not.toHaveBeenCalled();
    expect(tx.distributionProjectionFailure.deleteMany).toHaveBeenCalledWith({ where: { sourceEventId: { in: [event.id] } } });
    await expect(projector.project(1, event.id)).resolves.toMatchObject({ alreadyResolved: true });
    expect(tx.distributionEvent.createMany).toHaveBeenCalledTimes(1);
  });
});

it('replays a manual product push only to its originally recorded channel feeds', async () => {
  const service = new DistributionEventProjectorService({} as any);
  const targets = [{ channelId: 'selected', externalResourceCode: 'SKU-1' }];
  const event = { eventType: 'PRODUCT_FEED_REFRESH', aggregateType: 'Product', aggregateId: 'product', payload: { targets } };
  expect((service as any).classify(event)).toBe(DistributionEventType.PRODUCT_CHANGED);
  expect(await (service as any).routes({}, event, DistributionEventType.PRODUCT_CHANGED)).toEqual(targets);
});
