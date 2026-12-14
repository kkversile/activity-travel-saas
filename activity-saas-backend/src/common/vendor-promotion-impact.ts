import { Prisma, type PrismaClient } from '@prisma/client';

export async function vendorPromotionImpact(db: Pick<PrismaClient, '$queryRaw'>, promotionIds: string[]) {
  if (!promotionIds.length) return new Map<string, { bookings: number; sales: number }>();

  const rows = await db.$queryRaw<Array<{ promotionId: string; bookings: bigint; sales: string }>>`
    SELECT s."promotionContext" ->> 'vendorPromotionId' AS "promotionId",
           COUNT(*)::bigint AS "bookings", COALESCE(SUM(s."finalAmount"), 0)::text AS "sales"
    FROM "BookingEconomicsSnapshot" s
    JOIN "Booking" b ON b."id" = s."bookingId"
    JOIN "Promotion" p ON p."id" = s."promotionContext" ->> 'vendorPromotionId'
      AND p."productId" = b."productId"
    WHERE s."promotionContext" ->> 'vendorPromotionId' IN (${Prisma.join(promotionIds)})
    GROUP BY 1
  `;
  return new Map(rows.map(row => [row.promotionId, { bookings: Number(row.bookings), sales: Number(row.sales) }]));
}
