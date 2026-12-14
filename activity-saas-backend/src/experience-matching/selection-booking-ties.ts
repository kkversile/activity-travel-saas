import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

const indiaDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function usesDailyBookingTieBreak(allocation?: string, policy?: string, buyBoxPolicy?: string | null) {
  return (!allocation || allocation === 'WINNER_TAKES_ALL') && policy !== 'ADMIN_SELECTED' && buyBoxPolicy !== 'HIGHEST_BID';
}

export function tiedVendors(offers: ReadonlyArray<{ score: number; vendorId: string }>) {
  const firstVendorByScore = new Map<number, string>();
  const tied = new Set<string>();
  for (const { score, vendorId } of offers) {
    if (!vendorId || !Number.isFinite(score)) continue;
    const first = firstVendorByScore.get(score);
    if (first === undefined) firstVendorByScore.set(score, vendorId);
    else if (first !== vendorId) {
      tied.add(first);
      tied.add(vendorId);
    }
  }
  return tied;
}

export async function vendorBookingsToday(prisma: Pick<PrismaService, 'booking'>, vendors: ReadonlySet<string>, now = new Date()) {
  if (!vendors.size) return new Map<string, number>();
  const start = new Date(`${indiaDate.format(now)}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const qaFlag = ['qaOnlyTestFixture'];
  const rows = await prisma.booking.groupBy({
    by: ['vendorTenantId'],
    where: {
      recordType: 'CANONICAL',
      vendorTenantId: { in: [...vendors] },
      createdAt: { gte: start, lt: end },
      status: { notIn: ['CANCELLED', 'VENDOR_REJECTED', 'MANUAL_REJECTED', 'CONFIRMATION_EXPIRED'] },
      product: { isTestData: false },
      OR: [
        { operationalSnapshot: null },
        { operationalSnapshot: { productSnapshot: { path: qaFlag, equals: Prisma.AnyNull } } },
        { operationalSnapshot: { productSnapshot: { path: qaFlag, not: true } } },
      ],
    },
    _count: { _all: true },
  });
  const counts = new Map([...vendors].map(vendorId => [vendorId, 0]));
  for (const row of rows) counts.set(row.vendorTenantId, row._count._all);
  return counts;
}
