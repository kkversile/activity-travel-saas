import { Prisma } from '@prisma/client';

export const productionBookingWhere = {
  mockPayment: false,
  vendorTenant: { kind: 'VENDOR' },
  product: { isTestData: false },
  // Missing JSON keys compare as SQL NULL, so include them explicitly.
  OR: [
    { operationalSnapshot: { is: null } },
    {
      operationalSnapshot: {
        is: {
          OR: [
            { productSnapshot: { path: ['qaOnlyTestFixture'], equals: Prisma.AnyNull } },
            { productSnapshot: { path: ['qaOnlyTestFixture'], not: true } },
          ],
        },
      },
    },
  ],
} satisfies Prisma.BookingWhereInput;

// SQL reports use b as the Booking alias. Match productionBookingWhere, including legacy bookings without snapshots.
export const productionBookingSql = Prisma.sql`NOT b."mockPayment" AND EXISTS (
  SELECT 1 FROM "Product" product WHERE product.id = b."productId" AND NOT product."isTestData"
) AND EXISTS (
  SELECT 1 FROM "Tenant" vendor WHERE vendor.id = b."vendorTenantId" AND vendor.kind = 'VENDOR'
) AND NOT EXISTS (
  SELECT 1 FROM "BookingSnapshot" snapshot
  WHERE snapshot."bookingId" = b.id
    AND snapshot."productSnapshot"->'qaOnlyTestFixture' = 'true'::jsonb
)`;
