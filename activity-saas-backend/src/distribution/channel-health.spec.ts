import { EventEmitter } from 'node:events';
import { Prisma } from '@prisma/client';
import { DistributionService } from './distribution.service';
import { DistributionTraffic } from './distribution-traffic';
import { DistributionEventProjectorService } from './distribution-event.service';

describe('Channel health', () => {
  it('attributes historical booking codes and keeps currencies separate', async () => {
    const db = {
      distributionChannel: { findMany: jest.fn().mockResolvedValue([{ id: 'c', code: 'VOYA_AGENT', name: 'Voya Travel Agent Marketplace', type: 'PARTNER_API', active: true, contracts: [{ capabilities: ['CATALOG_READ'] }] }]) },
      productChannelMapping: { groupBy: jest.fn().mockResolvedValue([{ channelId: 'c', _count: 2 }]) },
      distributionEvent: { groupBy: jest.fn().mockResolvedValue([]) },
      distributionTrafficMinute: { groupBy: jest.fn().mockResolvedValue([{ channelId: 'c', _sum: { calls: 7, errors: 1 } }]) },
      distributionProjectionFailure: { findMany: jest.fn().mockResolvedValue([{ channelId: 'c', errorCode: 'PROJECTION_FAILED' }]) },
      booking: { groupBy: jest.fn().mockResolvedValue([
        { distributionChannelId: null, channel: 'VOYA_AGENT', currency: 'INR', _sum: { amount: new Prisma.Decimal('112.25') } },
        { distributionChannelId: 'c', channel: 'old', currency: 'INR', _sum: { amount: new Prisma.Decimal('15.10') } },
        { distributionChannelId: 'c', channel: 'VOYA_AGENT', currency: 'USD', _sum: { amount: new Prisma.Decimal('7') } },
        { distributionChannelId: null, channel: 'Direct - Voya', currency: 'INR', _sum: { amount: new Prisma.Decimal('19') } },
        { distributionChannelId: null, channel: 'RETIRED', currency: 'USD', _sum: { amount: new Prisma.Decimal('8') } },
      ]) },
    };
    const service = new DistributionService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const result = await service.channelHealth(true, true);
    expect(db.booking.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        product: { isTestData: false },
        OR: expect.arrayContaining([
          { operationalSnapshot: { is: null } },
          { operationalSnapshot: { is: { OR: [
            { productSnapshot: { path: ['qaOnlyTestFixture'], equals: Prisma.AnyNull } },
            { productSnapshot: { path: ['qaOnlyTestFixture'], not: true } },
          ] } } },
        ]),
      }),
    }));
    expect(result.channels[0]).toMatchObject({ name: 'Agent portal', type: 'INTERNAL_MARKETPLACE', products: 2, calls: 7, requestErrors: 1, syncErrors: 1, capabilities: ['CATALOG_READ'],
      gmv: [{ currency: 'INR', amount: '127.35' }, { currency: 'USD', amount: '7' }] });
    expect(result.legacySales).toEqual([{ code: 'VOYA_WEB', name: 'Website & app', type: 'DIRECT', gmv: [{ currency: 'INR', amount: '19' }] }, { code: 'RETIRED', name: 'RETIRED', type: null, gmv: [{ currency: 'USD', amount: '8' }] }]);
    db.booking.groupBy.mockClear();
    const restricted = await service.channelHealth(false, false);
    expect(restricted.channels[0].gmv).toBeNull(); expect(restricted.failures).toBeNull();
    expect(db.booking.groupBy).not.toHaveBeenCalled();
  });

  it('counts completed authenticated requests using the actual HTTP outcome', () => {
    const execute = jest.fn().mockResolvedValue(1);
    const traffic = new DistributionTraffic({ $executeRaw: execute } as never);
    const res = Object.assign(new EventEmitter(), { statusCode: 200 });
    const req: { distributionContext?: { channelId: string } } = {};
    traffic.use(req as never, res as never, jest.fn());
    req.distributionContext = { channelId: 'c' }; res.statusCode = 422; res.emit('finish');
    expect(execute.mock.calls[0].slice(1)).toEqual(['c', expect.any(Date), 1]);
    traffic.use({} as never, res as never, jest.fn()); res.emit('finish');
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('records all destinations of a rolled-back event and clears it on successful projection', async () => {
    const event = { id: 'source', eventType: 'PRODUCT_FEED_REFRESH', aggregateType: 'Product', aggregateId: 'product',
      payload: { targets: [{ channelId: 'first' }, { channelId: 'second' }, { channelId: 'third' }] }, createdAt: new Date() };
    const tx = { $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      outboxEvent: { findMany: jest.fn().mockResolvedValue([event]) },
      distributionProjectionCursor: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      distributionChannel: { findUnique: jest.fn().mockResolvedValue({ id: 'channel' }) },
      distributionEvent: { createMany: jest.fn().mockResolvedValueOnce({ count: 1 })
        .mockRejectedValueOnce(new Error('database failure')).mockResolvedValue({ count: 1 }) },
      distributionProjectionFailure: { upsert: jest.fn(), deleteMany: jest.fn() } };
    const projector = new DistributionEventProjectorService({ $transaction: (action: (db: typeof tx) => unknown) => action(tx) } as never);
    await expect(projector.project()).rejects.toThrow('database failure');
    expect(tx.distributionProjectionCursor.upsert).not.toHaveBeenCalled();
    expect(tx.distributionProjectionFailure.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ sourceEventId: 'source', channelId: 'second',
        affectedChannelIds: ['first', 'second', 'third'], errorCode: 'PROJECTION_FAILED' }),
    }));
    await expect(projector.project()).resolves.toMatchObject({ inspected: 1, projected: 3 });
    expect(tx.distributionEvent.createMany).toHaveBeenLastCalledWith(expect.objectContaining({ skipDuplicates: true }));
    expect(tx.distributionProjectionFailure.deleteMany).toHaveBeenCalledWith({ where: { sourceEventId: { in: ['source'] } } });
    expect(tx.distributionProjectionCursor.upsert).toHaveBeenCalledTimes(1);
  });
});
