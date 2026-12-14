import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { readAgentPerformanceReport } from './admin-agent-performance-report';

describe('agent performance tier progress', () => {
  const start = new Date('2026-01-01');
  const end = new Date('2026-04-01');
  const baseRow = { cells: ['agent', 'Example agency'], currentTier: 'Silver', nextTier: 'Gold', nextBand: '₹5 L – ₹25 L' };

  async function progress(overrides: { gmv: Prisma.Decimal | null; currentTier?: string | null; nextTier?: string | null; nextBand?: string | null }) {
    const query = jest.fn().mockResolvedValue([{ ...baseRow, ...overrides }]);
    const [row] = await readAgentPerformanceReport({ $queryRaw: query } as unknown as PrismaService, start, end, 1);
    expect(query.mock.calls[0]).toContainEqual(new Date('2025-04-01'));
    return row.slice(baseRow.cells.length);
  }

  it('calculates progress through the final report day using the approved lower bound', async () => {
    expect(await progress({ gmv: new Prisma.Decimal('250000') }))
      .toEqual([250000, '2026-03-31', 'Gold', 500000, 250000, 50, 'Below next tier minimum']);
  });

  it('keeps an exclusive threshold exclusive to the paise', async () => {
    const tier = { currentTier: 'Gold', nextTier: 'Platinum', nextBand: 'Above ₹25,00,000 / year' };
    expect(await progress({ ...tier, gmv: new Prisma.Decimal('2500000') }))
      .toEqual([2500000, '2026-03-31', 'Platinum', 2500000.01, 0.01, 99.99, 'Below next tier minimum']);
    expect(await progress({ ...tier, gmv: new Prisma.Decimal('2500000.01') }))
      .toEqual([2500000.01, '2026-03-31', 'Platinum', 2500000.01, 0, 100, 'GMV minimum reached']);
  });

  it.each(['By agreement', 'From ₹5,0', 'USD 25k+'])('keeps the target empty for an unspecified INR minimum (%s)', async nextBand => {
    expect(await progress({ gmv: new Prisma.Decimal('0'), nextBand }))
      .toEqual([0, '2026-03-31', 'Gold', null, null, null, 'Next tier minimum unavailable']);
  });

  it('shows the highest tier and leaves additional currency rows free of repeated progress', async () => {
    expect(await progress({ gmv: new Prisma.Decimal('0'), currentTier: 'Platinum', nextTier: null, nextBand: null }))
      .toEqual([0, '2026-03-31', null, null, null, null, 'Highest configured tier']);
    expect(await progress({ gmv: null })).toEqual([null, null, null, null, null, null, null]);
  });
});
