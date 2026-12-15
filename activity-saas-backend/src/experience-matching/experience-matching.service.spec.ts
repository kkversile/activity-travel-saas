import { ExperienceMatchingService } from './experience-matching.service';

const admin = { sub: 'admin-1', role: 'ADMIN' } as any;
const superAdmin = { sub: 'super-1', role: 'SUPER_ADMIN' } as any;

function make() {
  const current = {
    id: 'rules-1', scope: 'VOYA_AGENT', status: 'LIVE',
    objective: 'MARGIN', priceWeight: 40, ratingWeight: 20,
    reliabilityWeight: 20, inventoryWeight: 10, contractWeight: 10,
    autoFailover: true, absorbPriceGap: 'LOWER_OF_50_OR_5_PERCENT',
    lockMinutes: 15, allocation: 'WINNER_TAKES_ALL', pendingConfiguration: null,
  };
  let pendingForApproval = false;
  const pendingConfiguration = { objective: 'MARGIN', priceWeight: 50, ratingWeight: 20, reliabilityWeight: 20, inventoryWeight: 10, contractWeight: 0, autoFailover: true, absorbPriceGap: 'LOWER_OF_50_OR_5_PERCENT', lockMinutes: 15, allocation: 'WINNER_TAKES_ALL' };
  const tx: any = {
    $queryRaw: jest.fn(),
    adminWorkItem: { upsert: jest.fn() },
    experienceSelectionRuleSet: {
      upsert: jest.fn().mockResolvedValue(current),
      findUnique: jest.fn().mockImplementation(() => Promise.resolve(pendingForApproval ? { ...current, pendingConfiguration, pendingUpdatedById: 'admin-1' } : current)),
      update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ ...current, ...data, pendingConfiguration: data.pendingUpdatedById ? data.pendingConfiguration : null, pendingUpdatedById: data.pendingUpdatedById ?? null })),
    },
    publicIdentifier: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn().mockImplementation(({ create }: any) => create) },
    publicIdentifierSequence: { upsert: jest.fn().mockResolvedValue({ lastValue: 1 }) },
  };
  const prisma: any = {
    experienceSelectionRuleSet: {
      upsert: jest.fn().mockResolvedValue(current),
      findFirst: jest.fn().mockResolvedValue(current),
      findUnique: jest.fn().mockResolvedValue(current),
      update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ ...current, ...data })),
    },
    $transaction: jest.fn((callback: any) => callback(tx)),
    publicIdentifier: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn() },
  };
  const audit: any = { write: jest.fn().mockResolvedValue(undefined) };
  return { service: new ExperienceMatchingService(prisma, audit), prisma, audit, tx, setPendingForApproval: () => { pendingForApproval = true; } };
}

