import { ProductRevisionStatus, ProductStatus, ProductType, UserRole, VariantStatus } from '@prisma/client';
import { CatalogueService } from './catalogue.service';
import { attachCatalogueTestOutletAccess } from './catalogue-test-outlet-access';
import { productQcChecks } from './product-qc-checklist';

const vendor = { sub: 'u1', email: 'vendor@test', role: UserRole.VENDOR, tenantId: 't1' } as any;
const admin = { sub: 'a1', email: 'admin@test', role: UserRole.SUPER_ADMIN, tenantId: null } as any;
const qcApproval = { checklist: productQcChecks.map(check => check.key), rateParityNote: 'Rate confirmed on the vendor’s price sheet.' };
const revision = { id: 'r1', productId: 'p1', versionNumber: 1, status: ProductRevisionStatus.DRAFT, productName: 'Test product', type: ProductType.ACTIVITY, subType: 'TOUR', description: 'Description', shortDescription: null, terms: [], faqs: [], highlights: [], channels: [], highlightedPriority: null, isHotelLinked: false, attachedHotelIds: [], howToRedeem: [], subCategory: null, persuasions: [], labels: [], rank: null, starRating: null, safetyMeasures: [], importantInfo: [], thingsToCarry: [], additionalInfo: [], metaname: null, cityCode: null, lat: null, lon: null, address: null, cityName: 'Munnar', countryName: 'INDIA', stateName: 'Kerala', sourcePayload: null, rejectionReason: null, submittedAt: null, reviewedAt: null, reviewedById: null, createdById: 'u1' };

function service() {
  const tx: any = { $queryRaw: jest.fn(), product: { create: jest.fn(), update: jest.fn(), findUniqueOrThrow: jest.fn() }, productRevision: { create: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), aggregate: jest.fn().mockResolvedValue({ _max: { versionNumber: 1 } }), update: jest.fn(), updateMany: jest.fn(), findUniqueOrThrow: jest.fn() }, productVariant: { create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), findUniqueOrThrow: jest.fn() }, productMedia: { create: jest.fn(), createMany: jest.fn(), update: jest.fn(), findFirst: jest.fn() }, productVariantTicketType: { deleteMany: jest.fn(), createMany: jest.fn() }, productVariantUnit: { deleteMany: jest.fn(), createMany: jest.fn() }, productLocationVerification: { upsert: jest.fn() }, itineraryStop: { deleteMany: jest.fn(), createMany: jest.fn() }, fileAsset: { create: jest.fn() } };
  const prisma: any = { product: { findFirst: jest.fn(), findFirstOrThrow: jest.fn() }, productRevision: { findFirst: jest.fn(), findMany: jest.fn() }, productVariant: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn() }, $transaction: jest.fn(async (cb: any) => cb(tx)) };
  const audit: any = { write: jest.fn() }; const outbox: any = { enqueue: jest.fn() }; const storage: any = { save: jest.fn(), remove: jest.fn() };
  tx.adminWorkItem = { upsert: jest.fn() };
  tx.product.findUnique = jest.fn();
  const catalogue = attachCatalogueTestOutletAccess(new CatalogueService(prisma, audit, outbox, storage));
  return { service: catalogue, prisma, tx, audit, outbox, storage };
}

describe('Vendor rate price preview', () => {
  const dto = { pricingUnit: 'PER_PERSON', serviceDate: '2027-05-01', variantId: 'v1', ratePlanId: 'rate1',
    commissionPercent: 18, rows: [{ ticket: 'ADULT', band: 'indian', amount: '1200' }] } as const;

  it('uses the verified product and active vendor agreement without saving changes', async () => {
    const s = service();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1', outletId: 'outlet', currency: 'INR', currentRevisionId: 'r1' });
    s.prisma.productVariant.findFirst.mockResolvedValue({ id: 'v1' });
    s.prisma.vendorProfile = { findUnique: jest.fn().mockResolvedValue({
      defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: 20,
    }) };
    const vendorBasePricePreview = jest.fn().mockResolvedValue({ rows: [] });
    Object.assign(s.service, { commercial: { vendorBasePricePreview } });
    await s.service.vendorRatePricePreview(vendor, 'p1', { ...dto, rows: [...dto.rows] });
    expect(s.prisma.product.findFirst).toHaveBeenCalledWith({ where: { id: 'p1', tenantId: 't1', deletedAt: null } });
    expect(s.prisma.productVariant.findFirst).toHaveBeenCalledWith({
      where: { id: 'v1', productId: 'p1', archivedAt: null, ratePlans: { some: { id: 'rate1', status: 'ACTIVE' } } },
      select: { id: true },
    });
    expect(vendorBasePricePreview).toHaveBeenCalledWith({
      productId: 'p1', tenantId: 't1', revisionId: 'r1', variantId: 'v1', ratePlanId: 'rate1',
    }, expect.anything(), expect.objectContaining({ currency: 'INR', supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: 20 }));
    expect(s.prisma.$transaction).not.toHaveBeenCalled();

    s.prisma.productVariant.findFirst.mockResolvedValue(null);
    await expect(s.service.vendorRatePricePreview(vendor, 'p1', { ...dto, rows: [...dto.rows] })).rejects.toThrow('Rate plan option not found');
    expect(vendorBasePricePreview).toHaveBeenCalledTimes(1);
  });
});

