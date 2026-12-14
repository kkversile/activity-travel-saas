import { Prisma } from '@prisma/client';
import { productionBookingSql } from '../common/booking-reporting';
import type { PrismaService } from '../prisma/prisma.service';

type VendorBookingOutcome = { vendorId: string; confirmed: number; saved: number; declined: number; declineReason: string | null };

export function matchingBookingOutcomes(db: Pick<PrismaService, '$queryRaw'>, now: Date) {
  const from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  return db.$queryRaw<VendorBookingOutcome[]>(Prisma.sql`
    WITH confirmed AS (
      SELECT b."vendorTenantId" AS "vendorId",
        COALESCE(backup."nextVendor" = b."vendorTenantId" AND backup."priorVendor" <> backup."nextVendor", false) AS saved,
        product."experienceMasterId" IS NOT NULL AS mapped
      FROM "Booking" b
      JOIN "Product" product ON product.id = b."productId"
      LEFT JOIN LATERAL (
        SELECT assignment.metadata->>'fromVendorTenantId' AS "priorVendor",
          assignment.metadata->>'toVendorTenantId' AS "nextVendor"
        FROM "BookingEvent" assignment
        WHERE assignment."bookingId" = b.id AND assignment."eventType" = 'BOOKING_FAILOVER_SELECTED'
          AND assignment."createdAt" < ${now}
        ORDER BY assignment."createdAt" DESC, assignment.id DESC LIMIT 1
      ) backup ON true
      WHERE b."recordType" = 'CANONICAL' AND ${productionBookingSql}
        AND b."confirmedAt" >= ${from} AND b."confirmedAt" < ${now}
        AND b.status IN ('CONFIRMED', 'FULFILLED', 'REDEEMED', 'COMPLETED', 'NO_SHOW', 'WEATHER_RESCHEDULING', 'CUSTOMER_CHANGE_REQUESTED')
    ), wins AS (
      SELECT "vendorId", COUNT(*)::int AS confirmed, COUNT(*) FILTER (WHERE saved)::int AS saved
      FROM confirmed WHERE mapped OR saved GROUP BY "vendorId"
    ), decline_events AS (
      SELECT e."bookingId", e."createdAt", e.id, NULLIF(BTRIM(e.reason), '') AS reason,
        CASE WHEN e."eventType" = 'BOOKING_FAILOVER_SELECTED' THEN e.metadata->>'fromVendorTenantId'
          ELSE COALESCE(e.metadata->>'fromVendorTenantId', reassigned."priorVendor", b."vendorTenantId") END AS "vendorId"
      FROM "BookingEvent" e
      JOIN "Booking" b ON b.id = e."bookingId"
      JOIN "Product" product ON product.id = b."productId"
      LEFT JOIN LATERAL (
        SELECT assignment.metadata->>'fromVendorTenantId' AS "priorVendor"
        FROM "BookingEvent" assignment
        WHERE assignment."bookingId" = b.id AND assignment."eventType" = 'BOOKING_FAILOVER_SELECTED'
          AND assignment."createdAt" >= e."createdAt" AND assignment."createdAt" < ${now}
        ORDER BY assignment."createdAt" ASC, assignment.id ASC LIMIT 1
      ) reassigned ON e."eventType" IN ('VENDOR_REJECTED', 'VENDOR_DECLINED')
      WHERE e."createdAt" >= ${from} AND e."createdAt" < ${now}
        AND b."recordType" = 'CANONICAL' AND ${productionBookingSql}
        AND (
          (e."eventType" IN ('VENDOR_REJECTED', 'VENDOR_DECLINED')
            AND (product."experienceMasterId" IS NOT NULL OR reassigned."priorVendor" IS NOT NULL))
          OR (e."eventType" = 'BOOKING_FAILOVER_SELECTED' AND e."fromStatus" = 'PENDING_VENDOR_CONFIRMATION'
            AND e.metadata->>'failureType' = 'VENDOR_REJECTED')
        )
    ), unique_declines AS (
      SELECT DISTINCT ON ("bookingId", "vendorId") "vendorId", reason, "createdAt"
      FROM decline_events WHERE "vendorId" IS NOT NULL
      ORDER BY "bookingId", "vendorId", (reason IS NULL), "createdAt" DESC, id DESC
    ), declines AS (
      SELECT "vendorId", COUNT(*)::int AS declined FROM unique_declines GROUP BY "vendorId"
    ), reasons AS (
      SELECT DISTINCT ON ("vendorId") "vendorId", reason
      FROM unique_declines WHERE reason IS NOT NULL
      GROUP BY "vendorId", reason
      ORDER BY "vendorId", COUNT(*) DESC, MAX("createdAt") DESC, reason
    )
    SELECT COALESCE(wins."vendorId", declines."vendorId") AS "vendorId",
      COALESCE(wins.confirmed, 0) AS confirmed, COALESCE(wins.saved, 0) AS saved,
      COALESCE(declines.declined, 0) AS declined, reasons.reason AS "declineReason"
    FROM wins FULL JOIN declines USING ("vendorId")
    LEFT JOIN reasons ON reasons."vendorId" = COALESCE(wins."vendorId", declines."vendorId")
  `);
}