describe('ExperienceMatchingService selection-rule governance', () => {
  it('prevents a normal admin from changing live rules without approval submission', async () => {
    const f = make();
    await expect(f.service.updateSelectionRules(admin, { scope: 'VOYA_AGENT', priceWeight: 50 })).rejects.toThrow('must submit');
    expect(f.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('stores a normal admin proposal separately while leaving the live rules active', async () => {
    const f = make();
    const result = await f.service.updateSelectionRules(admin, { scope: 'VOYA_AGENT', priceWeight: 50, contractWeight: 0, submitForApproval: true });
    expect(result.status).toBe('PENDING_APPROVAL');
    expect(result.pendingReviewId).toEqual(expect.any(String));
    expect(result.liveStatus).toBe('LIVE');
    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(f.tx.experienceSelectionRuleSet.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ pendingConfiguration: expect.objectContaining({ priceWeight: 50, contractWeight: 0 }), pendingUpdatedById: 'admin-1' }) }));
    expect(f.tx.experienceSelectionRuleSet.update.mock.calls[0][0].data.status).toBeUndefined();
    expect(f.audit.write).toHaveBeenCalledWith(f.tx, expect.objectContaining({ action: 'EXPERIENCE_SELECTION_RULES_SUBMITTED' }));
    expect(f.tx.publicIdentifier.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ entityType: 'SELECTION_RULE_SET', publicCode: 'SRS-01' }) }));
  });

  it('checks pending proposals under the same lock and keeps their first maker intact', async () => {
    const f = make();
    f.setPendingForApproval();
    await expect(f.service.updateSelectionRules(admin, { scope: 'VOYA_AGENT', priceWeight: 30, submitForApproval: true })).rejects.toThrow('already awaiting approval');
    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(f.tx.experienceSelectionRuleSet.update).not.toHaveBeenCalled();
    expect(f.audit.write).not.toHaveBeenCalled();
  });

  it('allows a different Admin or Super Admin to publish a proposal', async () => {
    const f = make();
    f.setPendingForApproval();
    await expect(f.service.approveSelectionRules({ sub: 'vendor-1', role: 'VENDOR' } as any, 'VOYA_AGENT')).rejects.toThrow('Only an Admin');
    await expect(f.service.approveSelectionRules(admin, 'VOYA_AGENT')).rejects.toThrow('different Admin');
    const result = await f.service.approveSelectionRules({ ...admin, sub: 'admin-2' }, 'VOYA_AGENT');
    expect(result.status).toBe('LIVE');
    expect(f.prisma.$transaction).toHaveBeenCalled();
    expect(f.audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'EXPERIENCE_SELECTION_RULES_APPROVED',
      beforeState: expect.objectContaining({ pendingConfiguration: expect.objectContaining({ priceWeight: 50 }) }),
      afterState: expect.objectContaining({ liveConfiguration: expect.objectContaining({ priceWeight: 50 }) }),
    }));
  });

  it('also allows a different Super Admin to publish an Admin proposal', async () => {
    const f = make();
    f.setPendingForApproval();
    const result = await f.service.approveSelectionRules(superAdmin, 'VOYA_AGENT');
    expect(result.status).toBe('LIVE');
  });

  it('rejects an exact queue proposal while retaining the approved rule and recording the note', async () => {
    const f = make();
    f.setPendingForApproval();
    const qc = { ...admin, sub: 'qc-1', staffRole: 'QC' };
    await expect(f.service.decideSelectionRuleReview(qc, 'rules-1', 'reject', ' ')).rejects.toThrow('Enter a reason');
    await expect(f.service.decideSelectionRuleReview(qc, 'rules-1', 'reject', 'Review at higher volume'))
      .resolves.toMatchObject({ status: 'LIVE', priceWeight: 40, pendingReviewId: null });
    expect(f.tx.adminWorkItem.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { type_referenceId: { type: 'SELECTION_RULE', referenceId: 'rules-1' } },
      update: expect.objectContaining({ decision: 'REJECTED', decidedById: 'qc-1' }),
    }));
    expect(f.audit.write).toHaveBeenCalledWith(f.tx, expect.objectContaining({
      action: 'EXPERIENCE_SELECTION_RULES_REJECTED', reason: 'Review at higher volume',
    }));
  });

  it('prevents Revenue decisions and rejects a stale review after a new proposal takes its place', async () => {
    const f = make();
    f.setPendingForApproval();
    const revenue = { ...admin, sub: 'revenue-1', staffRole: 'REVENUE' };
    await expect(f.service.decideSelectionRuleReview(revenue, 'rules-1', 'approve')).rejects.toThrow('Your role cannot decide');
    const pending = await f.tx.experienceSelectionRuleSet.findUnique();
    f.tx.experienceSelectionRuleSet.findUnique.mockResolvedValueOnce({ ...pending, pendingReviewId: 'new-proposal' });
    await expect(f.service.decideSelectionRuleReview(superAdmin, 'rules-1', 'approve')).rejects.toThrow('The proposal changed');
    expect(f.tx.experienceSelectionRuleSet.update).not.toHaveBeenCalled();
  });

  it('reads an inherited channel rule without provisioning or publishing an override', async () => {
    const f = make();
    const global = { ...await f.prisma.experienceSelectionRuleSet.findUnique(), scope: 'GLOBAL', id: 'global-1',
      priceWeight: 35, contractWeight: 15, commissionRankWeightPercent: 20 };
    f.prisma.experienceSelectionRuleSet.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(global);
    await expect(f.service.selectionRules('VOYA_WEB')).resolves.toMatchObject({
      scope: 'VOYA_WEB', liveScope: 'GLOBAL', status: 'INHERITED', priceWeight: 35, contractWeight: 15,
    });
    expect(f.prisma.experienceSelectionRuleSet.upsert).not.toHaveBeenCalled();
    expect(f.prisma.publicIdentifier.upsert).not.toHaveBeenCalled();
  });

  it('creates the first channel proposal as a draft and carries forward its live Global baseline', async () => {
    const f = make();
    const current = { ...await f.prisma.experienceSelectionRuleSet.findUnique(), status: 'DRAFT' };
    const global = { ...current, scope: 'GLOBAL', id: 'global-1', status: 'LIVE', priceWeight: 35, contractWeight: 15 };
    f.tx.experienceSelectionRuleSet.findUnique.mockResolvedValueOnce(current).mockResolvedValueOnce(global);
    f.tx.experienceSelectionRuleSet.update.mockImplementationOnce(({ data }: any) => ({ ...current, ...data }));
    f.prisma.experienceSelectionRuleSet.findUnique.mockResolvedValueOnce(global);
    const result = await f.service.updateSelectionRules(admin, { scope: 'VOYA_AGENT', submitForApproval: true });
    expect(f.tx.experienceSelectionRuleSet.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ status: 'DRAFT' }) }));
    expect(result).toMatchObject({ status: 'PENDING_APPROVAL', liveScope: 'GLOBAL', priceWeight: 35,
      pendingConfiguration: { priceWeight: 35, contractWeight: 15 } });
  });

  it('requires Global approval for search ranking changes and supports a zero weight', async () => {
    const f = make();
    await expect(f.service.updateSelectionRules(superAdmin, { scope: 'GLOBAL', commissionRankWeightPercent: 20 }))
      .rejects.toThrow('independent approval');
    await expect(f.service.updateSelectionRules(superAdmin, { scope: 'VOYA_WEB', commissionRankWeightPercent: 20, submitForApproval: true }))
      .rejects.toThrow('Global proposal');
    const global = { ...await f.prisma.experienceSelectionRuleSet.findUnique(), scope: 'GLOBAL', commissionRankWeightPercent: 25 };
    f.tx.experienceSelectionRuleSet.findUnique.mockResolvedValueOnce(global);
    f.tx.experienceSelectionRuleSet.update.mockImplementationOnce(({ data }: any) => ({ ...global, ...data }));
    const result = await f.service.updateSelectionRules(admin, { scope: 'GLOBAL', commissionRankWeightPercent: 0, submitForApproval: true });
    expect(result).toMatchObject({ commissionRankWeightEffectivePercent: 25, pendingConfiguration: { commissionRankWeightPercent: 0 } });
  });

  it('requires an independently approved proposal to change the matching factor inputs', async () => {
    const f = make();
    await expect(f.service.updateSelectionRules(superAdmin, { scope: 'VOYA_AGENT', factorBasis: 'ACCEPTANCE_AND_LIVE_SLOT' }))
      .rejects.toThrow('factor sources requires independent approval');
    const pending = await f.service.updateSelectionRules(admin, { scope: 'VOYA_AGENT', factorBasis: 'ACCEPTANCE_AND_LIVE_SLOT',
      objective: 'LOWEST_VENDOR_COST', priceWeight: 40, ratingWeight: 25, reliabilityWeight: 20,
      inventoryWeight: 15, contractWeight: 0, submitForApproval: true });
    expect(pending).toMatchObject({ factorBasis: 'OPERATIONAL_QUALITY', pendingConfiguration: {
      factorBasis: 'ACCEPTANCE_AND_LIVE_SLOT', objective: 'LOWEST_VENDOR_COST', reliabilityWeight: 20, inventoryWeight: 15,
    } });
  });
});