describe('catalogue hierarchy and revision state machine', () => {
  describe('draft itinerary', () => {
    function draft() {
      const s = service();
      s.prisma.productRevision.findFirst.mockResolvedValue(revision);
      s.tx.productRevision.findUnique.mockResolvedValue(revision);
      s.tx.productRevision.update.mockResolvedValue(revision);
      return s;
    }
    const stop = { stopName: ' Gallery ', stayDurationMinutes: 30, stopType: 'photo', travelTimeToNextMinutes: 0, ticketPolicy: 'Included', replacementStop: 'Courtyard' };
    it('replaces the ordered stops and both flags in the revision update', async () => {
      const s = draft();
      await s.service.updateRevision(vendor, 'r1', { followItinerary: false, sourcePayload: { prototype: { included: 'Admission' } },
        itineraryStops: [stop, { stopName: 'Garden', stayDurationMinutes: 45 }] });
      expect(s.tx.productRevision.update.mock.calls[0][0]).toMatchObject({
        where: { id: 'r1' }, data: { followItinerary: true, sourcePayload: { prototype: { followItinerary: true, included: 'Admission' } },
          itineraryStops: { deleteMany: {}, create: [{ ...stop, sequence: 1, stopName: 'Gallery' }, { sequence: 2, stopName: 'Garden', stayDurationMinutes: 45 }] } },
      });
    });
    it('only clears stops when explicitly requested', async () => {
      const s = draft();
      await s.service.updateRevision(vendor, 'r1', { description: 'New description' });
      expect(s.tx.productRevision.update.mock.calls[0][0].data).not.toHaveProperty('itineraryStops');
      await s.service.updateRevision(vendor, 'r1', { itineraryStops: [] });
      expect(s.tx.productRevision.update.mock.calls[1][0].data).toMatchObject({
        followItinerary: false,
        itineraryStops: { deleteMany: {} }, sourcePayload: { prototype: { followItinerary: false } },
      });
    });
    it('rejects incomplete or invalid stops before any update', async () => {
      const s = draft();
      for (const itineraryStops of [[stop], [stop, { ...stop, stopName: ' ' }], [stop, { ...stop, stayDurationMinutes: 0 }]]) {
        await expect(s.service.updateRevision(vendor, 'r1', { itineraryStops })).rejects.toMatchObject({ status: 400 });
      }
      expect(s.tx.productRevision.update).not.toHaveBeenCalled();
    });
  });
  it('does not seed default booking questions when the revision only has archived questions', async () => {
    const s = service();
    s.tx.productRevision.findFirst.mockResolvedValue(revision);
    s.tx.productBookingQuestion = {
      findMany: jest.fn().mockResolvedValue([{ code: 'lead_name', archivedAt: new Date() }]),
      createManyAndReturn: jest.fn(),
    };

    await expect(s.service.seedBookingQuestionDefaults(vendor, 'r1')).resolves.toEqual([]);
    expect(s.tx.productBookingQuestion.createManyAndReturn).not.toHaveBeenCalled();
    expect(s.audit.write).not.toHaveBeenCalled();
  });

  it('seeds booking question defaults once and returns the saved rows on retry', async () => {
    const s = service();
    s.tx.productRevision.findFirst.mockResolvedValue(revision);
    s.tx.globalSetting = { findFirst: jest.fn().mockResolvedValue(null) };
    const question = { id: 'q1', code: 'lead_name', rank: 0, archivedAt: null };
    s.tx.productBookingQuestion = {
      findMany: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([question]),
      createManyAndReturn: jest.fn().mockResolvedValue([question]),
    };

    await expect(s.service.seedBookingQuestionDefaults(vendor, 'r1')).resolves.toEqual([question]);
    await expect(s.service.seedBookingQuestionDefaults(vendor, 'r1')).resolves.toEqual([question]);
    expect(s.tx.productBookingQuestion.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(s.tx.productBookingQuestion.createManyAndReturn).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({ productRevisionId: 'r1', code: 'lead_name', rank: 0 }),
        expect.objectContaining({ productRevisionId: 'r1', code: 'lead_phone', rank: 1 }),
      ],
      skipDuplicates: true,
    });
    expect(s.audit.write).toHaveBeenCalledTimes(1);
  });

  it('queues rejected-review email in the same transaction as the decision', async () => {
    const s = service();
    s.tx.productRevision.findFirst.mockResolvedValue({ ...revision, status: ProductRevisionStatus.UNDER_REVIEW, product: { tenantId: 't1' } });
    s.tx.productRevision.updateMany.mockResolvedValue({ count: 1 }); s.tx.product.findUniqueOrThrow.mockResolvedValue({ id: 'p1' });
    await s.service.review(admin, 'r1', 'reject', { reason: 'Please clarify the itinerary.' });
    expect(s.outbox.enqueue).toHaveBeenCalledWith(s.tx, { tenantId: 't1', eventType: 'PRODUCT_REVIEW_EMAIL_REQUESTED', aggregateType: 'ProductRevision', aggregateId: 'r1', payload: { productId: 'p1', revisionId: 'r1', decision: 'REJECTED' } });
  });
  it('does not enqueue a review email when another reviewer already won the decision', async () => {
    const s = service();
    s.tx.productRevision.findFirst.mockResolvedValue({ ...revision, status: ProductRevisionStatus.UNDER_REVIEW, product: { tenantId: 't1' } });
    s.tx.productRevision.updateMany.mockResolvedValue({ count: 0 });
    await expect(s.service.review(admin, 'r1', 'reject', { reason: 'Please clarify the itinerary.' })).rejects.toMatchObject({ status: 409 });
    expect(s.outbox.enqueue).not.toHaveBeenCalled();
  });
  it('returns the stable public product code and prefers the current revision over a rejected draft', async () => {
    const s = service();
    const currentRevision = { id: 'published-r1', status: ProductRevisionStatus.PUBLISHED, productName: 'Published activity' };
    const rejectedRevision = { id: 'rejected-r2', status: ProductRevisionStatus.REJECTED, productName: 'Rejected edit' };
    s.prisma.product.findFirst.mockResolvedValue({
      id: 'p1', productCode: 'TA-GA-0318', status: ProductStatus.LIVE, currentRevisionId: currentRevision.id,
      tenant: { id: 't1', name: 'Vendor', vendorProfile: null }, revisions: [rejectedRevision, currentRevision], variants: [],
    });
    (s.prisma as any).publicIdentifier = { findUnique: jest.fn().mockResolvedValue({ publicCode: 'TA-GA-0318' }) };

    const detail = await s.service.adminDetail('p1');

    expect(s.prisma.product.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'p1', deletedAt: null, tenant: { kind: 'VENDOR' } } }));
    expect(detail).toMatchObject({ productId: 'p1', publicCode: 'TA-GA-0318', id: 'published-r1', productName: 'Published activity' });
  });

  it('loads itinerary details for Admin product view without vendor ownership context', async () => {
    const s = service(); const stops = [{ id: 'stop-1', sequence: 1, stopName: 'Tea museum' }];
    s.prisma.productRevision.findFirst.mockResolvedValue({ id: 'r1' });
    (s.prisma as any).itineraryStop = { findMany: jest.fn().mockResolvedValue(stops) };
    await expect(s.service.adminItinerary('r1')).resolves.toEqual(stops);
    expect(s.prisma.productRevision.findFirst).toHaveBeenCalledWith({ where: { id: 'r1', product: { tenant: { kind: 'VENDOR' }, deletedAt: null } }, select: { id: true } });
    expect((s.prisma as any).itineraryStop.findMany).toHaveBeenCalledWith({ where: { productRevisionId: 'r1' }, orderBy: { sequence: 'asc' } });
  });

  it('lets Admin persist itinerary stops only to a vendor draft revision', async () => {
    const s = service(); const saved = [{ id: 'stop-1', sequence: 1, stopName: 'Tea museum' }];
    s.prisma.productRevision.findFirst.mockResolvedValue({ id: 'r1', productId: 'p1', product: { tenantId: 't1' } });
    (s.prisma as any).itineraryStop = { deleteMany: jest.fn().mockResolvedValue({ count: 0 }), createMany: jest.fn().mockResolvedValue({ count: 1 }), findMany: jest.fn().mockResolvedValue(saved) };
    s.tx.productRevision.findUniqueOrThrow.mockResolvedValue({ id: 'r1', status: ProductRevisionStatus.DRAFT });
    s.tx.productRevision.findUnique.mockResolvedValue({ id: 'r1', productId: 'p1', status: ProductRevisionStatus.DRAFT, product: { tenantId: 't1' }, sourcePayload: null });
    s.tx.itineraryStop.createMany.mockResolvedValue({ count: 1 });
    await expect(s.service.replaceAdminItinerary(admin, 'r1', { stops: [{ stopName: ' Tea museum ', stopType: 'ATTRACTION', stayDurationMinutes: '35' }] })).resolves.toEqual(saved);
    expect(s.prisma.productRevision.findFirst).toHaveBeenCalledWith({ where: { id: 'r1', product: { tenant: { kind: 'VENDOR' }, deletedAt: null }, status: ProductRevisionStatus.DRAFT }, select: { id: true, productId: true, product: { select: { tenantId: true } } } });
    expect(s.tx.itineraryStop.createMany).toHaveBeenCalledWith({ data: [{ productRevisionId: 'r1', sequence: 1, stopName: 'Tea museum', stopType: 'ATTRACTION', stayDurationMinutes: 35, travelTimeToNextMinutes: null, ticketPolicy: null, replacementStop: null }] });
  });

  it('persists Admin product location details for a vendor draft revision', async () => {
    const s = service();
    s.prisma.productRevision.findFirst.mockResolvedValue({ id: 'r1' });
    s.tx.productRevision.findUniqueOrThrow.mockResolvedValue({ id: 'r1', status: ProductRevisionStatus.DRAFT });
    s.tx.productRevision.findUnique.mockResolvedValue({ id: 'r1', productId: 'p1', status: ProductRevisionStatus.DRAFT, product: { tenantId: 't1' }, sourcePayload: null });
    s.tx.productLocationVerification.upsert.mockResolvedValue({ productRevisionId: 'r1' });
    await expect(s.service.saveAdminLocation(admin, 'r1', { address: 'Munnar', lat: '10.08', lon: '77.06' })).resolves.toEqual({ productRevisionId: 'r1' });
    expect(s.tx.productLocationVerification.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { productRevisionId: 'r1' }, create: expect.objectContaining({ productRevisionId: 'r1', address: 'Munnar', lat: 10.08, lon: 77.06 }) }));
  });

  it('creates a Product root and stores initial content only in revision one', async () => {
    const s = service(); const product = { id: 'p1', tenantId: 't1', productCode: 'P-1', status: ProductStatus.DRAFT };
    s.tx.product.create.mockResolvedValue(product); s.tx.productRevision.create.mockResolvedValue(revision); s.prisma.product.findFirst.mockResolvedValue(product); s.prisma.product.findFirstOrThrow.mockResolvedValue({ ...product, revisions: [revision] });
    const result = await s.service.create(vendor, { productCode: 'P-1', initialRevision: { productName: 'Test product', type: ProductType.ACTIVITY, subType: 'TOUR', description: 'Description', cityName: 'Munnar', countryName: 'INDIA', stateName: 'Kerala' } });
    expect(result.id).toBe('p1'); expect(s.tx.productRevision.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ productId: 'p1', versionNumber: 1, createdById: 'u1' }) })); expect(s.tx.product.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { currentRevisionId: expect.any(String) } }); expect(s.audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'PRODUCT_CREATED', entityType: 'Product' }));
  });
  it('points a newly created draft product at its draft revision for matching and reads', async () => {
    const s = service(); const product = { id: 'p1', tenantId: 't1', productCode: 'PRD-1', status: ProductStatus.DRAFT }; const createdRevision = { ...revision, id: 'r1' };
    s.tx.product.create.mockResolvedValue(product); s.tx.productRevision.create.mockResolvedValue(createdRevision); s.tx.product.update.mockResolvedValue({ ...product, currentRevisionId: 'r1' }); s.prisma.product.findFirst.mockResolvedValue(product); s.prisma.product.findFirstOrThrow.mockResolvedValue({ ...product, currentRevisionId: 'r1', currentRevision: createdRevision, revisions: [createdRevision] });
    await s.service.createDraft(vendor, { productName: 'Test product', type: ProductType.ACTIVITY, subType: 'TOUR', subCategory: 'OUTDOOR', cityName: 'Munnar', stateName: 'Kerala', countryName: 'India', meetingModel: 'PICKUP_AVAILABLE', shortDescription: 'A test product' } as any);
    expect(s.tx.product.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { currentRevisionId: 'r1' } });
  });
  it('rejects Product creation without revision v1', async () => { const s = service(); await expect(s.service.create(vendor, { productCode: 'P-1' } as any)).rejects.toMatchObject({ status: 400 }); expect(s.tx.product.create).not.toHaveBeenCalled(); });
  it('returns the vendor fields of an existing working revision without creating a second one', async () => {
    const s = service();
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.tx.productRevision.findFirst.mockResolvedValue(revision);
    const { channels, highlightedPriority, rank, ...vendorRevision } = revision;
    await expect(s.service.createRevision(vendor, 'p1')).resolves.toEqual(vendorRevision);
    expect(s.tx.productRevision.create).not.toHaveBeenCalled();
  });
  it('clones published content using max existing version plus one', async () => { const s = service(); const published = { ...revision, status: ProductRevisionStatus.PUBLISHED, versionNumber: 1, id: 'r1', media: [] }; s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' }); s.tx.productRevision.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(published); s.tx.productRevision.aggregate.mockResolvedValue({ _max: { versionNumber: 2 } }); s.tx.productRevision.create.mockResolvedValue({ ...revision, id: 'r3', versionNumber: 3 }); await expect(s.service.createRevision(vendor, 'p1')).resolves.toMatchObject({ versionNumber: 3 }); expect(s.tx.productRevision.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ versionNumber: 3, status: ProductRevisionStatus.DRAFT, productId: 'p1' }) })); });
  it('clones option ticket types and unit rows into the new revision with new variant ownership', async () => {
    const s = service();
    const published = { ...revision, status: ProductRevisionStatus.PUBLISHED, versionNumber: 1, id: 'r1', media: [], variants: [{
      id: 'source-v', productId: 'p1', revisionId: 'r1', variantCode: 'SHARED', name: 'Shared option', status: VariantStatus.ACTIVE,
      ticketTypes: [{ id: 'ticket-1', variantId: 'source-v', name: 'Adult', ageFrom: 18, ageTo: null, needsAdult: false, countsCapacity: true, rank: 0 }],
      unitRows: [{ id: 'unit-1', variantId: 'source-v', name: 'Vehicle', minPax: 1, maxPax: 5, paxIncluded: 4, extraPerPerson: null, unitsPerSlot: 1, rank: 0 }],
      ratePlans: [], schedules: [],
    }] };
    s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' });
    s.tx.productRevision.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(published);
    s.tx.productRevision.aggregate.mockResolvedValue({ _max: { versionNumber: 1 } });
    s.tx.productRevision.create.mockResolvedValue({ ...revision, id: 'r2', versionNumber: 2 });
    s.tx.productVariant.create.mockResolvedValue({ id: 'cloned-v' });

    await s.service.createRevision(vendor, 'p1');

    expect(s.tx.productVariant.create).toHaveBeenCalledWith({ data: expect.not.objectContaining({ ticketTypes: expect.anything(), unitRows: expect.anything() }) });
    expect(s.tx.productVariantTicketType.createMany).toHaveBeenCalledWith({ data: [{ name: 'Adult', ageFrom: 18, ageTo: null, needsAdult: false, countsCapacity: true, rank: 0, variantId: 'cloned-v' }] });
    expect(s.tx.productVariantUnit.createMany).toHaveBeenCalledWith({ data: [{ name: 'Vehicle', minPax: 1, maxPax: 5, paxIncluded: 4, extraPerPerson: null, unitsPerSlot: 1, rank: 0, variantId: 'cloned-v' }] });
  });
  it('keeps rejected revisions immutable', async () => { const s = service(); s.prisma.productRevision.findFirst.mockResolvedValue({ ...revision, status: ProductRevisionStatus.REJECTED }); s.tx.productRevision.findUnique.mockResolvedValue({ ...revision, status: ProductRevisionStatus.REJECTED }); s.tx.productRevision.updateMany.mockResolvedValue({ count: 0 }); await expect(s.service.updateRevision(vendor, 'r1', { description: 'changed' } as any)).rejects.toMatchObject({ status: 409 }); s.tx.productRevision.findFirst.mockResolvedValue({ ...revision, status: ProductRevisionStatus.REJECTED }); await expect(s.service.submitRevision(vendor, 'r1')).rejects.toMatchObject({ status: 409 }); });
  it('submits only DRAFT revisions and emits audit plus outbox records', async () => { const s = service(); s.tx.productRevision.findFirst.mockResolvedValue(revision); s.tx.productRevision.updateMany.mockResolvedValue({ count: 1 }); s.tx.productRevision.findUniqueOrThrow.mockResolvedValue({ ...revision, status: ProductRevisionStatus.UNDER_REVIEW }); await expect(s.service.submitRevision(vendor, 'r1')).resolves.toMatchObject({ status: ProductRevisionStatus.UNDER_REVIEW }); expect(s.audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'PRODUCT_REVISION_SUBMITTED' })); expect(s.outbox.enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventType: 'PRODUCT_SUBMITTED', aggregateType: 'ProductRevision' })); });
  it('publishes a ready draft directly only when a Super Admin selected that approval mode', async () => { const s = service(); const directDraft = { ...revision, sourcePayload: { admin: { approvalMode: 'PUBLISH_DIRECTLY' } }, product: { id: 'p1', currentRevisionId: null } }; s.prisma.productRevision.findFirst.mockResolvedValue({ product: { tenantId: 't1' } }); s.tx.productRevision.findFirst.mockResolvedValueOnce(directDraft).mockResolvedValueOnce(null); s.tx.productRevision.updateMany.mockResolvedValue({ count: 1 }); s.tx.productRevision.findUniqueOrThrow.mockResolvedValue({ ...directDraft, status: ProductRevisionStatus.PUBLISHED }); await expect(s.service.submitRevision(admin, 'r1')).resolves.toMatchObject({ status: ProductRevisionStatus.PUBLISHED }); expect(s.tx.$queryRaw).toHaveBeenCalledTimes(1); expect(s.tx.product.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { currentRevisionId: 'r1', status: ProductStatus.LIVE } }); expect(s.audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'PRODUCT_REVISION_DIRECTLY_PUBLISHED' })); expect(s.outbox.enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventType: 'PRODUCT_PUBLISHED', aggregateType: 'Product', aggregateId: 'p1' })); });
  it('routes a normal Admin draft through QC even if its metadata requests direct publication', async () => { const s = service(); const normalAdmin = { ...admin, role: UserRole.ADMIN }; const directDraft = { ...revision, sourcePayload: { admin: { approvalMode: 'PUBLISH_DIRECTLY' } }, product: { id: 'p1', currentRevisionId: null } }; s.prisma.productRevision.findFirst.mockResolvedValue({ product: { tenantId: 't1' } }); s.tx.productRevision.findFirst.mockResolvedValue(directDraft); s.tx.productRevision.updateMany.mockResolvedValue({ count: 1 }); s.tx.productRevision.findUniqueOrThrow.mockResolvedValue({ ...directDraft, status: ProductRevisionStatus.UNDER_REVIEW }); await expect(s.service.submitRevision(normalAdmin, 'r1')).resolves.toMatchObject({ status: ProductRevisionStatus.UNDER_REVIEW }); expect(s.tx.$queryRaw).not.toHaveBeenCalled(); expect(s.outbox.enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventType: 'PRODUCT_SUBMITTED', aggregateType: 'ProductRevision' })); });
  it('does not turn a committed submission into a failure when email delivery is unavailable', async () => { const s = service(); (s.service as any).catalogueEmail = { notifySubmitted: jest.fn().mockRejectedValue(new Error('Email delivery is not configured')) }; s.tx.productRevision.findFirst.mockResolvedValue(revision); s.tx.productRevision.updateMany.mockResolvedValue({ count: 1 }); s.tx.productRevision.findUniqueOrThrow.mockResolvedValue({ ...revision, status: ProductRevisionStatus.UNDER_REVIEW }); await expect(s.service.submitRevision(vendor, 'r1')).resolves.toMatchObject({ status: ProductRevisionStatus.UNDER_REVIEW }); });
  it('keeps closed sessions in the calendar and limits supplier comparisons to vendors', async () => {
    const s = service();
    jest.spyOn(s.service, 'product').mockResolvedValue({ id:'p' } as any);
    s.prisma.productRevision.findFirst.mockResolvedValue({ sourcePayload:{} });
    const quote = jest.fn().mockResolvedValue({prices:[]});
    Object.assign(s.service,{ commercial:{ guestListingPrices:quote } });
    const session = { serviceDate:new Date('2030-01-05'), inventoryState:{
      totalCapacity:5, blockedCapacity:1, heldCapacity:1, confirmedCapacity:1 } };
    s.prisma.productVariant.findMany.mockResolvedValue([{ id:'v', name:'Day trip',
      ratePlans:[{ id:'rp', travellerRules:[], commercialVersions:[] }],
      schedules:[{ id:'s',effectiveFrom:new Date('2030-01-01'), ratePlanMappings:[{ratePlanId:'rp'}],
        sessions:[{ ...session, id:'blocked', status:'BLACKOUT' },{ ...session, id:'open', status:'OPEN' },
          { ...session, id:'sold', status:'OPEN', inventoryState:{...session.inventoryState,confirmedCapacity:3} }] }] }]);
    const result = await s.service.guestPreview(vendor,'p','r',undefined,'2030-01');
    expect(result.sessions).toMatchObject([{status:'Blackout'},{status:'Available',available:2},{status:'Sold out'}]);
    expect(result).toMatchObject({selected:'rp.open'});
    expect(quote).toHaveBeenCalledTimes(1);
    await s.service.guestPreview(vendor,'p','r','rp.blocked','2030-01');
    expect(quote).toHaveBeenCalledTimes(1);
    await expect(s.service.guestPreview(vendor,'p','r',undefined,'2030-15')).rejects.toThrow();
    await expect(s.service.guestPreview({...vendor,role:'TRAVEL_AGENT'} as any,'p','r',undefined,undefined,undefined,true)).rejects.toThrow();
    expect((await s.service.guestPreview(vendor,'p','r',undefined,undefined,undefined,true)).plans).toHaveLength(1);
  });

  it('limits the guest preview to mapped departures with inventory and never returns private rates', async () => {
    const s = service();
    jest.spyOn(s.service, 'product').mockResolvedValue({ id: 'p1' } as any);
    s.prisma.productRevision.findFirst.mockResolvedValue({ sourcePayload: {} });
    const quote = jest.fn().mockResolvedValue({ prices: [{ amount: '1120', mrp: '1250' }] });
    Object.assign(s.service, { commercial: { guestListingPrices: quote } });
    const session = { serviceDate: new Date('2027-06-12'), localStartTime: '12:00', localEndTime: '13:30',
      inventoryState: { totalCapacity: 2, heldCapacity: 1, confirmedCapacity: 0, blockedCapacity: 0 } };
    s.prisma.productVariant.findMany.mockResolvedValue([{ name: 'Noon', durationMinutes: 90,
      ratePlans: [{ id: 'rp2', commercialVersions: [{ supplierBaseAmount: '950' }] }, { id: 'other' }],
      schedules: [{ id: 'sched', ratePlanMappings: [{ ratePlanId: 'rp2' }], sessions: [
        { ...session, id: 'sold', inventoryState: { ...session.inventoryState, confirmedCapacity: 1 } },
        { ...session, id: 'open' }, { ...session, id: 'next' },
      ] }] }]);
    const preview = await s.service.guestPreview(vendor, 'p1', 'r1');
    expect(s.prisma.productVariant.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ productId: 'p1', revisionId: 'r1' }),
    }));
    expect(preview.sessions).toEqual([{ choice: 'rp2.open', name: 'Noon', duration: 90, date: '2027-06-12', start: '12:00', end: '13:30' }]);
    expect(JSON.stringify(preview)).not.toContain('950');
    expect((await s.service.guestPreview(vendor, 'p1', 'r1', 'other.open')).prices).toEqual([]);
    expect(quote).toHaveBeenCalledTimes(1);
  });
  it('requires verification and records final confirmation for the vendor editor', async () => {
    const s = service();
    const draft = { ...revision, sourcePayload: { editorVersion: 2 } };
    s.tx.productRevision.findFirst.mockResolvedValue({ ...draft, sourcePayload: { ...draft.sourcePayload, listingReview: { fields: ['description'] } } });
    await expect(s.service.submitRevision(vendor, 'r1', true)).rejects.toThrow(/Verify AI/);
    s.tx.productRevision.findFirst.mockResolvedValue(draft);
    await expect(s.service.submitRevision(vendor, 'r1')).rejects.toThrow(/Confirm the listing/);
    expect(s.tx.productRevision.updateMany).not.toHaveBeenCalled();
    s.tx.productRevision.updateMany.mockResolvedValue({ count: 1 });
    s.tx.productRevision.findUniqueOrThrow.mockResolvedValue({ ...draft, status: ProductRevisionStatus.UNDER_REVIEW });
    await s.service.submitRevision(vendor, 'r1', true);
    expect(s.audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      afterState: expect.objectContaining({ listingConfirmed: true, confirmedBy: vendor.sub }),
    }));
  });
  it('rejects non-draft submission without mutating state', async () => { const s = service(); s.tx.productRevision.findFirst.mockResolvedValue({ ...revision, status: ProductRevisionStatus.PUBLISHED }); await expect(s.service.submitRevision(vendor, 'r1')).rejects.toMatchObject({ status: 409 }); expect(s.tx.productRevision.updateMany).not.toHaveBeenCalled(); });
  it('publishes a submitted revision and supersedes the previous current revision', async () => { const s = service(); const candidate = { ...revision, status: ProductRevisionStatus.UNDER_REVIEW, product: { id: 'p1', tenantId: 't1', currentRevisionId: 'old' } }; s.tx.productRevision.findFirst.mockImplementation(async (args: any) => args.where.id === 'r1' ? candidate : { id: 'old' }); s.tx.productRevision.updateMany.mockResolvedValue({ count: 1 }); s.tx.productRevision.update.mockResolvedValue({}); s.tx.product.update.mockResolvedValue({}); s.tx.product.findUniqueOrThrow.mockResolvedValue({ id: 'p1', status: ProductStatus.LIVE, currentRevisionId: 'r1' }); await expect(s.service.review(admin, 'r1', 'publish', qcApproval)).resolves.toMatchObject({ status: ProductStatus.LIVE }); expect(s.tx.productRevision.updateMany).toHaveBeenNthCalledWith(1, { where: { id: 'old', productId: 'p1', status: ProductRevisionStatus.PUBLISHED }, data: { status: ProductRevisionStatus.SUPERSEDED } }); expect(s.tx.productRevision.updateMany).toHaveBeenNthCalledWith(2, { where: { id: 'r1', productId: 'p1', status: ProductRevisionStatus.UNDER_REVIEW }, data: expect.objectContaining({ status: ProductRevisionStatus.PUBLISHED }) }); expect(s.tx.product.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { currentRevisionId: 'r1', status: ProductStatus.LIVE } }); });
  it('publishes a first revision when no previous published revision exists', async () => { const s = service(); const candidate = { ...revision, status: ProductRevisionStatus.UNDER_REVIEW, product: { id: 'p1', tenantId: 't1', currentRevisionId: 'r1' } }; s.tx.productRevision.findFirst.mockImplementation(async (args: any) => args.where.id === 'r1' ? candidate : null); s.tx.productRevision.updateMany.mockResolvedValue({ count: 1 }); s.tx.product.update.mockResolvedValue({}); s.tx.product.findUniqueOrThrow.mockResolvedValue({ id: 'p1', status: ProductStatus.LIVE, currentRevisionId: 'r1' }); await expect(s.service.review(admin, 'r1', 'publish', qcApproval)).resolves.toMatchObject({ status: ProductStatus.LIVE }); expect(s.tx.productRevision.updateMany).toHaveBeenCalledTimes(1); expect(s.tx.productRevision.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', productId: 'p1', status: ProductRevisionStatus.UNDER_REVIEW }, data: expect.objectContaining({ status: ProductRevisionStatus.PUBLISHED }) }); });
  it('requires all seven checks and records alternate rate parity evidence for a legacy submission', async () => {
    const s = service();
    s.tx.productRevision.findFirst.mockImplementation(async (args: any) => args.where.id === 'r1'
      ? { ...revision, status: ProductRevisionStatus.UNDER_REVIEW, product: { id: 'p1', tenantId: 't1' } } : null);
    s.tx.productRevision.updateMany.mockResolvedValue({ count: 1 });
    s.tx.product.findUnique.mockResolvedValue({
      tenant: { vendorOnboarding: { supplementalData: { website: 'javascript:void(0)' } } },
    });
    await expect(s.service.review(admin, 'r1', 'publish')).rejects.toThrow('Complete the product QC checklist');
    await expect(s.service.review(admin, 'r1', 'publish', { checklist: qcApproval.checklist.slice(0, 6) }))
      .rejects.toThrow('Complete the product QC checklist');
    await expect(s.service.review(admin, 'r1', 'publish', { checklist: qcApproval.checklist }))
      .rejects.toThrow('Record how you checked rate parity');
    expect(s.tx.productRevision.updateMany).not.toHaveBeenCalled();
    await s.service.review(admin, 'r1', 'publish', qcApproval);
    expect(s.tx.adminWorkItem.upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ checklist: qcApproval.checklist, decision: 'publish' }),
    }));
    expect(s.audit.write).toHaveBeenCalledWith(s.tx, expect.objectContaining({
      action: 'PRODUCT_REVISION_PUBLISHED', afterState: expect.objectContaining({ rateParityNote: qcApproval.rateParityNote }),
    }));
  });
  it('requires a second platform reviewer for an admin-created submission', async () => { const s = service(); const creator = { ...admin, sub: 'a1' }; const candidate = { ...revision, createdById: 'a1', status: ProductRevisionStatus.UNDER_REVIEW, product: { id: 'p1', tenantId: 't1', currentRevisionId: null } }; s.tx.productRevision.findFirst.mockResolvedValue(candidate); await expect(s.service.review(creator, 'r1', 'publish')).rejects.toMatchObject({ status: 409 }); expect(s.tx.productRevision.updateMany).not.toHaveBeenCalled(); });
  it('rejects a submitted revision only with a reason', async () => { const s = service(); await expect(s.service.review(admin, 'r1', 'reject', { reason: 'no' })).rejects.toMatchObject({ status: 409 }); expect(s.tx.productRevision.updateMany).not.toHaveBeenCalled(); });
  it('prevents vendor-side review even when a revision is submitted', async () => { const s = service(); await expect(s.service.review(vendor, 'r1', 'publish')).rejects.toMatchObject({ status: 409 }); });
  it('archives variants instead of deleting their commercial history', async () => { const s = service(); s.prisma.productVariant.findFirst.mockResolvedValue({ id: 'v1', productId: 'p1', product: { tenantId: 't1' }, status: VariantStatus.ACTIVE, version: 1, archivedAt: null }); s.tx.productVariant.updateMany.mockResolvedValue({ count: 1 }); s.tx.productVariant.findUniqueOrThrow.mockResolvedValue({ id: 'v1', status: VariantStatus.ARCHIVED, version: 2, archivedAt: new Date() }); await expect(s.service.archiveVariant(vendor, 'v1', { expectedVersion: 1 })).resolves.toMatchObject({ status: VariantStatus.ARCHIVED }); expect(s.tx.productVariant.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'v1', version: 1, status: { not: VariantStatus.ARCHIVED }, archivedAt: null }, data: expect.objectContaining({ status: VariantStatus.ARCHIVED, version: { increment: 1 } }) })); expect(s.audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'PRODUCT_VARIANT_ARCHIVED' })); expect(s.outbox.enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventType: 'PRODUCT_VARIANT_ARCHIVED' })); });
  it('does not allow variant code or status edits through the update endpoint', async () => { const s = service(); s.prisma.productVariant.findFirst.mockResolvedValue({ id: 'v1', productId: 'p1', product: { tenantId: 't1' }, status: VariantStatus.ACTIVE, version: 1, archivedAt: null }); await expect(s.service.updateVariant(vendor, 'v1', { variantCode: 'CHANGED', expectedVersion: 1 } as any)).rejects.toMatchObject({ status: 409 }); expect(s.tx.productVariant.update).not.toHaveBeenCalled(); });
  it('writes create variant audit and outbox records transactionally', async () => { const s = service(); s.prisma.product.findFirst.mockResolvedValue({ id: 'p1', tenantId: 't1' }); s.tx.productRevision.findFirst.mockResolvedValue({ id: 'r1', status: ProductRevisionStatus.DRAFT }); s.tx.productRevision.findUniqueOrThrow.mockResolvedValue({ id: 'r1', status: ProductRevisionStatus.DRAFT }); s.tx.productVariant.create.mockResolvedValue({ id: 'v1', variantCode: 'V1', name: 'Shared', status: VariantStatus.ACTIVE, revisionId: 'r1' }); await expect(s.service.createVariant(vendor, 'p1', { variantCode: 'V1', name: 'Shared' } as any)).resolves.toMatchObject({ id: 'v1' }); expect(s.audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'PRODUCT_VARIANT_CREATED' })); expect(s.outbox.enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventType: 'PRODUCT_VARIANT_CREATED' })); });
  it('increments variant version on editable updates', async () => { const s = service(); s.prisma.productVariant.findFirst.mockResolvedValue({ id: 'v1', productId: 'p1', product: { tenantId: 't1' }, status: VariantStatus.ACTIVE, version: 3, archivedAt: null, name: 'Old' }); s.tx.productVariant.updateMany.mockResolvedValue({ count: 1 }); s.tx.productVariant.findUniqueOrThrow.mockResolvedValue({ id: 'v1', version: 4, status: VariantStatus.ACTIVE, name: 'New' }); await expect(s.service.updateVariant(vendor, 'v1', { name: 'New', expectedVersion: 3 })).resolves.toMatchObject({ version: 4 }); expect(s.tx.productVariant.updateMany).toHaveBeenCalledWith({ where: { id: 'v1', version: 3, status: { not: VariantStatus.ARCHIVED }, archivedAt: null }, data: { name: 'New', version: { increment: 1 } } }); });
  it('rejects invalid media signatures before storage', async () => {
    const s = service();
    s.prisma.productRevision.findFirst.mockResolvedValue(revision);
    await expect(s.service.uploadMedia(vendor, 'r1', { buffer: Buffer.from('<svg>'), size: 5, originalname: 'x.svg' }, { kind: 'IMAGE' }))
      .rejects.toThrow('Unsupported or invalid image signature');
    expect(s.storage.save).not.toHaveBeenCalled();
  });
  it('validates image dimensions before the upload API stores media', () => {
    const s = service();
    const png = (width: number, height: number) => {
      const buffer = Buffer.alloc(24);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
      buffer.writeUInt32BE(width, 16); buffer.writeUInt32BE(height, 20);
      return { buffer, size: buffer.length, originalname: 'activity.png' };
    };
    expect(() => s.service.validateMediaFile(png(1500, 1000), 'IMAGE')).not.toThrow();
    expect(() => s.service.validateMediaFile(png(1499, 1000), 'IMAGE')).toThrow('1500');
  });

  it('reads lossy WebP dimensions from a VP8 keyframe', () => {
    const s = service();
    const webp = (width: number, height: number) => {
      const buffer = Buffer.alloc(30);
      buffer.write('RIFF', 0);
      buffer.writeUInt32LE(buffer.length - 8, 4);
      buffer.write('WEBPVP8 ', 8);
      buffer.writeUInt32LE(10, 16);
      Buffer.from([0x9d, 0x01, 0x2a]).copy(buffer, 23);
      buffer.writeUInt16LE(width | 0xc000, 26);
      buffer.writeUInt16LE(height | 0x4000, 28);
      return { buffer, size: buffer.length, originalname: 'activity.webp' };
    };
    expect(() => s.service.validateMediaFile(webp(1650, 1100), 'IMAGE', true)).not.toThrow();
    expect(() => s.service.validateMediaFile(webp(320, 240), 'IMAGE', true)).toThrow('1500');
    const invalid = webp(1650, 1100);
    invalid.buffer[23] = 0;
    expect(() => s.service.validateMediaFile(invalid, 'IMAGE', true)).toThrow('dimensions');
  });

  it('reads all 14 bits of a lossless WebP height', () => {
    const s = service();
    const buffer = Buffer.alloc(26);
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(buffer.length - 8, 4);
    buffer.write('WEBPVP8L', 8);
    buffer.writeUInt32LE(5, 16);
    buffer[20] = 0x2f;
    buffer.writeUInt32LE((1650 - 1) | ((1100 - 1) << 14) | (1 << 28), 21);
    const file = { buffer, size: buffer.length, originalname: 'activity.webp' };
    expect(() => s.service.validateMediaFile(file, 'IMAGE', true)).not.toThrow();
    buffer.writeUInt32LE((1650 - 1) | ((999 - 1) << 14), 21);
    expect(() => s.service.validateMediaFile(file, 'IMAGE', true)).toThrow('1650 × 999');
  });
});
