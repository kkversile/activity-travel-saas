import { CommercialService } from './commercial.service';

const service = () => new CommercialService({} as any, {} as any, {} as any, {} as any);
describe('commercial scope integrity', () => {
  it('rejects a vendor scope carrying a product id', async () => await expect((service() as any).validateScope({ scopeType: 'VENDOR', vendorTenantId: 'v', productId: 'p' })).rejects.toThrow('Exactly one VENDOR scope id'));
  it('rejects GLOBAL with any target', async () => await expect((service() as any).validateScope({ scopeType: 'GLOBAL', agentTenantId: 'a' })).rejects.toThrow('GLOBAL rules cannot contain scope ids'));
  it('requires exactly one target for each non-global scope', async () => await expect((service() as any).validateScope({ scopeType: 'PRODUCT' })).rejects.toThrow('Exactly one PRODUCT scope id'));
  it('rejects a non-existent active agent group', async () => { const s = service(); (s as any).prisma.agentGroup = { findFirst: jest.fn().mockResolvedValue(null) }; await expect((s as any).validateScope({ scopeType: 'AGENT_GROUP', agentGroupId: 'g' })).rejects.toThrow('Active agent group not found'); });
  it('rejects a vendor tenant used as an agent scope', async () => { const s = service(); (s as any).prisma.tenant = { findUnique: jest.fn().mockResolvedValue({ kind: 'VENDOR' }) }; await expect((s as any).validateScope({ scopeType: 'AGENT', agentTenantId: 't' })).rejects.toThrow('travel-agent tenant'); });
  it('rejects a travel-agent tenant used as a vendor scope', async () => { const s = service(); (s as any).prisma.tenant = { findUnique: jest.fn().mockResolvedValue({ kind: 'TRAVEL_AGENT' }) }; await expect((s as any).validateScope({ scopeType: 'VENDOR', vendorTenantId: 't' })).rejects.toThrow('vendor tenant'); });

  it('requires a published listing for a category and full city, and rejects another scope alongside it', async () => {
    const categoryCity = { category: 'ADVENTURE', cityName: 'Munnar', stateName: 'Kerala', countryName: 'India' };
    const findFirst = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'revision-1' });
    const s = new CommercialService({ productRevision: { findFirst } } as any, {} as any, {} as any, {} as any) as any;
    await expect(s.validateScope({ scopeType: 'CATEGORY_CITY', categoryCity, productId: 'p' })).rejects.toThrow('Exactly one CATEGORY_CITY');
    await expect(s.validateScope({ scopeType: 'CATEGORY_CITY', categoryCity })).rejects.toThrow('Published category');
    await expect(s.validateScope({ scopeType: 'CATEGORY_CITY', categoryCity })).resolves.toMatchObject({ categoryCity });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
      status: 'PUBLISHED', AND: expect.arrayContaining([{ stateName: { equals: 'Kerala', mode: 'insensitive' } }]),
    }) }));
  });

  it('rejects an agent tier that is only available in a pending configuration', async () => {
    const findFirst = jest.fn().mockResolvedValue({ value: { tiers: [{ name: 'Gold' }] } });
    const s = new CommercialService({ globalSetting: { findFirst } } as any, {} as any, {} as any, {} as any) as any;
    await expect(s.validateScope({ scopeType: 'AGENT_TIER', agentTier: 'Platinum' })).rejects.toThrow('Approved agent tier');
    await expect(s.validateScope({ scopeType: 'AGENT_TIER', agentTier: 'Gold' })).resolves.toMatchObject({ agentTier: 'Gold' });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { tenantId: null, key: 'admin.agent-tiers' } }));
  });
});
