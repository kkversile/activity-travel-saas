// Run with npx tsx scripts/verify-vendor-booking-queues.ts <outlet-id>.
// This exercises Prisma's PostgreSQL JSON-null semantics against an existing outlet.
import { strict as assert } from 'node:assert';
import { PrismaClient } from '@prisma/client';
import { scopedVendorQueues } from '../src/bookings/vendor-booking-queues';

const prisma = new PrismaClient();

async function verify(outletId: string) {
  assert(outletId, 'Pass an outlet ID to check');
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const scope = { outletId };
    const filters = await scopedVendorQueues(tx, scope, new Date());
    const total = await tx.booking.count({ where: scope });
    assert(total > 0, 'Choose an outlet with bookings');
    const queues = ['UPCOMING', 'PAST', 'CANCELLED'] as const;
    let sum = 0;
    for (const [index, name] of queues.entries()) {
      const count = await tx.booking.count({ where: { ...scope, ...filters[name] } });
      console.log(name, count);
      sum += count;
      for (const other of queues.slice(index + 1)) {
        const overlap = await tx.booking.count({ where: { ...scope, AND: [filters[name], filters[other]] } });
        assert.equal(overlap, 0, name + ' overlaps ' + other);
      }
    }
    assert.equal(sum, total, 'Primary queues must account for every booking');
    const recorded = { status: 'CANCELLED' as const, cancellation: { is: {
      calculationSnapshot: { path: ['policy'], equals: 'NO_SHOW' },
    } } };
    const missing = await tx.booking.count({ where: { ...scope, ...recorded, NOT: filters.PAST } });
    assert.equal(missing, 0, 'Recorded no-shows belong in Past');
    console.log('Verified', total, 'bookings');
  }, { isolationLevel: 'RepeatableRead', timeout: 30000 });
}

verify(process.argv[2]).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
