import { Prisma } from '@prisma/client';
import { productionBookingSql } from '../common/booking-reporting';
import type { PrismaService } from '../prisma/prisma.service';

export type ReferenceVendorMetrics = { rating: number | null; acceptance: number | null; decisions: number };

export function vendorConfirmationDecisionsSql(start: Date, end: Date, vendorIds?: string[]) {
  const vendors = vendorIds ? Prisma.join(vendorIds) : undefined;
  const bookingVendor = vendors ? Prisma.sql`AND b."vendorTenantId" IN (${vendors})` : Prisma.empty;
  const priorVendor = vendors ? Prisma.sql`AND e.metadata->>'fromVendorTenantId' IN (${vendors})` : Prisma.empty;
  return Prisma.sql`
      WITH outcomes AS (
        SELECT b."vendorTenantId" AS "vendorId", b."confirmedAt" IS NOT NULL AS accepted,
          COALESCE(b."confirmedAt",
            CASE WHEN b.status = 'VENDOR_REJECTED' THEN b."rejectedAt" END,
            CASE WHEN b.status = 'CONFIRMATION_EXPIRED' THEN b."expiredAt" END) AS "decidedAt"
        FROM "Booking" b
        WHERE b."recordType" = 'CANONICAL' AND b."bookingMode" = 'VENDOR_CONFIRMATION'
          AND ${productionBookingSql} ${bookingVendor}
          AND (b."confirmedAt" >= ${start} OR b."rejectedAt" >= ${start} OR b."expiredAt" >= ${start})
        UNION ALL
        SELECT e.metadata->>'fromVendorTenantId' AS "vendorId", false AS accepted,
          CASE WHEN e."fromStatus" = 'PENDING_VENDOR_CONFIRMATION' THEN e."createdAt"
            ELSE previous."createdAt" END AS "decidedAt"
        FROM "BookingEvent" e
        JOIN "Booking" b ON b.id = e."bookingId"
        LEFT JOIN LATERAL (
          SELECT prior."createdAt" FROM "BookingEvent" prior
          WHERE prior."bookingId" = e."bookingId" AND prior."toStatus" = e."fromStatus"
            AND prior."fromStatus" = 'PENDING_VENDOR_CONFIRMATION' AND prior."createdAt" <= e."createdAt"
            AND prior."eventType" IN ('VENDOR_REJECTED', 'VENDOR_API_FAILURE', 'CONFIRMATION_EXPIRED')
          ORDER BY prior."createdAt" DESC LIMIT 1
        ) previous ON e."fromStatus" IN ('VENDOR_REJECTED', 'CONFIRMATION_EXPIRED')
        -- An earlier rejection or expiry belongs to its own date, even if reassignment happened later.
        WHERE e."eventType" = 'BOOKING_FAILOVER_SELECTED' AND e."createdAt" >= ${start}
          AND e.metadata->>'fromVendorTenantId' IS NOT NULL AND b."recordType" = 'CANONICAL'
          AND ${productionBookingSql} ${priorVendor}
          AND (e."fromStatus" IN ('VENDOR_REJECTED', 'CONFIRMATION_EXPIRED')
            OR (e."fromStatus" = 'PENDING_VENDOR_CONFIRMATION' AND e.metadata->>'failureType' IN ('VENDOR_REJECTED', 'VENDOR_API_FAILURE', 'VENDOR_CONFIRMATION_TIMEOUT')))
      )
      SELECT "vendorId", COUNT(*) FILTER (WHERE accepted)::int AS accepted, COUNT(*)::int AS decisions
      FROM outcomes WHERE "decidedAt" >= ${start} AND "decidedAt" < ${end} GROUP BY "vendorId"
    `;
}

async function referenceVendorDecisions(prisma: Pick<PrismaService, '$queryRaw'>, now: Date, vendorIds?: string[]) {
  const start = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  return prisma.$queryRaw<{ vendorId: string; accepted: number; decisions: number }[]>(
    vendorConfirmationDecisionsSql(start, now, vendorIds),
  );
}

export async function referenceVendorAcceptance(prisma: Pick<PrismaService, '$queryRaw'>, now: Date) {
  const rows = await referenceVendorDecisions(prisma, now);
  const decisions = rows.reduce((total, row) => total + row.decisions, 0);
  const accepted = rows.reduce((total, row) => total + row.accepted, 0);
  return { rate: decisions ? 100 * accepted / decisions : null, decisions };
}

export async function referenceVendorMetrics(
  prisma: Pick<PrismaService, 'vendorReview' | '$queryRaw'>,
  vendorIds: string[],
  now: Date,
) {
  if (!vendorIds.length) return new Map<string, ReferenceVendorMetrics>();
  const [ratings, decisions] = await Promise.all([
    prisma.vendorReview.groupBy({
      by: ['tenantId'],
      where: { tenantId: { in: vendorIds }, status: 'PUBLISHED', rating: { gte: 1, lte: 5 },
        reviewedAt: { lte: now }, product: { isTestData: false } },
      _avg: { rating: true },
    }),
    referenceVendorDecisions(prisma, now, vendorIds),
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
