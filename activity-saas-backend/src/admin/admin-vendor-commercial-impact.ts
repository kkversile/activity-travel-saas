import { Prisma, SupplierCommercialModel } from '@prisma/client';
import { roundCurrency } from '../commercial/commercial-calculator.service';
import { productionBookingSql } from '../common/booking-reporting';
import { PrismaService } from '../prisma/prisma.service';

type Terms = {
  model: SupplierCommercialModel | null;
  commissionPercent: Prisma.Decimal | null;
};
type Amount = { kind: 'GMV' | 'BASIS'; currency: string; amount: Prisma.Decimal; bookings: number };

export async function readVendorCommercialImpact(db: PrismaService, tenantId: string, current: Terms, proposed: Terms,
  canViewImpact: boolean, now = new Date()) {
  const from = new Date(now.getTime() - 90 * 86_400_000);
  const where = Prisma.sql`b."vendorTenantId" = ${tenantId} AND b."createdAt" >= ${from} AND b."createdAt" < ${now}
    AND ${productionBookingSql}`;
  const bothCommissionable = current.model === 'COMMISSIONABLE' && proposed.model === 'COMMISSIONABLE';
  const delta = bothCommissionable && current.commissionPercent != null && proposed.commissionPercent != null
    ? proposed.commissionPercent.minus(current.commissionPercent).div(100) : null;
  const includeImpact = canViewImpact && delta !== null;
  const impactQuery = includeImpact ? Prisma.sql`
      UNION ALL
      SELECT 'BASIS' AS kind, e.currency, sum(e."supplierGrossBasis") AS amount, count(*)::int AS bookings
      FROM "Booking" b
      JOIN "BookingEconomicsSnapshot" e ON e."bookingId" = b.id
      JOIN "RatePlanCommercialVersion" v ON v.id = e."ratePlanCommercialVersionId"
      WHERE ${where}
        AND b.status IN ('CONFIRMED', 'FULFILLED', 'REDEEMED', 'COMPLETED')
        AND e."supplierCommercialModel" = 'COMMISSIONABLE'
        AND v."sourcePayload"->'agreementPricing' = 'true'::jsonb
      GROUP BY e.currency` : Prisma.empty;
  const rows = await db.$queryRaw<Amount[]>`
    SELECT 'GMV' AS kind, b.currency, sum(b.amount) AS amount, count(*)::int AS bookings
    FROM "Booking" b WHERE ${where} GROUP BY b.currency ${impactQuery}
    ORDER BY kind, currency`;
  return {
    period: { from: from.toISOString(), to: now.toISOString() },
    gmv: rows.filter(row => row.kind === 'GMV').map(({ currency, amount, bookings }) => ({
      currency, amount: amount.toFixed(2), bookings,
    })),
    canViewImpact,
    impact: includeImpact ? rows.filter(row => row.kind === 'BASIS').map(row => ({
      currency: row.currency, bookings: row.bookings,
      supplierBasis: row.amount.toFixed(2),
      amount: roundCurrency(row.amount.times(delta)).toFixed(2),
    })) : null,
  };
}
