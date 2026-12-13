import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { AdminReportsService } from './admin-reports.service';
import { AdminReportsController } from './admin-reports.controller';

describe('Admin report access and date ranges', () => {
  const query = jest.fn();
  const reports = new AdminReportsController(new AdminReportsService({ $queryRaw: query } as unknown as PrismaService));
  const admin: AuthUser = { role: 'ADMIN', sub: 'operator', email: 'admin@example.test', tenantId: null };
  beforeEach(() => query.mockReset());

  it('offers the full library to a regular Admin and scopes the list and downloads for QC', async () => {
    const qc = { ...admin, staffRole: 'QC' };
    expect(reports.list(admin)).toHaveLength(10);
    expect(reports.list(qc).map(row => row.id)).toEqual(['qc', 'supply']);
    await expect(reports.download(qc, 'tax', '2026-01-01', '2026-01-31')).rejects.toThrow(ForbiddenException);
    expect(query).not.toHaveBeenCalled();
  });

  it.each([['2026-02-30', '2026-03-03'], ['2026-03-02', '2026-03-01'], ['2024-01-01', '2026-01-01']])(
    'rejects the invalid interval %s to %s before querying', async (from, to) => {
      await expect(reports.download(admin, 'revenue', from, to)).rejects.toThrow();
      expect(query).not.toHaveBeenCalled();
    });

  it('keeps headers on empty exports and rejects truncated downloads', async () => {
    query.mockResolvedValueOnce([]);
    expect(await reports.download(admin, 'supply', '2026-01-01', '2026-01-01')).toMatchObject({ columns: expect.arrayContaining(['Live products']), rows: [] });
    query.mockResolvedValueOnce(Array(10001).fill({ cells: [] }));
    await expect(reports.download(admin, 'revenue', '2026-01-01', '2026-01-31')).rejects.toThrow(/10,000 rows/);
  });
});