describe('ExperienceMatchingService pending master suggestions', () => {
  it('shows the strongest offer for each product and master and retains other possible masters', async () => {
    const product = (id: string, name: string, master: string | null) => ({
      id, productCode: id, currentRevisionId: id + '-revision', tenantId: id + '-vendor',
      tenant: { id: id + '-vendor', name: id }, experienceMasterId: master,
      experienceMaster: master ? { canonicalName: master } : null,
      currentRevision: { productName: name, type: 'ACTIVITY', cityName: 'Panjim', stateName: 'Goa',
        countryName: 'India', category: 'WATER_SPORTS', durationValue: '1', durationUnit: 'HOURS', lat: 15.45, lon: 73.81 },
    });
    const pending = (id: string, sourceProduct: ReturnType<typeof product>, candidateProduct: ReturnType<typeof product>) => ({
      id, createdAt: new Date('2026-12-14T01:00:00Z'), sourceProduct, candidateProduct,
    });
    const incoming = product('incoming', 'Dona Paula sunset kayak trip', null);
    const weak = product('weaker', 'Dona Paula guided sunset kayak trip', 'original-master');
    const strong = product('stronger', 'Sunset kayak trip at Dona Paula', 'original-master');
    const other = product('other', 'Dona Paula sunset kayak trip', 'other-master');
    const db = {
      productMatchSuggestion: { findMany: jest.fn().mockResolvedValue([
        pending('weak', incoming, weak), pending('strong', strong, incoming), pending('other', incoming, other),
      ]) },
      product: { findMany: jest.fn().mockResolvedValue([]) },
      productMasterMatchRejection: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new ExperienceMatchingService(db as any, {} as any);
    await expect(service.pendingSuggestions()).resolves.toEqual([
      expect.objectContaining({ id: 'other', existingMasterName: 'other-master', confidence: 100 }),
      expect.objectContaining({
        id: 'strong', existingMasterName: 'original-master', confidence: 100,
        candidate: expect.objectContaining({ id: strong.id, name: strong.currentRevision.productName }),
        factors: { name: 82, category: 6, duration: 6, proximity: 6 },
      }),
    ]);
    db.productMasterMatchRejection.findMany.mockResolvedValue([{ productId: incoming.id, experienceMasterId: 'original-master' }]);
    await expect(service.pendingSuggestions()).resolves.toEqual([
      expect.objectContaining({ id: 'other', existingMasterName: 'other-master' }),
    ]);
  });
});

describe('ExperienceMatchingService offer unlink integrity', () => {
  function makeUnlink(linkedMasterId: string | null, count: number) {
    const tx: any = {
      $executeRawUnsafe: jest.fn().mockResolvedValue(0),
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'master-1' }]),
      product: {
        findUnique: jest.fn().mockResolvedValue({ experienceMasterId: linkedMasterId }),
        count: jest.fn().mockResolvedValue(count),
        update: jest.fn().mockResolvedValue({ id: 'product-1' }),
      },
      experienceOfferPlacement: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      experienceMasterOptionPlacement: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      experienceMasterOption: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const prisma: any = {
      $transaction: jest.fn((callback: any) => callback(tx)),
      experienceMaster: {
        findUnique: jest.fn().mockResolvedValue({ id: 'master-1', products: [], placements: [] }),
      },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    };
    const audit: any = { write: jest.fn().mockResolvedValue(undefined) };
    return { service: new ExperienceMatchingService(prisma, audit), tx, prisma, audit };
  }

  it('unlinks only a product owned by that master and performs the change under a master lock', async () => {
    const f = makeUnlink('master-1', 2);
    await f.service.unlink(admin, 'master-1', 'product-1');
    expect(f.tx.$queryRawUnsafe).toHaveBeenCalledWith(
      'SELECT "id" FROM "public"."ExperienceMaster" WHERE "id" = $1 FOR UPDATE',
      'master-1',
    );
    expect(f.tx.product.update).toHaveBeenCalledWith({
      where: { id: 'product-1' }, data: { experienceMasterId: null },
    });
    expect(f.audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'EXPERIENCE_PRODUCT_UNLINKED' }));
  });

  it('rejects unlinking a product that belongs to a different master', async () => {
    const f = makeUnlink('master-2', 2);
    await expect(f.service.unlink(admin, 'master-1', 'product-1')).rejects.toThrow('not linked to this experience master');
    expect(f.tx.product.update).not.toHaveBeenCalled();
    expect(f.tx.experienceOfferPlacement.deleteMany).not.toHaveBeenCalled();
  });

  it('keeps the final offer attached to a master', async () => {
    const f = makeUnlink('master-1', 1);
    await expect(f.service.unlink(admin, 'master-1', 'product-1')).rejects.toThrow('must keep at least one product');
    expect(f.tx.product.update).not.toHaveBeenCalled();
    expect(f.tx.experienceOfferPlacement.deleteMany).not.toHaveBeenCalled();
  });
});

