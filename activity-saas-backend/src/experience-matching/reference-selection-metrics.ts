import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

export type ReferenceVendorMetrics = { rating: number | null; acceptance: number | null; decisions: number };

export async function referenceVendorMetrics(
  prisma: Pick<PrismaService, 'vendorReview' | '$queryRaw'>,
  vendorIds: string[],
  now: Date,
) {
  if (!vendorIds.length) return new Map<string, ReferenceVendorMetrics>();
  const start = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const vendors = Prisma.join(vendorIds);
  const realBooking = Prisma.sql`p."isTestData" = false AND NOT EXISTS (
    SELECT 1 FROM "BookingSnapshot" snapshot
    WHERE snapshot."bookingId" = b.id AND snapshot."productSnapshot"->'qaOnlyTestFixture' = 'true'::jsonb
  )`;
  const [ratings, decisions] = await Promise.all([
    prisma.vendorReview.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: vendorIds }, status: 'PUBLISHED', rating: { gte: 1, lte: 5 },
        reviewedAt: { lte: now }, product: { isTestData: false } },
      _avg: { rating: true },
    }),
    prisma.$queryRaw<{ vendorId: string; accepted: number; decisions: number }[]>`
      WITH outcomes AS (
        SELECT b."vendorTenantId" AS "vendorId", b."confirmedAt" IS NOT NULL AS accepted,
          COALESCE(b."confirmedAt",
            CASE WHEN b.status = 'VENDOR_REJECTED' THEN b."rejectedAt" END,
            CASE WHEN b.status = 'CONFIRMATION_EXPIRED' THEN b."expiredAt" END) AS "decidedAt"
        FROM "Booking" b
        JOIN "Product" p ON p.id = b."productId"
        WHERE b."vendorTenantId" IN (${vendors}) AND b."recordType" = 'CANONICAL'
          AND b."bookingMode" = 'VENDOR_CONFIRMATION' AND ${realBooking}
        UNION ALL
        SELECT e.metadata->>'fromVendorTenantId' AS "vendorId", false AS accepted,
          CASE WHEN e."fromStatus" = 'PENDING_VENDOR_CONFIRMATION' THEN e."createdAt"
            ELSE previous."createdAt" END AS "decidedAt"
        FROM "BookingEvent" e
        JOIN "Booking" b ON b.id = e."bookingId"
        JOIN "Product" p ON p.id = b."productId"
        LEFT JOIN LATERAL (
          SELECT prior."createdAt" FROM "BookingEvent" prior
          WHERE prior."bookingId" = e."bookingId" AND prior."toStatus" = e."fromStatus"
            AND prior."fromStatus" = 'PENDING_VENDOR_CONFIRMATION' AND prior."createdAt" <= e."createdAt"
            AND prior."eventType" IN ('VENDOR_REJECTED', 'VENDOR_API_FAILURE', 'CONFIRMATION_EXPIRED')
          ORDER BY prior."createdAt" DESC LIMIT 1
        ) previous ON e."fromStatus" IN ('VENDOR_REJECTED', 'CONFIRMATION_EXPIRED')
        WHERE e."eventType" = 'BOOKING_FAILOVER_SELECTED' AND e."createdAt" >= ${start} AND e."createdAt" < ${now}
          AND e.metadata->>'fromVendorTenantId' IN (${vendors}) AND b."recordType" = 'CANONICAL' AND ${realBooking}
          AND (e."fromStatus" IN ('VENDOR_REJECTED', 'CONFIRMATION_EXPIRED')
            OR (e."fromStatus" = 'PENDING_VENDOR_CONFIRMATION' AND e.metadata->>'failureType' IN ('VENDOR_REJECTED', 'VENDOR_API_FAILURE', 'VENDOR_CONFIRMATION_TIMEOUT')))
      )
      SELECT "vendorId", COUNT(*) FILTER (WHERE accepted)::int AS accepted, COUNT(*)::int AS decisions
      FROM outcomes WHERE "decidedAt" >= ${start} AND "decidedAt" < ${now} GROUP BY "vendorId"
    `,
  ]);
  const counts = new Map(decisions.map(row => [row.vendorId, row]));
  const publishedRatings = new Map(ratings.map(row => [row.tenantId, row._avg.rating]));
  return new Map(vendorIds.map(id => {
    const outcome = counts.get(id);
    return [id, { rating: publishedRatings.get(id) ?? null,
      acceptance: outcome ? (outcome.accepted / outcome.decisions) * 100 : null,
      decisions: outcome?.decisions ?? 0 }];
  }));
}
