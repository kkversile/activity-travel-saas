import { ConflictException, NotFoundException } from '@nestjs/common';
import { VendorReviewsService } from './vendor-reviews.service';

describe('VendorReviewsService', () => {
  const vendor = { sub: 'user-1', tenantId: 'tenant-1', role: 'VENDOR' } as any;

  it('lists only the active vendor tenant reviews and attaches current product names', async () => {
    const findMany = jest.fn().mockResolvedValue([{ id: 'review-1', rating: 5, product: { productCode: 'TA-1', currentRevision: { productName: 'Sunrise Trek' } } }]);
    const service = new VendorReviewsService({ vendorReview: { findMany } } as any, {} as any);

    const result = await service.list(vendor);

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: 'tenant-1', status: 'PUBLISHED' }, take: 200 }));
    expect(result[0]).toMatchObject({ rating: 5, productName: 'Sunrise Trek' });
  });

  it('rejects a review reply from another vendor tenant', async () => {
    const prisma: any = { $transaction: jest.fn((callback) => callback({ vendorReview: { findFirst: jest.fn().mockResolvedValue(null) } })) };
    const service = new VendorReviewsService(prisma, {} as any);
    await expect(service.reply(vendor, 'review-other', 'Thanks')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects a duplicate external review ID linked to another tenant', async () => {
    const prisma: any = {
      product: { findFirst: jest.fn().mockResolvedValue({ id: 'product-1' }) },
      $transaction: jest.fn((callback) => callback({ vendorReview: { findUnique: jest.fn().mockResolvedValue({ id: 'review-1', tenantId: 'tenant-2' }) } })),
    };
    const service = new VendorReviewsService(prisma, {} as any);
    await expect(service.ingest({ sub: 'admin-1', role: 'ADMIN' } as any, 'tenant-1', {
      source: 'MARKETPLACE', sourceReviewId: 'external-1', productId: 'product-1', rating: 5,
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('checks only published reviews in the permitted outlet and detects older removals and replies', async () => {
    const updatedAt = new Date();
    const aggregate = jest.fn()
      .mockResolvedValueOnce({ _count: { _all: 6, vendorReply: 2 }, _max: { updatedAt } })
      .mockResolvedValueOnce({ _count: { _all: 5, vendorReply: 2 }, _max: { updatedAt } })
      .mockResolvedValueOnce({ _count: { _all: 5, vendorReply: 3 }, _max: { updatedAt } });
    const resolve = jest.fn().mockResolvedValue({ outletIds: ['east'] });
    const service = new VendorReviewsService({ vendorReview: { aggregate } } as any, {} as any, { resolve } as any);
    const before = await service.revision(vendor, 'east');
    const hidden = await service.revision(vendor, 'east');
    expect(hidden).not.toEqual(before);
    expect(await service.revision(vendor, 'east')).not.toEqual(hidden);
    expect(resolve).toHaveBeenCalledWith(vendor, 'east', { aggregateRead: true });
    expect(aggregate).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: 'tenant-1', status: 'PUBLISHED', product: { outletId: { in: ['east'] } } },
    }));
  });

  it('counts every scoped review for the tabs and scans all 90-day batches for ratings and topics', async () => {
    const row = { rating: 5, title: 'Valley views', comment: 'Valley views and a helpful guide!' };
    const findMany = jest.fn().mockResolvedValueOnce(Array.from({ length: 500 }, (_, i) => ({ ...row, id: String(i) })))
      .mockResolvedValueOnce([{ id: 'last', rating: 3, title: null, comment: 'Wait at check-in' }]);
    const count = jest.fn().mockResolvedValueOnce(605).mockResolvedValueOnce(4);
    const resolve = jest.fn().mockResolvedValue({ outletIds: ['east'] });
    const service = new VendorReviewsService({ vendorReview: { findMany, count } } as any, {} as any, { resolve } as any);
    const result = await service.summary(vendor, 'east');
    const scope = { tenantId: 'tenant-1', status: 'PUBLISHED', product: { outletId: { in: ['east'] } } };
    expect(resolve).toHaveBeenCalledWith(vendor, 'east', { aggregateRead: true });
    expect(count).toHaveBeenCalledWith({ where: scope });
    expect(count).toHaveBeenCalledWith({ where: { ...scope, vendorReply: null } });
    const { gte, lte } = findMany.mock.calls[0][0].where.reviewedAt;
    expect(lte.getTime() - gte.getTime()).toBe(90 * 86400000);
    expect(findMany.mock.calls[1][0].where).toEqual({ ...scope, reviewedAt: { gte, lte }, id: { gt: '499' } });
    expect(result).toEqual({ total: 605, unanswered: 4, count: 501, average: 2503 / 501, distribution: [0, 0, 1, 0, 500],
      topics: [{ label: 'Valley views', count: 500, concern: false }, { label: 'Helpful guide', count: 500, concern: false }] });
  });

  it('keeps older unanswered reviews accessible even with no recent ratings', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const count = jest.fn().mockResolvedValue(210);
    const service = new VendorReviewsService({ vendorReview: { findMany, count } } as any, {} as any);
    expect(await service.summary(vendor)).toMatchObject({ count: 0, average: null, topics: [], unanswered: 210 });
    await service.list(vendor, undefined, true, 200);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { tenantId: 'tenant-1', status: 'PUBLISHED', vendorReply: null },
      orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }], skip: 200,
    }));
  });

  it('counts repeated complaints once per review and ignores negated delays', async () => {
    const findMany = jest.fn().mockResolvedValue(['Waited at check-in. Long wait at check-in.', 'The wait at check in was long',
      'No wait at check-in', 'Pickup was not late', 'Late pickup'].map(comment => ({ rating: 4, comment })));
    const service = new VendorReviewsService({ vendorReview: { findMany, count: jest.fn().mockResolvedValue(5) } } as any, {} as any);
    expect((await service.summary(vendor)).topics).toEqual([{ label: 'Check-in wait', count: 2, concern: true }]);
  });
});