describe('ExperienceMatchingService supplier pins', () => {
  function makePin() {
    const tx: any = {
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'master-1' }]),
      experienceMaster: { findUnique: jest.fn().mockResolvedValue({ id: 'master-1' }) },
      product: { findFirst: jest.fn().mockResolvedValue({ id: 'product-1' }) },
      experienceOfferPlacement: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn().mockImplementation(({ create, update }: any) => Promise.resolve({ ...create, ...update, productId: 'product-1' })),
      },
    };
    const prisma: any = { $transaction: jest.fn((callback: any) => callback(tx)), experienceMasterOption: { findUnique: jest.fn().mockResolvedValue(null) } };
    const audit: any = { write: jest.fn().mockResolvedValue(undefined) };
    return { service: new ExperienceMatchingService(prisma, audit), prisma, tx, audit };
  }

  it('persists one Admin supplier pin under a master lock and audits it', async () => {
    const f = makePin();
    const result = await f.service.pinProduct(admin, 'master-1', { productId: 'product-1', pinned: true, reason: 'preferred partner' } as any);
    expect(f.tx.$queryRawUnsafe).toHaveBeenCalledWith('SELECT "id" FROM "public"."ExperienceMaster" WHERE "id" = $1 FOR UPDATE', 'master-1');
    expect(f.tx.experienceOfferPlacement.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { experienceMasterId: 'master-1', productId: { not: 'product-1' } } }));
    expect(f.tx.experienceOfferPlacement.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { experienceMasterId_productId: { experienceMasterId: 'master-1', productId: 'product-1' } } }));
    expect(result).toMatchObject({ pinned: true, productId: 'product-1', reason: 'preferred partner' });
    expect(f.audit.write).toHaveBeenCalledWith(f.prisma, expect.objectContaining({ action: 'EXPERIENCE_PRODUCT_PINNED' }));
  });

  it('rejects pinning a product that is not linked to the master', async () => {
    const f = makePin();
    f.tx.product.findFirst.mockResolvedValue(null);
    await expect(f.service.pinProduct(admin, 'master-1', { productId: 'other', pinned: true } as any)).rejects.toThrow('not linked');
    expect(f.tx.experienceOfferPlacement.upsert).not.toHaveBeenCalled();
  });
});

