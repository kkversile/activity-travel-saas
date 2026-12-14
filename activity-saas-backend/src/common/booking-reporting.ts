import { Prisma } from '@prisma/client';

const qaSnapshotPath = ['qaOnlyTestFixture'];

export const testBookingWhere: Prisma.BookingWhereInput = {
  OR: [
    { mockPayment: true },
    { product: { isTestData: true } },
    { operationalSnapshot: { is: { productSnapshot: { path: qaSnapshotPath, equals: true } } } },
  ],
};

export const testBookingSelect = {
  mockPayment: true,
  product: { select: { isTestData: true } },
  operationalSnapshot: { select: { productSnapshot: true } },
} satisfies Prisma.BookingSelect;

export function isTestBooking(booking?: {
  mockPayment?: boolean;
  product?: { isTestData?: boolean } | null;
  operationalSnapshot?: { productSnapshot: Prisma.JsonValue } | null;
} | null) {
  if (booking?.mockPayment || booking?.product?.isTestData) return true;
  const snapshot = booking?.operationalSnapshot?.productSnapshot;
  return Boolean(snapshot && typeof snapshot === 'object' && 'qaOnlyTestFixture' in snapshot && snapshot.qaOnlyTestFixture === true);
}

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
            { productSnapshot: { path: qaSnapshotPath, equals: Prisma.AnyNull } },
            { productSnapshot: { path: qaSnapshotPath, not: true } },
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
