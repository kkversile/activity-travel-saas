import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { AdminReportsService } from './admin-reports.service';
import { AdminReportsController } from './admin-reports.controller';
import type { ProductDestinationsService } from '../catalogue/product-destinations.service';

describe('Admin report access and date ranges', () => {
  const query = jest.fn();
  const reports = new AdminReportsController(new AdminReportsService({ $queryRaw: query } as unknown as PrismaService, {} as ProductDestinationsService));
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
    expect(await reports.download(admin, 'qc', '2026-01-01', '2026-01-01')).toMatchObject({ columns: expect.arrayContaining(['Review hours']), rows: [] });
    query.mockResolvedValueOnce(Array(10001).fill({ cells: [] }));
    await expect(reports.download(admin, 'revenue', '2026-01-01', '2026-01-31')).rejects.toThrow(/10,000 rows/);
  });

  it('exports configured supply gaps and merges legacy destination aliases while keeping distinct vendors', async () => {
    const kochi = { country: 'India', state: 'Kerala', city: 'Kochi' };
    const panaji = { country: 'India', state: 'Goa', city: 'Panaji' };
    const cities = { list: jest.fn().mockResolvedValue([kochi, { ...kochi, city: 'Cochin' }, panaji]) };
    const tx = {
      activityCategory: { findMany: jest.fn().mockResolvedValue([
        { code: 'ADVENTURE', name: 'Adventure', active: true },
        { code: 'FOOD_DRINK', name: 'Food & Drink', active: true },
        { code: 'LEGACY', name: 'Existing legacy category', active: false },
      ]) },
      product: { findMany: jest.fn().mockResolvedValue([
        { tenantId: 'vendor-one', currentRevision: { countryName: 'IN', stateName: 'Kerala', cityName: 'Cochin', category: 'ADVENTURE' } },
        { tenantId: 'vendor-one', currentRevision: { countryName: 'India', stateName: 'Kerala', cityName: 'Kochi', category: 'Adventure' } },
        { tenantId: 'vendor-two', currentRevision: { countryName: 'India', stateName: 'Kerala', cityName: 'KOCHI', category: 'Adventure' } },
        { tenantId: 'vendor-two', currentRevision: { countryName: 'India', stateName: 'Kerala', cityName: 'Bekal', category: 'LEGACY' } },
      ]) },
    };
    const db = { $transaction: (action: (client: typeof tx) => unknown) => action(tx) };
    const controller = new AdminReportsController(new AdminReportsService(db as unknown as PrismaService, cities as unknown as ProductDestinationsService));
    const data = await controller.download({ ...admin, staffRole: 'SUPPLY' }, 'supply');
    expect(data).toMatchObject({ gapCount: 3, asOf: expect.any(String) });
    expect(data.rows).toEqual([
      ['India', 'Goa', 'Panaji', 'Adventure', 0, 0, 'Gap'],
      ['India', 'Goa', 'Panaji', 'Food & Drink', 0, 0, 'Gap'],
      ['India', 'Kerala', 'Bekal', 'Existing legacy category', 1, 1, 'Covered'],
      ['India', 'Kerala', 'Kochi', 'Adventure', 3, 2, 'Covered'],
      ['India', 'Kerala', 'Kochi', 'Food & Drink', 0, 0, 'Gap'],
    ]);
    expect(tx.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      isTestData: false, outlet: { status: 'ACTIVE' }, currentRevision: { status: 'PUBLISHED' },
    }) }));
  });
});
