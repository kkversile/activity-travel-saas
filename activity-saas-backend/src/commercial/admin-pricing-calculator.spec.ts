import type { PrismaService } from '../prisma/prisma.service';
import { CommercialService } from './commercial.service';
import { CommercialController } from './commercial.controller';

describe('Admin pricing calculator', () => {
  it('uses the booking calculation with the selected channel and agency', async () => {
    const evaluateInternal = jest.fn().mockResolvedValue({ finalAmount: '1500.00' });
    const controller = new CommercialController({ evaluateInternal } as unknown as CommercialService);
    const selection = { serviceDate: '2026-12-24T12:00:00Z', ratePlanId: 'rp', units: 1, travellers: [] };
    await controller.pricePreview({ ...selection, channel: 'VOYA_WEB' });
    await controller.pricePreview({ ...selection, channel: 'VOYA_AGENT', agentTenantId: 'agency' });
    expect(evaluateInternal.mock.calls[0][0]).toMatchObject({ channel: 'VOYA_WEB', agentFacingRequired: false, serviceDate: new Date(selection.serviceDate) });
    expect(evaluateInternal.mock.calls[1][0]).toMatchObject({ channel: 'VOYA_AGENT', agentTenantId: 'agency', agentFacingRequired: true });
  });

  it('lists valid commission increases and intersects the offer with its commercial version', async () => {
    const from = '2090-01-01';
    const version = { id: 'v', effectiveFrom: new Date(from), effectiveTo: new Date('2090-02-01'),
      supplierCommissionPercent: 12, sourcePayload: { commissionBoost: { percent: 16, from: '2089-12-01', to: '2090-03-05', weekdays: ['MON'] } },
      ratePlan: { name: 'Adult', variant: { product: { productCode: 'P01', currentRevision: null, tenant: { name: 'River tours' } } } } };
    const prisma = { ratePlanCommercialVersion: { findMany: jest.fn().mockResolvedValue([
      version, { ...version, supplierCommissionPercent: 18 }, { ...version, effectiveTo: new Date('2080-01-01') },
    ]) } };
    const service = new CommercialService(prisma as unknown as PrismaService, {} as never, {} as never, {} as never);
    expect(await service.commissionBoosts()).toEqual([{ id: 'v', product: 'P01', vendor: 'River tours', plan: 'Adult', agreement: 12, offered: 16, from, to: '2090-02-01', weekdays: ['MON'], status: 'Scheduled' }]);
  });
});