describe('ExperienceMatchingService master-option mappings', () => {
  it('remaps a linked supplier option under the master lock and audits the change', async () => {
    const source = { id: 'option-1', experienceMasterId: 'master-1' };
    const target = { id: 'option-2', experienceMasterId: 'master-1' };
    const tx: any = {
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'master-1' }]),
      experienceMasterOptionPlacement: {
        findUnique: jest.fn().mockResolvedValue({ masterOptionId: 'option-1', productVariant: { id: 'variant-1', productId: 'product-1' } }),
        update: jest.fn().mockResolvedValue({ masterOptionId: 'option-2', productVariantId: 'variant-1' }),
      },
      product: { findFirst: jest.fn().mockResolvedValue({ id: 'product-1' }) },
      experienceMasterOption: { updateMany: jest.fn().mockResolvedValue({ count: 0 }), update: jest.fn().mockResolvedValue(target) },
    };
    const prisma: any = {
      publicIdentifier: { findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(where.publicCode === 'MO-0042-01' ? { entityType: 'MASTER_OPTION', entityId: 'option-1' } : null)) },
      experienceMasterOption: { findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(where.id === 'option-1' ? source : target)) },
      $transaction: jest.fn((callback: any) => callback(tx)),
    };
    const audit: any = { write: jest.fn().mockResolvedValue(undefined) };
    const service = new ExperienceMatchingService(prisma, audit);

    const result = await service.mapMasterOption(admin, 'MO-0042-01', {
      productVariantId: 'variant-1', targetMasterOptionId: 'option-2',
    } as any);

    expect(tx.$queryRawUnsafe).toHaveBeenCalledWith('SELECT "id" FROM "public"."ExperienceMaster" WHERE "id" = $1 FOR UPDATE', 'master-1');
    expect(tx.experienceMasterOptionPlacement.update).toHaveBeenCalledWith({ where: { productVariantId: 'variant-1' }, data: { masterOptionId: 'option-2', pinnedUntil: null, pinnedById: null, pinReason: null } });
    expect(result).toMatchObject({ masterOptionId: 'option-2', sourceMasterOptionId: 'option-1', targetMasterOptionId: 'option-2' });
    expect(audit.write).toHaveBeenCalledWith(tx, expect.objectContaining({ action: 'EXPERIENCE_MASTER_OPTION_MAPPED', entityId: 'option-2' }));
  });

  it('refuses mapping across different master products', async () => {
    const prisma: any = {
      publicIdentifier: { findUnique: jest.fn().mockResolvedValue(null) },
      experienceMasterOption: { findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve({ id: where.id, experienceMasterId: where.id === 'option-1' ? 'master-1' : 'master-2' })) },
      $transaction: jest.fn(),
    };
    const service = new ExperienceMatchingService(prisma, { write: jest.fn() } as any);
    await expect(service.mapMasterOption(admin, 'option-1', { productVariantId: 'variant-1', targetMasterOptionId: 'option-2' } as any)).rejects.toThrow('not found in this experience');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('ExperienceMatchingService selection preview', () => {
  function previewFixture() {
    const offer = (id: string, price: number, margin: number) => ({
      id: `plan-${id}`, name: `Offer ${id}`, ratePlanCode: `RP-${id}`, basePrice: price, currency: 'INR',
      channelMappings: ['VOYA_WEB', 'VOYA_AGENT'].map((code) => ({ enabled: true, status: 'ACTIVE', inventoryRule: { capacityBuffer: 0, maxPublishedCapacity: null }, channel: { code, active: true } })),
      commercialVersions: [{ currency: 'INR', supplierCommissionPercent: margin, travellerPrices: [{ travellerType: 'ADULT', amount: price }] }],
      scheduleMappings: [{ active: true, scheduleTemplate: { id: `schedule-${id}`, status: 'ACTIVE', effectiveFrom: new Date('2026-01-01'),
        effectiveTo: null, capacityUnitReviewRequired: false, sessions: [{ id: `session-${id}`, status: 'OPEN', startsAt: new Date('2026-11-01T03:30:00Z'),
          serviceDate: new Date('2026-11-01'), slotTemplate: { slotCode: '09:00' },
          inventoryState: { totalCapacity: 10, blockedCapacity: 0, heldCapacity: 0, confirmedCapacity: 0 } }] } }],
    });
    const product = (id: string, plan: any, verificationStatus = 'VERIFIED') => ({
      id: `product-${id}`, productCode: `P-${id}`, status: 'LIVE', currentRevision: { status: 'PUBLISHED', starRating: 5, voucherCodeSource: id === 'a' ? 'SUPPLIER_API' : 'SUPPLIER_BARCODE_POOL' },
      tenant: { id: `vendor-${id}`, name: `Vendor ${id}`, vendorProfile: { verificationStatus, legalBusinessName: null } },
      variants: [{ id: `variant-${id}`, name: 'Shared', status: 'ACTIVE', archivedAt: null, ratePlans: [plan] }],
    });
    const prisma: any = {
      experienceMaster: { findUnique: jest.fn().mockResolvedValue({ id: 'master-1', canonicalName: 'Test experience', selectionPolicy: 'CHEAPEST', placements: [], products: [product('a', offer('a', 100, 5)), product('b', offer('b', 130, 20)), product('c', offer('c', 1, 100), 'PENDING')] }) },
      experienceSelectionRuleSet: { findFirst: jest.fn().mockResolvedValue({ scope: 'VOYA_WEB', status: 'LIVE', allocation: 'WINNER_TAKES_ALL',
        objective: 'MARGIN', priceWeight: 100, ratingWeight: 0, reliabilityWeight: 0, inventoryWeight: 0, contractWeight: 0 }) },
      booking: { groupBy: jest.fn().mockResolvedValue([]) },
      tenant: { findUnique: jest.fn().mockResolvedValue({ kind: 'TRAVEL_AGENT', agentProfile: { verificationStatus: 'APPROVED' } }) },
      supplierQualitySnapshot: { findFirst: jest.fn().mockImplementation(({ where }: any) => Promise.resolve({ vendorTenantId: where.vendorTenantId, metricSnapshots: where.vendorTenantId === 'vendor-a' ? [
        { metricCode: 'CUSTOMER_RATING', rawValue: 4.8, sampleSize: 50, status: 'PASS' },
        { metricCode: 'CONFIRMATION_WITHIN_SLA_RATE', rawValue: 95, sampleSize: 30, status: 'PASS' },
        { metricCode: 'VENDOR_CANCELLATION_RATE', rawValue: 4, sampleSize: 50, status: 'PASS' },
        { metricCode: 'VOUCHER_READY_BEFORE_SERVICE_RATE', rawValue: 91, sampleSize: 45, status: 'WARN' },
      ] : [] })) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue(null) },
    };
    const commercial = {
      evaluateInternal: jest.fn(async ({ ratePlanId, agentTenantId }: any) => ({
        ready: true,
        finalAmount: ratePlanId === 'plan-a' ? '100.00' : '130.00',
        currency: 'INR',
        supplier: { vendorPayable: ratePlanId === 'plan-a' ? '90.00' : '115.00' },
        voya: { revenue: ratePlanId === 'plan-a' ? '10.00' : '15.00' },
        agent: { commission: agentTenantId ? '7.00' : '0.00' },
        promotionFundingBreakdown: { VOYA: '0.00' },
      })),
    };
    return { prisma, commercial, service: new ExperienceMatchingService(prisma, { write: jest.fn() } as any, commercial as any) };
  }

  it('uses live eligibility, the configured objective, and only measurable scoring inputs', async () => {
    const { service, prisma } = previewFixture();
    const preview = await service.preview('master-1', { serviceDate: '2026-11-01', channel: 'WEB' } as any);
    expect(preview.winnerProductId).toBe('product-b');
    expect(preview.offers.filter((row: any) => row.productId !== 'product-c').every((row: any) => row.eligible)).toBe(true);
    expect(preview.offers.find((row: any) => row.productId === 'product-c')).toMatchObject({ eligible: false, selected: false });
    expect(preview.offers.filter((row: any) => row.eligible).every((row: any) => row.marginFloorStatus === 'PASS')).toBe(true);
    expect(preview.provisional).toBe(false);
    expect(preview.offers.find((row: any) => row.vendorId === 'vendor-a')).toMatchObject({ rating: 4.8, ratingAvailable: true, reliability: 94, reliabilityAvailable: true, connectionType: 'SUPPLIER_API' });
    expect(prisma.booking.groupBy).not.toHaveBeenCalled();
    const unscopedAgentPreview = await service.preview('master-1', { serviceDate: '2026-11-01', channel: 'AGENT' } as any);
    expect(unscopedAgentPreview.provisional).toBe(true);
    expect(unscopedAgentPreview.offers.find((row: any) => row.productId === 'product-b')).toMatchObject({ provisionalEligible: true, eligible: false });
    const agentScopedPreview = await service.preview('master-1', { serviceDate: '2026-11-01', channel: 'AGENT', agentTenantId: '00000000-0000-4000-8000-000000000001' } as any);
    expect(agentScopedPreview.provisional).toBe(false);
    expect(agentScopedPreview.offers.find((row: any) => row.productId === 'product-a')).toMatchObject({ marginFloorStatus: 'FAIL', eligible: false });
    expect(agentScopedPreview.offers.find((row: any) => row.productId === 'product-b')).toMatchObject({ marginFloorStatus: 'PASS', eligible: true });
  });

  it('explains why today’s booking count broke a tie between eligible vendors', async () => {
    const { service, prisma, commercial } = previewFixture();
    commercial.evaluateInternal.mockResolvedValue({
      ready: true, finalAmount: '100.00', currency: 'INR', voya: { revenue: '16.00' },
      supplier: { vendorPayable: '84.00' },
      agent: { commission: '0.00' }, promotionFundingBreakdown: { VOYA: '0.00' },
    });
    prisma.booking.groupBy.mockResolvedValue([{ vendorTenantId: 'vendor-a', _count: { _all: 4 } }]);
    const preview = await service.preview('master-1', { serviceDate: '2026-11-01', channel: 'WEB' });
    expect(preview).toMatchObject({ winnerProductId: 'product-b', bookingTieBreakApplied: true });
    expect(preview.offers.find(offer => offer.vendorId === 'vendor-a')).toMatchObject({ score: 100, vendorBookingsToday: 4, selected: false });
    expect(preview.offers.find(offer => offer.vendorId === 'vendor-b')).toMatchObject({ score: 100, vendorBookingsToday: 0, selected: true });
    expect(preview.offers.find(offer => offer.vendorId === 'vendor-c')).not.toHaveProperty('vendorBookingsToday');
    expect(prisma.booking.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ vendorTenantId: { in: ['vendor-a', 'vendor-b'] } }),
    }));
  });

  it('quotes the selected slot for supplier cost and omits the amount for viewers without commercial access', async () => {
    const { service, prisma, commercial } = previewFixture();
    const current = await prisma.experienceSelectionRuleSet.findFirst();
    prisma.experienceSelectionRuleSet.findFirst.mockResolvedValue({ ...current, objective: 'LOWEST_VENDOR_COST' });
    const scenario = { serviceDate: '2026-11-01', channel: 'WEB' };
    const limited = await service.preview('master-1', scenario);
    expect(limited).toMatchObject({ winnerProductId: 'product-a', vendorCostComparable: true });
    expect(limited.offers.every(offer => !('vendorCost' in offer))).toBe(true);
    const authorized = await service.preview('master-1', scenario, { includeVendorCost: true });
    expect(authorized.offers.find(offer => offer.productId === 'product-a')).toMatchObject({ vendorCost: 90, score: 100 });
    expect(authorized.offers.find(offer => offer.productId === 'product-b')).toMatchObject({ vendorCost: 115 });
    expect(commercial.evaluateInternal).toHaveBeenCalledWith(expect.objectContaining({ ratePlanId: 'plan-b',
      scheduleTemplateId: 'schedule-b', slotCode: '09:00', activityStartsAt: new Date('2026-11-01T03:30:00Z') }));

    const prior = commercial.evaluateInternal.getMockImplementation()!;
    commercial.evaluateInternal.mockImplementation(async (input: any) => ({
      ...await prior(input), ...(input.ratePlanId === 'plan-b' && { currency: 'USD' }),
    }));
    const mixed = await service.preview('master-1', scenario, { includeVendorCost: true });
    expect(mixed.vendorCostComparable).toBe(false);
    expect(mixed.offers.filter(offer => offer.eligible).map(offer => offer.score)).toEqual([0, 0]);
  });

  it('shows the sampled decision count and uses the same published ratings and acceptance as offer selection', async () => {
    const { service, prisma } = previewFixture();
    prisma.experienceSelectionRuleSet.findFirst.mockResolvedValue({
      scope: 'GLOBAL', status: 'LIVE', allocation: 'WINNER_TAKES_ALL', objective: 'LOWEST_PRICE',
      factorBasis: 'ACCEPTANCE_AND_LIVE_SLOT', priceWeight: 40, ratingWeight: 25, reliabilityWeight: 20, inventoryWeight: 15, contractWeight: 0,
    });
    prisma.vendorReview = { groupBy: jest.fn().mockResolvedValue([
      { tenantId: 'vendor-a', _avg: { rating: 4 } }, { tenantId: 'vendor-b', _avg: { rating: 5 } },
    ]) };
    prisma.$queryRaw = jest.fn().mockResolvedValue([
      { vendorId: 'vendor-a', accepted: 1, decisions: 4 }, { vendorId: 'vendor-b', accepted: 5, decisions: 5 },
    ]);
    const preview = await service.preview('master-1', { serviceDate: '2026-11-01', channel: 'WEB' });
    expect(preview).toMatchObject({ winnerProductId: 'product-b', factorBasis: 'ACCEPTANCE_AND_LIVE_SLOT' });
    expect(preview.offers.find(offer => offer.productId === 'product-a')).toMatchObject({ reliability: 25, acceptanceDecisions: 4, rating: 4 });
    expect(preview.offers.find(offer => offer.productId === 'product-b')).toMatchObject({ reliability: 100, acceptanceDecisions: 5, rating: 5 });
    expect(prisma.supplierQualitySnapshot.findFirst).not.toHaveBeenCalled();
  });
});
