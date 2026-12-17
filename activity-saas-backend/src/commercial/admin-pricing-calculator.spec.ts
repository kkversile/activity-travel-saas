import type { PrismaService } from '../prisma/prisma.service';
import { CommercialService } from './commercial.service';
import { CommercialController } from './commercial.controller';
import { CommercialCalculatorService } from './commercial-calculator.service';

describe('Admin pricing calculator', () => {
  it('uses the booking calculation with the selected channel and agency', async () => {
    const service = new CommercialService({} as PrismaService, {} as never, {} as never, {} as never);
    const evaluateInternal = jest.spyOn(service, 'evaluateInternal').mockResolvedValue({ finalAmount: '1500.00' } as never);
    const controller = new CommercialController(service);
    const selection = { serviceDate: '2026-12-24T12:00:00Z', ratePlanId: 'rp', units: 1, travellers: [] };
    await controller.pricePreview({ ...selection, channel: 'VOYA_WEB' });
    await controller.pricePreview({ ...selection, channel: 'VOYA_AGENT', agentTenantId: 'agency' });
    expect(evaluateInternal.mock.calls[0][0]).toMatchObject({ channel: 'VOYA_WEB', agentFacingRequired: false, serviceDate: new Date(selection.serviceDate) });
    expect(evaluateInternal.mock.calls[1][0]).toMatchObject({ channel: 'VOYA_AGENT', agentTenantId: 'agency', agentFacingRequired: true });
  });

  it('uses the selected service session for date and departure pricing, and keeps unmatched codes as estimates', async () => {
    const session = { serviceDate: new Date('2026-12-25'), startsAt: new Date('2026-12-25T02:30:00Z'),
      sessionKey: 'CHRISTMAS-MORNING', scheduleTemplateId: 'winter', slotTemplate: { slotCode: 'MORNING' } };
    const findMany = jest.fn().mockResolvedValueOnce([session]).mockResolvedValueOnce([])
      .mockResolvedValueOnce([session, session]).mockResolvedValueOnce([session]).mockResolvedValueOnce([]);
    const service = new CommercialService({ serviceSession: { findMany } } as unknown as PrismaService, {} as never, {} as never, {} as never);
    const evaluate = jest.spyOn(service, 'evaluateInternal').mockResolvedValue({ finalAmount: '1500.00' } as never);
    const selection = { serviceDate: '2026-12-24T21:00:00Z', ratePlanId: 'rp', units: 1, travellers: [],
      channel: 'VOYA_WEB', slotCode: 'CHRISTMAS-MORNING' };

    await expect(service.adminPricePreview(selection)).resolves.toMatchObject({
      previewSlot: { code: 'MORNING', matched: true, startsAt: session.startsAt },
    });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {
      serviceDate: session.serviceDate, status: 'OPEN', archivedAt: null,
      scheduleTemplate: { status: 'ACTIVE', archivedAt: null, ratePlanMappings: { some: { ratePlanId: 'rp', active: true } } },
      AND: [{ OR: [{ slotTemplateId: null }, { slotTemplate: { active: true, archivedAt: null } }] }],
      OR: [{ sessionKey: 'CHRISTMAS-MORNING' }, { slotTemplate: { slotCode: 'CHRISTMAS-MORNING' } }],
    }, take: 2 }));
    expect(evaluate.mock.calls[0][0]).toMatchObject({
      serviceDate: session.serviceDate, activityStartsAt: session.startsAt, scheduleTemplateId: 'winter', slotCode: 'MORNING', openDated: false,
    });

    await expect(service.adminPricePreview({ ...selection, slotCode: 'FUTURE' })).resolves.toMatchObject({
      previewSlot: { code: 'FUTURE', matched: false, startsAt: null },
    });
    expect(evaluate.mock.calls[1][0]).toMatchObject({ serviceDate: new Date(selection.serviceDate), slotCode: 'FUTURE' });
    expect(evaluate.mock.calls[1][0]).not.toHaveProperty('scheduleTemplateId');
    await expect(service.adminPricePreview(selection)).rejects.toThrow('More than one session matches');
    await expect(service.adminPricePreview({ ...selection, previewSessionId: 'selected' })).resolves.toMatchObject({
      previewSlot: { code: 'MORNING', matched: true, startsAt: session.startsAt },
    });
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'selected', serviceDate: session.serviceDate }),
    }));
    await expect(service.adminPricePreview({ ...selection, previewSessionId: 'closed' })).rejects.toThrow('The linked departure is no longer open');
    expect(evaluate).toHaveBeenCalledTimes(3);
  });

  it('preserves an open-dated catalogue quote before agency-specific terms', async () => {
    const service = new CommercialService({} as PrismaService, {} as never, {} as never, {} as never);
    const evaluate = jest.spyOn(service, 'evaluateInternal').mockResolvedValue({ finalAmount: '1500' } as never);
    const selection = { serviceDate: '2026-12-24T00:00:00Z', ratePlanId: 'rp', units: 1, travellers: [],
      channel: 'VOYA_AGENT', openDated: true, beforeAgencyTerms: true };
    await service.adminPricePreview(selection);
    expect(evaluate.mock.calls[0][0]).toMatchObject({ openDated: true, agentFacingRequired: false, channel: 'VOYA_AGENT' });
    await expect(service.adminPricePreview({ ...selection, agentTenantId: 'agent' })).rejects.toThrow('without selecting an agency or tier');
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  it('prices a tier before agency-specific terms and uses an approved tier rule when applicable', async () => {
    const version = { id: 'terms', status: 'ACTIVE', versionNumber: 1, effectiveFrom: new Date('2026-01-01'),
      currency: 'INR', pricingUnit: 'PER_PERSON', supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '20',
      bookingMode: 'INSTANT', supplierBaseAmount: '1000', travellerPrices: [{ travellerType: 'ADULT', amount: '1000' }],
      sourcePayload: { agreementPricing: true } };
    const rule = (id: string, kind: string, config: unknown, scope = {}) => ({
      id, kind, scopeType: 'GLOBAL', ...scope, versions: [{ id: id + '-v1', priority: 0, config }],
    });
    const commission = (commissionPercent: string) => ({ model: 'SELLING_PRICE_COMMISSION', commissionPercent });
    const db = {
      globalSetting: { findFirst: jest.fn().mockResolvedValue({ value: { tiers: [
        { name: 'Silver', commissionPercent: 4 }, { name: 'Gold', commissionPercent: 9 },
      ] } }) }, ratePlan: { findUnique: async () => ({ id: 'rp', variant: { productId: 'product', product: { tenantId: 'vendor' } } }) },
      ratePlanCommercialVersion: { findMany: async () => [version] },
      distributionChannel: { findUnique: async () => ({ id: 'agent-channel' }) },
      agentGroupMember: { findMany: jest.fn().mockResolvedValue([]) },
      agentCommercialProfile: { findUnique: jest.fn().mockResolvedValue({ tier: 'Gold' }) },
      commercialRule: { findMany: async () => [rule('tax', 'TAX', { mode: 'NONE', rate: '0' }),
        rule('platform', 'VOYA_REVENUE', { model: 'COMMISSION_PERCENT', percent: '12' }),
        rule('base-agent', 'AGENT_COMMERCIAL', commission('2')),
        rule('gold', 'AGENT_COMMERCIAL', commission('7'), { scopeType: 'AGENT_TIER', agentTier: 'Gold' }),
        rule('agency', 'AGENT_COMMERCIAL', commission('3'), { scopeType: 'AGENT', agentTenantId: 'agency' }),
        rule('allow', 'ELIGIBILITY', { decision: 'ALLOW' }),
      ] },
    };
    const service = new CommercialService(db as unknown as PrismaService, {} as never, {} as never, new CommercialCalculatorService());
    const input = { ratePlanId: 'rp', serviceDate: '2026-12-24T12:00:00Z', units: 1,
      travellers: [{ travellerType: 'ADULT' as const, quantity: 1 }], channel: 'VOYA_AGENT' };
    const silver = await service.adminPricePreview({ ...input, previewAgentTier: 'silver' });
    expect(silver).toMatchObject({ ready: true, previewAgentTier: 'Silver', finalAmount: '1000.00',
      agent: { commission: '40.00' }, commercialEligibility: 'NOT_APPLICABLE' });
    expect(silver.appliedRules).toContainEqual(expect.objectContaining({ ruleId: 'preview-agent-tier-default' }));
    const gold = await service.adminPricePreview({ ...input, previewAgentTier: 'Gold' });
    expect(gold).toMatchObject({ ready: true, previewAgentTier: 'Gold', finalAmount: '1000.00', agent: { commission: '70.00' } });
    expect(gold.appliedRules).toContainEqual(expect.objectContaining({ ruleVersionId: 'gold-v1' }));
    expect(db.agentGroupMember.findMany).not.toHaveBeenCalled();
    expect(db.agentCommercialProfile.findUnique).not.toHaveBeenCalled();
    const agency = await service.adminPricePreview({ ...input, agentTenantId: 'agency' });
    expect(agency).toMatchObject({ agent: { commission: '30.00' }, commercialEligibility: 'ALLOWED' });
    expect(agency).not.toHaveProperty('previewAgentTier');
    await expect(service.adminPricePreview({ ...input, previewAgentTier: 'Bronze' })).rejects.toMatchObject({ status: 400 });
    await expect(service.adminPricePreview({ ...input, channel: 'VOYA_WEB', previewAgentTier: 'Gold' })).rejects.toMatchObject({ status: 400 });
    await expect(service.adminPricePreview({ ...input, agentTenantId: 'agency', previewAgentTier: 'Gold' })).rejects.toMatchObject({ status: 400 });
  });

  it('applies the approved floor to the exact channel quote after fees, commission and voucher funding', async () => {
    const findUnique = jest.fn().mockResolvedValue({
      minimumNetMarginPercent: 5, websiteGatewayFeePercent: 2.5,
      pendingConfiguration: { minimumNetMarginPercent: 1, websiteGatewayFeePercent: 1 },
    });
    const db = { commercialGuardrailConfiguration: { findUnique } } as unknown as PrismaService;
    const service = new CommercialService(db, {} as never, {} as never, {} as never);
    const evaluateInternal = jest.spyOn(service, 'evaluateInternal').mockResolvedValue({
      ready: true, finalAmount: '1000.00', voya: { revenue: '90.00' }, agent: { commission: '15.00' },
      promotionFundingBreakdown: { VOYA: '10.00' }, quoteFingerprint: 'current-quote',
    } as never);
    const controller = new CommercialController(service);
    const input = { serviceDate: '2026-12-24T12:00:00Z', ratePlanId: 'rp', units: 1, travellers: [] };
    await expect(controller.pricePreview({ ...input, channel: 'VOYA_WEB' })).resolves.toMatchObject({
      ready: true, quoteFingerprint: 'current-quote',
      marginGuardrail: { status: 'FAIL', minimumPercent: 5, websiteGatewayFeePercent: 2.5,
        feeAmount: 25, netAmount: 40, netPercent: 4 },
    });
    await expect(controller.pricePreview({ ...input, channel: 'VOYA_API' })).resolves.toMatchObject({
      marginGuardrail: { status: 'PASS', feeAmount: 0, netAmount: 65, netPercent: 6.5 },
    });
    await expect(controller.pricePreview({ ...input, channel: 'VENDOR_WEBSITE' })).resolves.toMatchObject({
      marginGuardrail: { status: 'NOT_APPLICABLE', netAmount: null, feeAmount: null },
    });
    evaluateInternal.mockResolvedValue({ ready: false, finalAmount: '1000.00', voya: { revenue: '90.00' } } as never);
    await expect(controller.pricePreview({ ...input, channel: 'VOYA_WEB' })).resolves.toMatchObject({
      marginGuardrail: { status: 'UNVERIFIED', netAmount: null },
    });
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 'default' }, select: { minimumNetMarginPercent: true, websiteGatewayFeePercent: true },
    });
  });

  it('lists valid commission increases and intersects the offer with its commercial version', async () => {
    const from = '2090-01-01';
    const version = { id: 'v', effectiveFrom: new Date(from), effectiveTo: new Date('2090-02-01'),
      supplierCommissionPercent: 12, sourcePayload: { commissionBoost: { percent: 16, from: '2089-12-01', to: '2090-03-05', weekdays: ['MON'] } },
      ratePlan: { id: 'rp', name: 'Adult', validFrom: new Date('2089-12-01'), validTo: new Date('2090-01-21'), variant: { name: 'Tandem', product: { productCode: 'P01', currentRevision: null, tenant: { name: 'River tours' } } } } };
    const prisma = { ratePlanCommercialVersion: { findMany: jest.fn().mockResolvedValue([
      version, { ...version, supplierCommissionPercent: 18 }, { ...version, effectiveTo: new Date('2080-01-01') },
    ]) } };
    const service = new CommercialService(prisma as unknown as PrismaService, {} as never, {} as never, {} as never);
    expect(await service.commissionBoosts(['rp'])).toEqual([{ id: 'v', ratePlanId: 'rp', product: 'P01', vendor: 'River tours', plan: 'Adult', option: 'Tandem', agreement: 12, offered: 16, from, to: '2090-01-20', weekdays: ['MON'], status: 'Scheduled' }]);
    expect(prisma.ratePlanCommercialVersion.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ ratePlanId: { in: ['rp'] } }) }));
  });

  it('estimates the difference Voya keeps for the selected offer, accounting for the agent discount', async () => {
    const version = {
      id: 'boosted', status: 'ACTIVE', versionNumber: 1, effectiveFrom: new Date('2027-01-01'),
      currency: 'INR', pricingUnit: 'PER_PERSON', supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '15',
      bookingMode: 'INSTANT', supplierBaseAmount: '1000', travellerPrices: [{ travellerType: 'ADULT', amount: '1000' }],
      sourcePayload: { agreementPricing: true, commissionBoost: { percent: 20, from: '2027-01-01', to: '2027-01-31', weekdays: ['SAT'] } },
    };
    const rule = (kind: string, config: unknown, distributionChannelId?: string) => ({
      id: kind, kind, scopeType: 'GLOBAL', distributionChannelId,
      versions: [{ id: kind + '-version', priority: 0, config }],
    });
    const rules = [
      rule('VOYA_REVENUE', { model: 'COMMISSION_PERCENT', percent: '15' }),
      rule('TAX', { mode: 'NONE', rate: '0' }),
      rule('AGENT_COMMERCIAL', { model: 'NET_PLUS_MARKUP', markupAmount: '0' }, 'VOYA_AGENT'),
      rule('ELIGIBILITY', { decision: 'ALLOW' }, 'VOYA_AGENT'),
    ];
    const prisma = {
      ratePlan: { findUnique: async () => ({ id: 'rp', variant: { productId: 'product', product: { tenantId: 'vendor' } } }) },
      ratePlanCommercialVersion: { findMany: async () => [version] },
      commercialRule: { findMany: async () => rules },
      distributionChannel: { findUnique: async ({ where }: { where: { code: string } }) => ({ id: where.code }) },
      agentGroupMember: { findMany: async () => [] },
    };
    const controller = new CommercialController(new CommercialService(prisma as unknown as PrismaService, {} as never, {} as never, new CommercialCalculatorService()));
    const scenario = { ratePlanId: 'rp', serviceDate: '2027-01-02T12:00:00Z', travellers: [{ travellerType: 'ADULT' as const, quantity: 2 }],
      units: 1, channel: 'VOYA_WEB', commissionBoostVersionId: version.id, expectedBookings: 40 };
    const web = await controller.pricePreview(scenario);
    expect(web).toMatchObject({ ready: true, reasonCodes: [], commissionBoostPoints: 5, supplier: { commission: '400.00' },
      commissionBoostEstimate: { status: 'READY', currency: 'INR', perBooking: '100.00', expectedBookings: 40, total: '4000.00' } });
    const agent = await controller.pricePreview({ ...scenario, channel: 'VOYA_AGENT', agentTenantId: 'agency' });
    expect(agent).toMatchObject({ ready: true, agentBoostDiscount: '100.00',
      commissionBoostEstimate: { status: 'READY', perBooking: '0.00', total: '0.00' } });
    const ordinary = await controller.pricePreview({ ...scenario, commissionBoostVersionId: undefined });
    expect(ordinary.quoteFingerprint).toBe(web.quoteFingerprint);
    expect(ordinary).not.toHaveProperty('commissionBoostEstimate');
    await expect(controller.pricePreview({ ...scenario, expectedBookings: undefined }))
      .resolves.toMatchObject({ commissionBoostEstimate: { status: 'READY', perBooking: '100.00' } });
    await expect(controller.pricePreview({ ...scenario, serviceDate: '2027-01-03T12:00:00Z' }))
      .resolves.toMatchObject({ commissionBoostEstimate: { status: 'OUTSIDE_BOOST' } });
    await expect(controller.pricePreview({ ...scenario, commissionBoostVersionId: 'different-offer' }))
      .resolves.toMatchObject({ commissionBoostEstimate: { status: 'OUTSIDE_BOOST' } });
    await expect(controller.pricePreview({ ...scenario, travellers: [{ travellerType: 'CHILD', quantity: 1 }] }))
      .resolves.toMatchObject({ commissionBoostEstimate: { status: 'QUOTE_UNAVAILABLE' } });
  });
});
