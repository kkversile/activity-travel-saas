import { Prisma } from '@prisma/client';

export const productionBookingWhere = {
  vendorTenant: { kind: 'VENDOR' },
  product: { isTestData: false },
  NOT: { operationalSnapshot: { is: { productSnapshot: { path: ['qaOnlyTestFixture'], equals: true } } } },
} satisfies Prisma.BookingWhereInput;
