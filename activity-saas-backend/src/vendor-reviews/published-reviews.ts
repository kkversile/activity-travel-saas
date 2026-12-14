import { Prisma } from '@prisma/client';
import { reviewSource } from './review-invite';

// Both public projections deliberately exclude imported reviews and internal moderation fields.
export const publishedReviews = {
  where: { status: 'PUBLISHED', moderatedAt: { not: null }, source: reviewSource,
    booking: { status: 'COMPLETED' } },
  orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }],
  take: 6,
  select: { rating: true, comment: true, reviewerName: true, reviewedAt: true, vendorReply: true, topics: true, photos: true },
} satisfies Prisma.VendorReviewFindManyArgs;
