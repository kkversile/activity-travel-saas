import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '../common/auth.types';
import type { PrismaService } from '../prisma/prisma.service';
import { AdminReportsService } from './admin-reports.service';
import { AdminReportsController } from './admin-reports.controller';
import { readProductQcSummary } from './admin-product-qc-report';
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

  it('exports recorded revenue counts and reports total coverage across groups', async () => {
    const first = ['2026-12-15', 'VOYA_WEB', 'Kochi', 'TOURS', 'INR', 3, 6000, 150, 2];
    const second = ['2026-12-15', 'VOYA_AGENT', null, null, 'INR', 1, 1000, null, 0];
    query.mockResolvedValueOnce([{ cells: first }, { cells: second }]);
    const report = await reports.download(admin, 'revenue', '2026-12-15', '2026-12-15');
    expect(report.columns.slice(-2)).toEqual(['Voya revenue', 'Bookings with recorded revenue']);
    expect(report).toMatchObject({ rows: [first, second], revenueCoverage: { bookings: 4, recorded: 2 } });
  });

  it('exports attributable agency conversion alongside the existing volume counts', async () => {
    const cells = ['VY-P-101', 'Sunrise Kayak', 4, 8, 7, 175, 2, 1, 50];
    query.mockResolvedValueOnce([{ cells }]);
    const report = await reports.download(admin, 'funnel', '2026-01-01', '2026-01-31');
    expect(report.columns.slice(-4)).toEqual([
      'Agent portal bookings per 100 views', 'Agencies that viewed', 'Agencies that viewed then booked', 'Agency conversion (%)',
    ]);
    expect(report.rows).toEqual([cells]);
    await expect(reports.download({ ...admin, staffRole: 'QC' }, 'funnel', '2026-01-01', '2026-01-31'))
      .rejects.toThrow(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('exports feed failures separately from period API traffic without widening report access', async () => {
    const cells = ['MMT', null, null, null, null, null, null, null, 2, 1, '2025-12-31T00:00:00.000Z'];
    query.mockResolvedValueOnce([{ cells }]);
    const report = await reports.download(admin, 'channels', '2026-01-01', '2026-01-31');
    expect(report.columns.slice(-4)).toEqual([
      'Days with recorded API traffic', 'Open feed failures (at export)',
      'Open feed failures first seen in period', 'Oldest open feed failure (UTC)',
    ]);
    expect(report.rows).toEqual([cells]);
    await expect(reports.download({ ...admin, staffRole: 'SUPPLY' }, 'channels', '2026-01-01', '2026-01-31'))
      .rejects.toThrow(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('exports the cancellation reason separately from the refund handling and limits the report to refund viewers', async () => {
    const row = ['VY-101', 'ADMIN', 'VENDOR_OPERATIONAL', 'INR', 0, 4800, 4800, 'PENDING',
      null, null, null, null, null, 'Automatic', 'Vendor confirmation deadline expired.'];
    query.mockResolvedValueOnce([{ cells: row }]);
    const result = await reports.download({ ...admin, staffRole: 'FINANCE' }, 'refunds', '2026-01-01', '2026-01-01');
    expect(result.columns.slice(-2)).toEqual(['Finance review', 'Cancellation reason']);
    expect(result.columns).toHaveLength(row.length);
    expect(result.rows).toEqual([row]);
    await expect(reports.download({ ...admin, staffRole: 'SUPPLY' }, 'refunds', '2026-01-01', '2026-01-01'))
      .rejects.toThrow(ForbiddenException);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('evaluates completed QC against the policy in force at review and keeps direct publication out of SLA results', async () => {
    const friday = new Date('2026-12-11T11:30:00Z'); // Friday, 17:00 IST
    const monday = new Date('2026-12-14T05:30:00Z'); // Monday, 11:00 IST
    const returned = { productCode: 'VY-101', versionNumber: 2, submittedAt: friday, reviewedAt: monday,
      status: 'REJECTED', rejectionReason: 'Add a safety briefing.', reviewer: 'QC Reviewer',
      decision: 'Sent back', policy: { sla: { qcHours: 3 } } };
    query.mockResolvedValueOnce([
      returned,
      { ...returned, productCode: 'VY-102', status: 'SUPERSEDED', rejectionReason: null, decision: 'Approved',
        policy: { sla: { qcHours: 2 } } },
      { ...returned, productCode: 'VY-103', status: 'PUBLISHED', rejectionReason: null, submittedAt: monday,
        decision: 'Published directly' },
      { ...returned, productCode: 'VY-104', status: 'PUBLISHED', rejectionReason: null, submittedAt: null,
        reviewer: null, decision: null },
    ]);
    const data = await reports.download({ ...admin, staffRole: 'QC' }, 'qc', '2026-12-14', '2026-12-14');
    expect(data.columns.slice(-5)).toEqual(['Reviewer', 'Review decision', 'Working hours', 'SLA target at review (working hours)', 'SLA result']);
    expect(data.rows).toEqual([
      ['VY-101', 2, friday.toISOString(), monday.toISOString(), 66, 'REJECTED', 'Add a safety briefing.', 'QC Reviewer', 'Sent back', 3, 3, 'Within SLA'],
      ['VY-102', 2, friday.toISOString(), monday.toISOString(), 66, 'SUPERSEDED', null, 'QC Reviewer', 'Approved', 3, 2, 'Overdue'],
      ['VY-103', 2, monday.toISOString(), monday.toISOString(), 0, 'PUBLISHED', null, 'QC Reviewer', 'Published directly', null, null, 'Not applicable'],
      ['VY-104', 2, null, monday.toISOString(), null, 'PUBLISHED', null, null, null, null, null, 'Unrecorded'],
    ]);
  });

  it('uses completed reviews and the current target for the dashboard QC average', async () => {
    const friday = new Date('2026-12-11T11:30:00Z');
    const monday = new Date('2026-12-14T05:30:00Z');
    const summaryDb = {
      $queryRaw: jest.fn().mockResolvedValue([
        { submittedAt: friday, reviewedAt: monday, decision: 'Sent back' },
        { submittedAt: new Date('2026-12-14T04:30:00Z'), reviewedAt: monday, decision: 'Approved' },
        { submittedAt: friday, reviewedAt: monday, decision: 'Published directly' },
        { submittedAt: monday, reviewedAt: monday, decision: null },
        { submittedAt: null, reviewedAt: monday, decision: null },
      ]),
      globalSetting: { findUnique: jest.fn().mockResolvedValue({ value: { sla: { qcHours: 36 } } }) },
    };
    const summarize = () => readProductQcSummary(summaryDb as unknown as PrismaService, friday, monday);

    await expect(summarize()).resolves.toEqual({ averageQcHours: 2, qcTargetHours: 36 });
    summaryDb.$queryRaw.mockResolvedValueOnce([]);
    await expect(summarize()).resolves.toEqual({ averageQcHours: null, qcTargetHours: 36 });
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
