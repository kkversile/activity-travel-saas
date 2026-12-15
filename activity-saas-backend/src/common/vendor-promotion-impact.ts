import { Prisma, type PrismaClient } from '@prisma/client';

export async function vendorPromotionImpact(db: Pick<PrismaClient, '$queryRaw'>, promotionIds: string[]) {
  if (!promotionIds.length) return new Map<string, { bookings: number; sales: number; limitUses: number }>();

  // Quote capacity counts every recorded use. Booking and sales totals require a matching product.
  const rows = await db.$queryRaw<Array<{ promotionId: string; bookings: bigint; sales: string; limitUses: bigint }>>`
    SELECT s."promotionContext" ->> 'vendorPromotionId' AS "promotionId",
           COUNT(p."id")::bigint AS "bookings",
           COALESCE(SUM(s."finalAmount") FILTER (WHERE p."id" IS NOT NULL), 0)::text AS "sales",
           COUNT(*)::bigint AS "limitUses"
    FROM "BookingEconomicsSnapshot" s
    JOIN "Booking" b ON b."id" = s."bookingId"
    LEFT JOIN "Promotion" p ON p."id" = s."promotionContext" ->> 'vendorPromotionId'
      AND p."productId" = b."productId"
    WHERE s."promotionContext" ->> 'vendorPromotionId' IN (${Prisma.join(promotionIds)})
    GROUP BY 1
  `;
  return new Map(rows.map(row => [row.promotionId, {
    bookings: Number(row.bookings), sales: Number(row.sales), limitUses: Number(row.limitUses),
  }]));
}
