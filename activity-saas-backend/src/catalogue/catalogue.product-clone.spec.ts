import { type ExecutionContext, type INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FilePurpose, FileVisibility, OrganizationRole, PrismaClient, ProductCloneAvailabilityStatus, ProductRevisionStatus, ProductStatus, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { CommercialCalculatorService } from '../commercial/commercial-calculator.service';
import { CommercialController } from '../commercial/commercial.controller';
import { RatePlansController } from '../rate-plans/rate-plans.controller';
import { RatePlansService } from '../rate-plans/rate-plans.service';
import { SchedulesController } from '../schedules/schedules.controller';
import { CommercialService } from '../commercial/commercial.service';
import { AuditService } from '../audit/audit.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthUser } from '../common/auth.types';
import { RequestContextService } from '../common/request-context.service';
import { VendorOutletAccessService } from '../vendor-outlets/vendor-outlet-access.service';
import type { PrismaService } from '../prisma/prisma.service';
import { OutboxService } from '../outbox/outbox.service';
import { productQcChecks } from './product-qc-checklist';
import { ProductReadinessService } from './product-readiness.service';
import { CatalogueController } from './catalogue.controller';
import { CatalogueService } from './catalogue.service';
import { ProductDestinationsService } from './product-destinations.service';
import { RatePlanCalendarService } from './rate-plan-calendar.service';
import { SessionMaterializerService } from '../schedules/session-materializer.service';
import { ScheduleOperationalStateService } from '../schedules/schedule-operational-state.service';
import { SchedulesService } from '../schedules/schedules.service';
import { addDays, dateKey } from '../schedules/schedule-utils';
import { ProductCloneAvailabilityWorker } from './product-clone-availability.worker';
import { readCloneProgress } from './product-clone-availability';
import { cloneLocalDay } from './product-clone-pricing';
import { VendorAvailabilityService } from './vendor-availability.service';

describe('clone HTTP contract', () => {
  it('selects today in the schedule timezone at the UTC date boundary', () => {
    const now = new Date('2026-12-16T19:00:00.000Z');
    expect(dateKey(cloneLocalDay(now, 'Asia/Kolkata'))).toBe('2026-12-17');
    expect(dateKey(cloneLocalDay(now, 'America/Los_Angeles'))).toBe('2026-12-16');
  });

  it.each([
    [ProductCloneAvailabilityStatus.COMPLETE, false, 201],
    [ProductCloneAvailabilityStatus.COMPLETE, true, 200],
    [ProductCloneAvailabilityStatus.PENDING, false, 202],
    [ProductCloneAvailabilityStatus.PENDING, true, 202],
  ])('uses the appropriate status for %s, replayed=%s', async (availabilityStatus, replayed, httpStatus) => {
    const draft = { id: 'draft', availabilityStatus };
    const cloneProduct = jest.fn().mockResolvedValue({ draft, replayed });
    const controller = new CatalogueController({ cloneProduct } as unknown as CatalogueService,
      {} as RatePlanCalendarService, {} as VendorAvailabilityService);
    const response = { status: jest.fn() };
    await expect(controller.cloneProduct({} as AuthUser, 'source', 'key', {} as never, response as never)).resolves.toEqual(draft);
    expect(response.status).toHaveBeenCalledWith(httpStatus);
  });
});

const testUrl = process.env.CLONE_TEST_DATABASE_URL;
const describeDatabase = testUrl ? describe : describe.skip;

describeDatabase('clone through HTTP and PostgreSQL', () => {
  jest.setTimeout(30_000);
  let db: PrismaClient;
  let app: INestApplication;
  let audit: AuditService;
  let vendor: AuthUser;
  let colleague: AuthUser;
  let other: AuthUser;
  let viewer: AuthUser;
  let staff: AuthUser;
  let superAdmin: AuthUser;
  let worker: ProductCloneAvailabilityWorker;
  let materializer: SessionMaterializerService;
  let outletId: string;
  let productId: string;
  let publishedId: string;
  let publishedAt: string;
  let workingId: string;
  let workingAt: string;
  let mediaAssetId: string;

  const body = () => ({
    productName: 'Thekkady tea experience',
    countryName: 'India', stateName: 'Kerala', cityName: 'Thekkady',
    sourceRevisionId: publishedId, sourceUpdatedAt: publishedAt,
  });

  function clone(payload: object, key?: string, actor = vendor, id = productId) {
    const req = request(app.getHttpServer()).post('/products/' + id + '/clone').set('x-test-user', actor.sub);
    if (key !== undefined) req.set('Idempotency-Key', key);
    return req.send(payload);
  }

  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
        !/^\/voya_clone_[a-z0-9_]+_test$/.test(url.pathname) || url.searchParams.get('host')) {
      throw new Error('CLONE_TEST_DATABASE_URL must identify a dedicated loopback Clone Activity test database.');
    }
    db = new PrismaClient({ datasources: { db: { url: testUrl! } } });
    const [where] = await db.$queryRaw<Array<{ name: string; host: string }>>`
      SELECT current_database() AS name, host(inet_server_addr()) AS host
    `;
    expect('/' + where.name).toBe(url.pathname);
    expect(where.host).toBe('127.0.0.1');

    const tenant = await db.tenant.create({ data: { name: 'Clone catalogue tests', slug: randomUUID() } });
    const otherTenant = await db.tenant.create({ data: { name: 'Other catalogue tests', slug: randomUUID() } });
    async function actor(tenantId: string, organizationRole: OrganizationRole): Promise<AuthUser> {
      const row = await db.user.create({ data: {
        tenantId, organizationRole, email: randomUUID() + '@clone.test', passwordHash: 'test-only',
        fullName: 'Clone test vendor', role: UserRole.VENDOR,
      } });
      return { sub: row.id, email: row.email, role: row.role, organizationRole, tenantId };
    }
    vendor = await actor(tenant.id, OrganizationRole.OWNER);
    colleague = await actor(tenant.id, OrganizationRole.CATALOGUE);
    other = await actor(otherTenant.id, OrganizationRole.OWNER);
    viewer = await actor(tenant.id, OrganizationRole.VIEWER);
    async function reviewer(role: 'ADMIN' | 'SUPER_ADMIN'): Promise<AuthUser> {
      const row = await db.user.create({ data: {
        email: randomUUID() + '@clone.test', passwordHash: 'test-only', fullName: 'Clone QC reviewer', role,
      } });
      return { sub: row.id, email: row.email, role, tenantId: null };
    }
    staff = await reviewer('ADMIN');
    superAdmin = await reviewer('SUPER_ADMIN');
    const users = new Map([vendor, colleague, other, viewer, staff, superAdmin].map(user => [user.sub, user]));
    const outlet = await db.vendorOutlet.create({ data: { tenantId: tenant.id, outletCode: 'MUN', name: 'Munnar' } });
    outletId = outlet.id;
    await db.userOutletAccess.create({ data: { tenantId: tenant.id, outletId, userId: viewer.sub } });
    const secondOutlet = await db.vendorOutlet.create({ data: { tenantId: tenant.id, outletCode: 'KOC', name: 'Kochi' } });
    await db.userOutletAccess.create({ data: { tenantId: tenant.id, outletId: secondOutlet.id, userId: colleague.sub } });
    const source = await db.product.create({ data: {
      tenantId: tenant.id, outletId, status: ProductStatus.LIVE, productCode: 'SOURCE',
      currency: 'USD', sourceImportKey: 'OLD-IMPORT',
    } });
    productId = source.id;
    const asset = await db.fileAsset.create({ data: {
      tenantId: tenant.id, storageKey: 'product-media/' + randomUUID(), originalName: 'cover.jpg',
      mimeType: 'image/jpeg', sizeBytes: 1000, visibility: FileVisibility.PUBLIC, purpose: FilePurpose.PRODUCT_MEDIA,
    } });
    mediaAssetId = asset.id;
    const published = await db.productRevision.create({ data: {
      productId, versionNumber: 1, status: ProductRevisionStatus.PUBLISHED, createdById: vendor.sub,
      productName: 'Munnar tea experience', type: 'ACTIVITY', subType: 'TOUR', description: 'Published description',
      countryName: 'India', stateName: 'Kerala', cityName: 'Munnar', cityCode: 'MUN',
      address: 'Tea Museum path', lat: 10.08, lon: 77.06, meetingPoint: 'Tea Museum', endPoint: 'Tea garden',
      channels: ['DIRECT'], rank: 5, starRating: 4.9,
      reviewedAt: new Date(), reviewedById: vendor.sub,
      faqs: [{ question: 'What to bring?', answer: 'Water' }],
      sourcePayload: {
        editorVersion: 2, singleProductSpec: true, meetingPinConfirmed: true, sameEnd: true,
        admin: { approvalMode: 'PUBLISH_DIRECTLY' }, listingReview: { fields: ['description'], verifiedBy: vendor.sub },
        prototype: { endPoint: 'Tea garden', followItinerary: true, sourceId: 'old-id' },
      },
      itineraryStops: { create: { sequence: 1, stopName: 'Tea Museum', stopType: 'ATTRACTION', stayDurationMinutes: 30 } },
      bookingQuestions: { create: { code: 'PHONE', label: 'Phone', type: 'TEXT', required: true } },
      fulfilmentPolicy: { create: { mode: 'AUTO', voucherNotes: ['Bring ID'], migrationMetadata: { oldKey: true } } },
      locationVerification: { create: { providerPlaceId: 'old-place', verifiedAt: new Date() } },
      media: { create: [
        { kind: 'IMAGE', fileAssetId: mediaAssetId, description: 'Source cover', providerPlaceId: 'old-place' },
        { kind: 'IMAGE', externalUrl: 'https://example.test/external.jpg' },
      ] },
    } });
    publishedId = published.id;
    publishedAt = published.updatedAt.toISOString();
    const working = await db.productRevision.create({ data: {
      productId, versionNumber: 2, status: ProductRevisionStatus.DRAFT, createdById: vendor.sub,
      productName: 'Unpublished edits', type: 'ACTIVITY', subType: 'TOUR', description: 'Unpublished description',
      countryName: 'India', stateName: 'Kerala', cityName: 'Munnar',
    } });
    workingId = working.id;
    workingAt = working.updatedAt.toISOString();
    await db.product.update({ where: { id: productId }, data: { currentRevisionId: publishedId } });

    const prisma = db as unknown as PrismaService;
    const context = new RequestContextService();
    audit = new AuditService(context);
    const outbox = new OutboxService(prisma);
    const outlets = new VendorOutletAccessService(prisma, context);
    materializer = new SessionMaterializerService(prisma);
    const schedules = new SchedulesService(prisma, audit, outbox, materializer, new ScheduleOperationalStateService(), outlets);
    worker = new ProductCloneAvailabilityWorker(prisma, schedules, materializer);
    const destinations = new ProductDestinationsService(prisma, audit);
    const commercial = new CommercialService(prisma, audit, outbox, new CommercialCalculatorService(), outlets);
    const readiness = new ProductReadinessService(prisma, commercial, undefined, destinations);
    const catalogue = new CatalogueService(prisma, audit, outbox, {} as never, readiness, commercial, undefined, undefined, schedules, materializer, undefined,
      outlets, destinations);
    const module = await Test.createTestingModule({
      controllers: [CatalogueController, CommercialController, RatePlansController, SchedulesController],
      providers: [
        { provide: CatalogueService, useValue: catalogue },
        { provide: CommercialService, useValue: commercial },
        { provide: RatePlansService, useValue: new RatePlansService(prisma, audit, commercial, outlets) },
        { provide: SchedulesService, useValue: schedules },
        { provide: RatePlanCalendarService, useValue: {} },
        { provide: VendorAvailabilityService, useValue: {} },
      ],
    }).overrideGuard(JwtAuthGuard).useValue({
      canActivate(ctx: ExecutionContext) {
        const req = ctx.switchToHttp().getRequest();
        req.user = users.get(req.headers['x-test-user']);
        return Boolean(req.user);
      },
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  async function v2Fixture(dayCount = 40, needsResource = false, seasonStart = 3) {
    const now = new Date();
    const today = cloneLocalDay(now, 'Asia/Kolkata');
    const yesterday = addDays(today, -1);
    const season = addDays(today, seasonStart);
    const end = addDays(today, dayCount);
    const tenantId = vendor.tenantId!;
    await db.vendorProfile.upsert({ where: { tenantId }, update: {
      defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: 17,
    }, create: {
      tenantId, legalBusinessName: 'Munnar tours', operatingCity: 'Munnar', operatingRegion: 'Kerala',
      voucherShortCode: randomUUID(), defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: 17,
    } });
    const source = await db.product.create({ data: {
      tenantId, outletId, status: ProductStatus.LIVE, productCode: randomUUID(), currency: 'INR',
    } });
    const revision = await db.productRevision.create({ data: {
      productId: source.id, versionNumber: 1, status: ProductRevisionStatus.PUBLISHED, createdById: vendor.sub,
      productName: 'Published zip line', type: 'ACTIVITY', subType: 'TOUR', description: 'Published detail',
      countryName: 'India', stateName: 'Kerala', cityName: 'Munnar', sourcePayload: { editorVersion: 2, singleProductSpec: true },
    } });
    await db.product.update({ where: { id: source.id }, data: { currentRevisionId: revision.id } });
    const draft = await db.productRevision.create({ data: {
      productId: source.id, versionNumber: 2, status: ProductRevisionStatus.DRAFT, createdById: vendor.sub,
      productName: 'Unpublished zip line', type: 'ACTIVITY', subType: 'TOUR', description: 'New private content',
      countryName: 'India', stateName: 'Kerala', cityName: 'Munnar', sourcePayload: { editorVersion: 2 },
    } });
    await db.productVariant.create({ data: { productId: source.id, revisionId: draft.id, variantCode: 'PRIVATE', name: 'Unpublished option' } });
    const option = await db.productVariant.create({ data: {
      productId: source.id, revisionId: revision.id, variantCode: 'ZIP', name: 'Zip line', durationMinutes: 30,
      pickupIncluded: true, pickupInput: 'Munnar collection', pickupTimings: 'Before 8',
      sourcePayload: { editorLogistics: { v2: true, venue: 'Munnar', latitude: '10', pickupPostalZones: { standard: '685612', distant: '' } } },
      ticketTypes: { create: { name: 'Adult', ageFrom: 18 } },
      unitRows: { create: { name: 'Family group', maxPax: 4 } },
    }, include: { ticketTypes: true, unitRows: true } });
    const schedule = await db.scheduleTemplate.create({ data: {
      variantId: option.id, scheduleCode: 'AM', name: 'Morning', status: 'ACTIVE', operatingModel: 'FIXED_SLOT',
      timezone: 'Asia/Kolkata', effectiveFrom: yesterday, effectiveTo: end, operatingDays: ['MON','TUE','WED','THU','FRI','SAT','SUN'],
      capacityUnit: 'PERSON', defaultCapacity: 20, sourcePayload: { operatingStart: '09:00', operatingEnd: '12:00' },
      slotTemplates: { create: { slotCode: 'AM', startTime: '09:00', endTime: '09:30' } },
    }, include: { slotTemplates: true } });
    const plan = await db.ratePlan.create({ data: {
      variantId: option.id, ratePlanCode: 'ACTIVITY-ZIP', name: 'Published prices', validFrom: yesterday, validTo: end, currency: 'INR',
      sourcePayload: { createdFromActivityEditor: true, vendorEditorV2: true, scheduleId: schedule.id },
      scheduleMappings: { create: { scheduleTemplateId: schedule.id } },
      travellerRules: { create: { type: 'ADULT', minCount: 1 } },
      cancellationRules: { create: { minDaysBefore: 2, chargeValue: 10, chargeType: 'PERCENTAGE' } },
    } });
    const pricing = async (versionNumber: number, status: 'ACTIVE' | 'DRAFT' | 'RETIRED', effectiveFrom: Date, effectiveTo: Date, amount: number) =>
      db.ratePlanCommercialVersion.create({ data: {
        ratePlanId: plan.id, versionNumber, status, effectiveFrom, effectiveTo, supplierModel: 'COMMISSIONABLE',
        currency: 'INR', pricingUnit: 'PER_PERSON', supplierBaseAmount: amount, supplierCommissionPercent: 10,
        bookingMode: 'INSTANT', createdById: vendor.sub, activatedById: vendor.sub,
        sourcePayload: { editorV2: true, agreementPricing: true, ticketMrp: { ADULT: 2000 },
          bookingRules: { ticketTypeId: option.ticketTypes[0].id, unitId: option.unitRows[0].id, scheduleTemplateId: schedule.id },
          ratePeriods: [{ name: 'Expired', from: dateKey(addDays(today, -5)), to: dateKey(yesterday), adjustmentValue: '1' },
            { name: 'First weekend', from: dateKey(today), to: dateKey(addDays(today, 1)), adjustmentValue: '5' }],
          pricingTimezone: 'Asia/Kolkata', commissionBoost: { percent: 25 }, mrpProof: { id: 'source-proof' } },
        travellerPrices: { create: { travellerType: 'ADULT', amount } },
      } });
    await pricing(1, 'ACTIVE', yesterday, today, 850);
    const current = await pricing(2, 'ACTIVE', today, season, 1000);
    await pricing(3, 'ACTIVE', season, end, 1200);
    await pricing(4, 'DRAFT', today, end, 1999);
    await pricing(5, 'RETIRED', today, end, 1888);
    await db.ratePlan.create({ data: {
      variantId: option.id, ratePlanCode: 'PROTECTED', name: 'Special contract', validFrom: today, validTo: end,
      sourcePayload: { specialContract: true },
    } });
    await db.scheduleCalendarOverride.createMany({ data: [
      { scheduleTemplateId: schedule.id, serviceDate: yesterday, slotKey: '*', capacity: 2 },
      { scheduleTemplateId: schedule.id, serviceDate: addDays(today, 1), slotKey: '*', capacity: 12 },
      { scheduleTemplateId: schedule.id, serviceDate: addDays(today, 2), slotKey: 'AM', closed: true },
    ] });
    await db.ratePlanCalendarPrice.createMany({ data: [
      { ratePlanId: plan.id, scheduleTemplateId: schedule.id, serviceDate: yesterday, slotKey: '*', prices: { ADULT: '850' } },
      { ratePlanId: plan.id, scheduleTemplateId: schedule.id, serviceDate: season, slotKey: 'AM', prices: { ADULT: '1350' } },
      { ratePlanId: plan.id, scheduleTemplateId: schedule.id, serviceDate: end, slotKey: '*', prices: { ADULT: '1900' } },
    ] });
    await db.scheduleException.create({ data: {
      scheduleTemplateId: schedule.id, slotTemplateId: schedule.slotTemplates[0].id, serviceDate: season,
      type: 'BLACKOUT', reason: 'Maintenance', exceptionKey: 'source:' + randomUUID(),
    } });
    await db.serviceSession.create({ data: {
      scheduleTemplateId: schedule.id, slotTemplateId: schedule.slotTemplates[0].id, sessionKey: 'AM', serviceDate: today,
      status: 'OPEN', inventoryState: { create: { totalCapacity: 20, confirmedCapacity: 15, heldCapacity: 2, blockedCapacity: 1 } },
    } });
    if (needsResource) {
      const resource = await db.resource.create({ data: {
        tenantId, outletId, type: 'GUIDE', name: 'Original guide', resourceCode: randomUUID(), allocationMode: 'EXCLUSIVE', active: false,
      } });
      await db.scheduleResourceRequirement.create({ data: {
        scheduleTemplateId: schedule.id, resourceType: 'GUIDE', quantity: 1, required: true,
        requirementKey: randomUUID(), specificResourceId: resource.id,
      } });
    }
    const data = { ...body(), sourceRevisionId: revision.id, sourceUpdatedAt: revision.updatedAt.toISOString() };
    return { source, option, schedule, plan, current, today, season, end, data };
  }

  async function getClonedOption(productId: string) {
    return db.productVariant.findFirstOrThrow({ where: { productId, variantCode: 'ZIP' }, include: {
      ticketTypes: true, unitRows: true, ratePlans: { include: { scheduleMappings: true, calendarPrices: true, commercialVersions: {
        include: { travellerPrices: true }, orderBy: { versionNumber: 'asc' },
      } } }, schedules: { include: { slotTemplates: true, exceptions: true, resourceRequirements: true,
        sessions: { include: { inventoryState: true }, orderBy: { serviceDate: 'asc' } },
      } },
    } });
  }

  async function prioritizeDraft(id: string, now = new Date()) {
    await db.productCloneRequest.update({ where: { targetProductId: id },
      data: { nextRetryAt: new Date(now.getTime() - 600_000) } });
  }

  it('saves an option copy in the same draft with its own rates and inventory', async () => {
    const fixture = await v2Fixture(6);
    const draft = await db.productRevision.findFirstOrThrow({ where: { productId: fixture.source.id, status: 'DRAFT' } });
    await db.productVariant.update({ where: { id: fixture.option.id }, data: { revisionId: draft.id } });
    const source = await getClonedOption(fixture.source.id);
    const sourceSession = source.schedules[0].sessions[0];
    const asVendor = (path: string) => request(app.getHttpServer()).post(path).set('x-test-user', vendor.sub);
    const productPath = '/products/' + fixture.source.id;
    const variantPath = productPath + '/variants?draftRevisionId=';
    const optionDetails = {
      variantCode: 'RP-COPY', name: source.name + ' (copy)', durationMinutes: source.durationMinutes,
      inclusions: ['Garden entry'],
      sourcePayload: { editorLogistics: { v2: true, venue: 'East Gate', latitude: '10.1', longitude: '77.1' } },
    };
    const copyKey = randomUUID();
    const createCopy = (revisionId: string) => asVendor(variantPath + revisionId).set('Idempotency-Key', copyKey);
    await createCopy(fixture.data.sourceRevisionId).send(optionDetails).expect(409);
    const results = await Promise.all([createCopy(draft.id).send(optionDetails).expect(201), createCopy(draft.id).send(optionDetails).expect(201)]);
    const copiedOption = results[0].body;
    expect(results[1].body.id).toBe(copiedOption.id);
    expect(results.filter(response => response.body.replayed === true)).toHaveLength(1);
    await createCopy(draft.id).send({ ...optionDetails, variantCode: 'OTHER-COPY' }).expect(409);
    expect(copiedOption).toMatchObject({ revisionId: draft.id, variantCode: 'RP-COPY', inclusions: ['Garden entry'] });
    expect(copiedOption.id).not.toBe(source.id);
    await request(app.getHttpServer()).put('/variants/' + copiedOption.id + '/blueprint').set('x-test-user', vendor.sub)
      .send({ ticketTypes: [{ name: 'Adult', ageFrom: '18', countsCapacity: true }] }).expect(200);
    const from = dateKey(addDays(fixture.today, 1));
    const to = dateKey(addDays(fixture.today, 3));
    const prices = (expectedSupplierModel: string) => ({ options: [{
      variantId: copiedOption.id, editorV2: true, agreementPricing: true, expectedSupplierModel, pricingUnit: 'PER_PERSON',
      effectiveFrom: from, effectiveTo: to, travellerPrices: [{ travellerType: 'ADULT', amount: '1500' }],
      ticketMrp: { ADULT: '2000' }, availabilityBookingType: 'DATE',
      availability: { operatingModel: 'DATE_CAPACITY', timezone: 'Asia/Kolkata', effectiveFrom: from, effectiveTo: to,
        operatingStart: '09:00', operatingEnd: '12:00', defaultCapacity: 3, updateCapacity: true, capacityUnit: 'PERSON',
        operatingDays: ['MON','TUE','WED','THU','FRI','SAT','SUN'], slots: [],
      },
    }] });
    const apply = () => asVendor(productPath + '/prices-availability/apply').set('Idempotency-Key', randomUUID());
    await apply().send(prices('NET_RATE')).expect(409).expect(response => {
      expect(response.body.code).toBe('VENDOR_PRICING_AGREEMENT_CHANGED');
    });
    expect(await db.ratePlan.count({ where: { variantId: copiedOption.id } })).toBe(0);
    await apply().send(prices('COMMISSIONABLE')).expect(201);
    const copy = await db.productVariant.findUniqueOrThrow({ where: { id: copiedOption.id }, include: {
      ticketTypes: true, ratePlans: { include: { calendarPrices: true, commercialVersions: true } },
      schedules: { include: { exceptions: true, sessions: { include: { inventoryState: true } } } },
    } });
    expect(copy.ticketTypes[0].id).not.toBe(source.ticketTypes[0].id);
    expect(copy.ratePlans[0].id).not.toBe(source.ratePlans[0].id);
    expect(copy.ratePlans[0].calendarPrices).toEqual([]);
    expect(copy.ratePlans[0].commercialVersions[0].status).toBe('DRAFT');
    expect(copy.schedules[0].id).not.toBe(source.schedules[0].id);
    expect(copy.schedules[0].exceptions).toEqual([]);
    expect(copy.schedules[0].sessions.length).toBeGreaterThan(0);
    for (const session of copy.schedules[0].sessions) expect(session.inventoryState).toMatchObject({
      totalCapacity: 3, heldCapacity: 0, confirmedCapacity: 0, blockedCapacity: 0,
    });
    expect(await db.inventoryState.findUnique({ where: { id: sourceSession.inventoryState!.id } })).toMatchObject({
      heldCapacity: 2, confirmedCapacity: 15, blockedCapacity: 1,
    });
    expect(await db.productRevision.findUnique({ where: { id: draft.id } })).toMatchObject({ status: 'DRAFT' });
    expect(await db.product.findUnique({ where: { id: fixture.source.id } })).toMatchObject({ currentRevisionId: fixture.data.sourceRevisionId });
  });

  it('retains the existing open-dated booking mode and validity on an editor price patch', async () => {
    const fixture = await v2Fixture(6);
    const draft = await db.productRevision.findFirstOrThrow({ where: { productId: fixture.source.id, status: 'DRAFT' } });
    await db.productVariant.update({ where: { id: fixture.option.id }, data: { revisionId: draft.id } });
    await db.scheduleTemplate.update({ where: { id: fixture.schedule.id }, data: { operatingModel: 'ALL_DAY' } });
    await db.ratePlanCommercialVersion.updateMany({ where: { ratePlanId: fixture.plan.id }, data: {
      sourcePayload: { editorV2: true, agreementPricing: true, ticketMrp: { ADULT: '2000' },
        availabilityBookingType: 'OPEN', openDatedValidityDays: 45 },
    } });
    const apply = () => request(app.getHttpServer()).post('/products/' + fixture.source.id + '/prices-availability/apply')
      .set('x-test-user', vendor.sub).set('Idempotency-Key', randomUUID());
    const option = {
      variantId: fixture.option.id, ratePlanId: fixture.plan.id, expectedVersion: 4, updateMode: 'PATCH',
      editorV2: true, agreementPricing: true, pricingUnit: 'PER_PERSON',
      effectiveFrom: dateKey(fixture.today), effectiveTo: dateKey(fixture.end),
      travellerPrices: [{ travellerType: 'ADULT', amount: '1600' }], ticketMrp: { ADULT: '2000' },
    };
    await apply().send({ options: [option] }).expect(201);
    const applicable = await db.ratePlanCommercialVersion.findFirstOrThrow({
      where: { ratePlanId: fixture.plan.id, status: 'DRAFT', effectiveFrom: fixture.today }, include: { travellerPrices: true },
    });
    expect(applicable.sourcePayload).toMatchObject({ availabilityBookingType: 'OPEN', openDatedValidityDays: 45 });
    expect(Number(applicable.travellerPrices[0].amount)).toBe(1600);
    expect(await db.ratePlanCommercialVersion.count({
      where: { ratePlanId: fixture.plan.id, versionNumber: { gt: 5 }, status: 'DRAFT' },
    })).toBeGreaterThan(0);
    expect(await db.scheduleTemplate.findUnique({ where: { id: fixture.schedule.id } })).toMatchObject({ operatingModel: 'ALL_DAY' });
  });

  it('saves open-dated validity and the activity limits on the working draft', async () => {
    const fixture = await v2Fixture(6);
    const draft = await db.productRevision.findFirstOrThrow({ where: { productId: fixture.source.id, status: 'DRAFT' } });
    await db.productVariant.update({ where: { id: fixture.option.id }, data: { revisionId: draft.id } });
    await db.scheduleTemplate.update({ where: { id: fixture.schedule.id }, data: { operatingModel: 'ALL_DAY' } });
    await db.ratePlanCommercialVersion.updateMany({ where: { ratePlanId: fixture.plan.id }, data: {
      sourcePayload: { editorV2: true, agreementPricing: true, ticketMrp: { ADULT: '2000' },
        availabilityBookingType: 'OPEN', openDatedValidityDays: 45 },
    } });
    const url = '/products/' + fixture.source.id + '/prices-availability';
    const apply = () => request(app.getHttpServer()).post(url + '/apply')
      .set('x-test-user', vendor.sub).set('Idempotency-Key', randomUUID());
    const limits = { revisionId: draft.id, dailyTicketSalesLimit: 200, dailyVisitorLimit: 300 };
    const option = {
      variantId: fixture.option.id, ratePlanId: fixture.plan.id, expectedVersion: 4, updateMode: 'PATCH',
      editorV2: true, pricingUnit: 'PER_PERSON', agreementPricing: true,
      effectiveFrom: dateKey(fixture.today), effectiveTo: dateKey(fixture.end),
      availabilityBookingType: 'OPEN', openDatedValidityDays: 30,
    };
    await apply().send({ options: [option], openDatedLimits: { ...limits, revisionId: fixture.data.sourceRevisionId } }).expect(409);
    await apply().send({ options: [option], openDatedLimits: { ...limits, dailyVisitorLimit: 1.5 } }).expect(400);
    await apply().send({ options: [], openDatedLimits: { ...limits, dailyVisitorLimit: null } }).expect(400);
    await apply().send({ options: [option], openDatedLimits: limits }).expect(201);
    await request(app.getHttpServer()).patch('/product-revisions/' + draft.id).set('x-test-user', vendor.sub)
      .send({ sourcePayload: { editorVersion: 2, openDatedLimits: { dailyVisitorLimit: -5 } } }).expect(200);
    const applicable = await db.ratePlanCommercialVersion.findFirstOrThrow({
      where: { ratePlanId: fixture.plan.id, status: 'DRAFT', effectiveFrom: fixture.today },
    });
    const saved = await db.productRevision.findUniqueOrThrow({ where: { id: draft.id } });
    expect(saved.status).toBe('DRAFT');
    expect(saved.sourcePayload).toMatchObject({ openDatedLimits: { dailyTicketSalesLimit: 200, dailyVisitorLimit: 300 } });
    expect(applicable.sourcePayload).toMatchObject({ availabilityBookingType: 'OPEN', openDatedValidityDays: 30 });
    const published = await db.productRevision.findUniqueOrThrow({ where: { id: fixture.data.sourceRevisionId } });
    expect(published.sourcePayload || {}).not.toHaveProperty('openDatedLimits');
  });

  it('creates distinct draft IDs and safe content from the published revision', async () => {
    const key = randomUUID();
    const { body: result } = await clone(body(), key).expect(201);
    expect(result).toMatchObject({ status: 'DRAFT', availabilityStatus: 'COMPLETE', publicCode: expect.stringMatching(/^TA-KL-/),
      reviewRequired: expect.arrayContaining(['LOCATION', 'ITINERARY', 'MEDIA', 'RATES', 'AVAILABILITY']), warnings: [expect.any(String)] });
    expect(result.id).not.toBe(productId);
    expect(result.revisionId).not.toBe(publishedId);
    const product = await db.product.findUniqueOrThrow({ where: { id: result.id } });
    expect(product).toMatchObject({ outletId, status: 'DRAFT', currency: 'USD', currentRevisionId: result.revisionId, sourceImportKey: null });
    expect(product.productCode).toBe(result.productCode);
    const revision = await db.productRevision.findUniqueOrThrow({ where: { id: result.revisionId }, include: {
      media: true, itineraryStops: true, bookingQuestions: true, fulfilmentPolicy: true, locationVerification: true, variants: true,
    } });
    expect(revision).toMatchObject({
      versionNumber: 1, productId: result.id, description: 'Published description', cityName: 'Thekkady',
      address: null, cityCode: null, lat: null, lon: null, meetingPoint: null, endPoint: null, locationVerification: null,
      reviewedAt: null, reviewedById: null, channels: [], rank: null, starRating: null,
      sourcePayload: { editorVersion: 2, singleProductSpec: true, listingReview: { fields: ['description'] },
        prototype: { followItinerary: true }, meetingPinConfirmed: false },
      media: [{ fileAssetId: mediaAssetId, providerPlaceId: null }],
      itineraryStops: [{ sequence: 1, productRevisionId: revision.id, stopName: 'Tea Museum' }],
      bookingQuestions: [{ code: 'PHONE', productRevisionId: revision.id }],
      fulfilmentPolicy: { migrationMetadata: null, voucherNotes: ['Bring ID'] },
      variants: [],
    });
    expect(revision.sourcePayload).not.toHaveProperty('admin');
    expect(revision.sourcePayload).not.toHaveProperty('prototype.endPoint');
    expect(revision.sourcePayload).not.toHaveProperty('listingReview.verifiedBy');
    expect(revision.media[0].id).not.toBe((await db.productMedia.findFirstOrThrow({ where: { revisionId: publishedId, fileAssetId: mediaAssetId } })).id);
    expect(await db.product.findUnique({ where: { id: productId } })).toMatchObject({ status: 'LIVE', currentRevisionId: publishedId });
    await clone({ ...body(), cityName: 'THEKKADY', productName: '  Thekkady tea experience  ' }, key).expect(200, result);
    await clone({ ...body(), productName: 'Another tea experience' }, key).expect(409).expect(r => {
      expect(r.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    });
  });

  it('rejects invalid input, stale previews and unauthorised outlets and tenants', async () => {
    await clone(body()).expect(400);
    await clone({ ...body(), outletId }, randomUUID()).expect(400);
    await clone({ ...body(), cityName: 'Unknown village' }, randomUUID()).expect(400);
    await clone({ ...body(), sourceRevisionId: workingId, sourceUpdatedAt: workingAt }, randomUUID()).expect(409);
    await clone({ ...body(), sourceUpdatedAt: '2000-01-01T00:00:00Z' }, randomUUID()).expect(409);
    await clone(body(), randomUUID(), viewer).expect(403);
    await clone(body(), randomUUID(), staff).expect(403);
    await clone(body(), randomUUID(), other).expect(404);
    await clone(body(), randomUUID(), colleague).expect(404);
    await db.vendorOutlet.update({ where: { id: outletId }, data: { status: 'INACTIVE' } });
    try {
      await clone(body(), randomUUID()).expect(404);
    } finally {
      await db.vendorOutlet.update({ where: { id: outletId }, data: { status: 'ACTIVE' } });
    }
  });

  it('copies the working revision when no revision has been published and preserves same-destination location fields', async () => {
    const source = await db.product.create({ data: {
      tenantId: vendor.tenantId!, outletId, status: ProductStatus.DRAFT, productCode: randomUUID(),
    } });
    const revision = await db.productRevision.create({ data: {
      productId: source.id, versionNumber: 1, status: ProductRevisionStatus.UNDER_REVIEW, createdById: vendor.sub,
      productName: 'Munnar tea experience', type: 'ACTIVITY', subType: 'TOUR', description: 'In-review content',
      countryName: 'India', stateName: 'Kerala', cityName: 'Munnar', address: 'Tea Museum path',
      sourcePayload: { meetingPinConfirmed: true },
    } });
    const { body: result } = await clone({
      ...body(), sourceRevisionId: revision.id, sourceUpdatedAt: revision.updatedAt.toISOString(), cityName: 'munnar',
    }, randomUUID(), vendor, source.id).expect(201);
    expect(await db.productRevision.findUnique({ where: { id: result.revisionId } })).toMatchObject({
      status: 'DRAFT', description: 'In-review content', cityName: 'Munnar', address: 'Tea Museum path',
      sourcePayload: { meetingPinConfirmed: false },
    });
  });

  it('commits one draft and audit event on simultaneous retries, then replays after source archive', async () => {
    const key = randomUUID();
    const replies = await Promise.all([clone(body(), key), clone(body(), key), clone(body(), key)]);
    expect(replies.map(r => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(replies.map(r => r.body.id)).size).toBe(1);
    const draftId = replies[0].body.id;
    const where = { tenantId: vendor.tenantId!, idempotencyKey: key };
    expect(await db.productCloneRequest.count({ where })).toBe(1);
    expect(await db.auditLog.count({ where: { action: 'PRODUCT_CLONED', entityId: draftId } })).toBe(1);
    await db.product.update({ where: { id: productId }, data: { status: ProductStatus.ARCHIVED } });
    try {
      await clone(body(), key).expect(200, replies[0].body);
      await clone(body(), randomUUID()).expect(409);
      await clone(body(), key, colleague).expect(404);
      await db.product.update({ where: { id: draftId }, data: { deletedAt: new Date() } });
      await clone(body(), key).expect(404);
      expect(await db.productCloneRequest.count({ where })).toBe(1);
    } finally {
      await db.product.update({ where: { id: productId }, data: { status: ProductStatus.LIVE } });
    }
  });

  it('copies published V2 rates, remaps editor references, and creates independent stock with local date boundaries', async () => {
    const fixture = await v2Fixture();
    await db.productVariant.create({ data: {
      productId: fixture.source.id, revisionId: fixture.data.sourceRevisionId,
      variantCode: 'ZIP-AFTERNOON', name: 'Afternoon option', status: 'INACTIVE',
      schedules: { create: { scheduleCode: 'PM', name: 'Afternoon', status: 'INACTIVE', timezone: 'Asia/Kolkata',
        capacityUnit: 'PERSON', effectiveFrom: fixture.today, effectiveTo: fixture.end } },
    } });
    const key = randomUUID();
    const { body: draft } = await clone(fixture.data, key, vendor, fixture.source.id).expect(202);
    expect(draft.availabilityStatus).toBe('PENDING');
    await clone(fixture.data, key, vendor, fixture.source.id).expect(202, draft);
    await request(app.getHttpServer()).get('/products/' + draft.id).set('x-test-user', vendor.sub).expect(200).expect(response => {
      expect(response.body.cloneSetup).toMatchObject({ availabilityStatus: 'PENDING', reviewRequired: ['LOCATION', 'RATES', 'AVAILABILITY'] });
    });
    const copied = await getClonedOption(draft.id);
    expect(await db.productVariant.findMany({ where: { productId: draft.id }, orderBy: { variantCode: 'asc' },
      select: { variantCode: true, status: true } })).toEqual([
      { variantCode: 'ZIP', status: 'ACTIVE' }, { variantCode: 'ZIP-AFTERNOON', status: 'INACTIVE' },
    ]);
    expect(copied.id).not.toBe(fixture.option.id);
    expect(copied.pickupInput).toBeNull();
    expect(copied.sourcePayload).not.toHaveProperty('editorLogistics.latitude');
    const [schedule] = copied.schedules;
    const [plan] = copied.ratePlans;
    expect(copied.ratePlans).toHaveLength(1);
    expect(plan.id).not.toBe(fixture.plan.id);
    expect(schedule.id).not.toBe(fixture.schedule.id);
    expect(plan.scheduleMappings).toMatchObject([{ scheduleTemplateId: schedule.id, ratePlanId: plan.id }]);
    expect(plan.calendarPrices).toMatchObject([{ serviceDate: fixture.season, scheduleTemplateId: schedule.id, slotKey: 'AM', prices: { ADULT: '1350' } }]);
    expect(plan.commercialVersions.map(v => [Number(v.travellerPrices[0].amount), v.status, Number(v.supplierCommissionPercent), v.activatedById]))
      .toEqual([[1000, 'DRAFT', 17, null], [1200, 'DRAFT', 17, null]]);
    expect(plan.commercialVersions[0].sourcePayload).toMatchObject({
      bookingRules: { ticketTypeId: copied.ticketTypes[0].id, unitId: copied.unitRows[0].id, scheduleTemplateId: schedule.id },
      ratePeriods: [{ name: 'First weekend' }],
    });
    expect(plan.commercialVersions[0].sourcePayload).not.toHaveProperty('mrpProof');
    expect(plan.commercialVersions[0].sourcePayload).not.toHaveProperty('commissionBoost');
    expect(schedule.exceptions[0].slotTemplateId).toBe(schedule.slotTemplates[0].id);
    expect(schedule.sessions).toEqual([]);
    await request(app.getHttpServer()).post('/product-revisions/' + draft.revisionId + '/submit')
      .set('x-test-user', vendor.sub).send({ confirmed: true }).expect(409).expect(r => {
        expect(r.body.code).toBe('CLONE_AVAILABILITY_PENDING');
      });

    await prioritizeDraft(draft.id);
    expect(await worker.runNext()).toBe(true);
    expect(await worker.runNext()).toBe(true);
    const ready = (await getClonedOption(draft.id)).schedules[0];
    expect(ready.sessions).toHaveLength(40);
    expect(ready.sessions.slice(0, 4).map(session => [dateKey(session.serviceDate), session.status, session.inventoryState?.totalCapacity]))
      .toEqual([[dateKey(fixture.today), 'OPEN', 20], [dateKey(addDays(fixture.today, 1)), 'OPEN', 12],
        [dateKey(addDays(fixture.today, 2)), 'CLOSED', 20], [dateKey(fixture.season), 'BLACKOUT', 20]]);
    expect(ready.sessions[0].inventoryState).toMatchObject({ heldCapacity: 0, confirmedCapacity: 0, blockedCapacity: 0 });
    await db.ratePlanTravellerPrice.update({ where: { id: plan.commercialVersions[0].travellerPrices[0].id }, data: { amount: 1500 } });
    const sourceRate = await db.ratePlanTravellerPrice.findFirstOrThrow({ where: { commercialVersionId: fixture.current.id } });
    expect(Number(sourceRate.amount)).toBe(1000);
    const originalSession = await db.serviceSession.findFirstOrThrow({ where: { scheduleTemplateId: fixture.schedule.id }, include: { inventoryState: true } });
    expect(originalSession.inventoryState).toMatchObject({ totalCapacity: 20, confirmedCapacity: 15, heldCapacity: 2, blockedCapacity: 1 });
    await clone(fixture.data, key, vendor, fixture.source.id).expect(200).expect(r => {
      expect(r.body).toMatchObject({ id: draft.id, availabilityStatus: 'COMPLETE' });
    });
  });

  it('copies legacy current-product options and keeps their inactive schedules inactive', async () => {
    const fixture = await v2Fixture(5);
    const { source, option, plan, schedule, today } = fixture;
    const published = await db.productRevision.update({
      where: { id: fixture.data.sourceRevisionId }, data: { sourcePayload: { editorVersion: 1 } },
    });
    await db.productVariantTicketType.deleteMany({ where: { variantId: option.id } });
    await db.productVariant.update({ where: { id: option.id }, data: {
      revisionId: null, sourcePayload: { prototype: { ticketTypes: [{ name: 'Family', ageFrom: '3', countsCapacity: true, id: 'legacy-ui' }] } },
    } });
    await db.scheduleTemplate.update({ where: { id: schedule.id }, data: { status: 'INACTIVE' } });
    await db.ratePlanCommercialVersion.updateMany({ where: { ratePlanId: plan.id }, data: {
      sourcePayload: { pricingTimezone: 'Asia/Kolkata' },
    } });
    const { body: draft } = await clone({ ...fixture.data, sourceUpdatedAt: published.updatedAt.toISOString() },
      randomUUID(), vendor, source.id).expect(201);
    expect(draft.availabilityStatus).toBe('NEEDS_REVIEW');
    const copied = await getClonedOption(draft.id);
    expect(copied.sourcePayload).toMatchObject({ prototype: { ticketTypes: [{ name: 'Family', ageFrom: '3', countsCapacity: true }] } });
    expect(copied.sourcePayload).not.toHaveProperty('prototype.ticketTypes.0.id');
    expect(copied.revisionId).toBe(draft.revisionId);
    expect(copied.schedules).toMatchObject([{ status: 'INACTIVE', sessions: [] }]);
    expect(copied.ratePlans[0].commercialVersions).toMatchObject([
      { status: 'DRAFT', effectiveFrom: today },
      { status: 'DRAFT', effectiveFrom: fixture.season },
    ]);
    expect(copied.ratePlans[0].commercialVersions.map(rate => Number(rate.supplierCommissionPercent))).toEqual([10, 10]);
  });

  it('rejects a dangling top-level pricing reference and rolls back the clone', async () => {
    const fixture = await v2Fixture();
    await db.ratePlan.update({ where: { id: fixture.plan.id }, data: {
      sourcePayload: { vendorEditorV2: true, scheduleId: randomUUID() },
    } });
    const before = await db.product.count({ where: { tenantId: vendor.tenantId! } });
    await clone(fixture.data, randomUUID(), vendor, fixture.source.id).expect(409).expect(response => {
      expect(response.body.code).toBe('CLONE_REFERENCE_INVALID');
    });
    expect(await db.product.count({ where: { tenantId: vendor.tenantId! } })).toBe(before);
  });

  it('clears the cloned option venue and pickup when the draft moves again', async () => {
    const fixture = await v2Fixture(5);
    const { body: draft } = await clone({ ...fixture.data, cityName: 'Munnar' }, randomUUID(), vendor, fixture.source.id).expect(202);
    await prioritizeDraft(draft.id);
    await worker.runNext();
    const before = await getClonedOption(draft.id);
    expect(before.pickupInput).toBe('Munnar collection');
    expect(before.sourcePayload).toHaveProperty('editorLogistics.latitude', '10');
    await request(app.getHttpServer()).patch('/product-revisions/' + draft.revisionId).set('x-test-user', vendor.sub)
      .send({ cityName: 'Kochi' }).expect(200);
    const after = await getClonedOption(draft.id);
    expect(after).toMatchObject({ pickupInput: null, pickupTimings: null, version: before.version + 1 });
    expect(after.sourcePayload).not.toHaveProperty('editorLogistics.latitude');
    expect(after.sourcePayload).not.toHaveProperty('editorLogistics.pickupPostalZones');
    expect(await db.productVariant.findUnique({ where: { id: fixture.option.id } })).toMatchObject({ pickupInput: 'Munnar collection' });
  });

  it('requires a fresh venue pin when a meeting-point clone moves to a different destination', async () => {
    const fixture = await v2Fixture(5);
    await db.productVariant.update({ where: { id: fixture.option.id }, data: {
      pickupIncluded: false, sourcePayload: { editorLogistics: { v2: true, venue: 'Old gate', latitude: '10', longitude: '77' } },
    } });
    const { body: draft } = await clone(fixture.data, randomUUID(), vendor, fixture.source.id).expect(202);
    const target = await getClonedOption(draft.id);
    expect(target.sourcePayload).toHaveProperty('editorLogistics.pinRequired', true);
    expect(target.sourcePayload).not.toHaveProperty('editorLogistics.latitude');
    const readiness = () => request(app.getHttpServer()).get('/products/' + draft.id + '/readiness').set('x-test-user', vendor.sub).expect(200);
    expect((await readiness()).body.sections.options.reasonCodes).toContain('OPTION_VENUE_PIN_REQUIRED');
    await prioritizeDraft(draft.id);
    await worker.runNext();
    await request(app.getHttpServer()).patch('/variants/' + target.id).set('x-test-user', vendor.sub)
      .send({ expectedVersion: target.version, sourcePayload: {
        editorLogistics: { v2: true, pinRequired: true, venue: 'New gate', latitude: '9.59', longitude: '77.16' },
      } }).expect(200);
    expect((await readiness()).body.sections.options.reasonCodes).not.toContain('OPTION_VENUE_PIN_REQUIRED');
  });

  it('rolls back activation and stock on worker failure, then resumes only the unfinished date range', async () => {
    const fixture = await v2Fixture();
    const { body: draft } = await clone(fixture.data, randomUUID(), vendor, fixture.source.id).expect(202);
    const now = new Date();
    await prioritizeDraft(draft.id, now);
    const materialize = materializer.materializeInTransaction.bind(materializer);
    const fail = jest.spyOn(materializer, 'materializeInTransaction').mockImplementationOnce(async (...args) => {
      await materialize(...args);
      throw new Error('Simulated crash before writing checkpoint');
    });
    try {
      expect(await worker.runNext(now)).toBe(true);
    } finally {
      fail.mockRestore();
    }
    const where = { targetProductId: draft.id };
    const failed = await db.productCloneRequest.findUniqueOrThrow({ where });
    expect(failed).toMatchObject({ retryCount: 1, availabilityStatus: 'PENDING', leaseExpiresAt: null });
    expect((await getClonedOption(draft.id)).schedules[0]).toMatchObject({ status: 'INACTIVE', sessions: [] });
    const retry = new Date(now.getTime() + 10000);
    await worker.runNext(retry);
    const first = (await getClonedOption(draft.id)).schedules[0];
    expect(first.sessions).toHaveLength(30);
    expect(first.status).toBe('ACTIVE');
    await db.productCloneRequest.update({ where, data: { leaseExpiresAt: new Date(retry.getTime() - 1) } });
    await worker.runNext(retry);
    const second = (await getClonedOption(draft.id)).schedules[0];
    expect(second.sessions).toHaveLength(40);
    expect(second.sessions.slice(0, 30).map(row => row.id)).toEqual(first.sessions.map(row => row.id));
    expect(await db.auditLog.count({ where: { action: 'SCHEDULE_ACTIVATED', entityId: first.id } })).toBe(1);
    expect(await db.productCloneRequest.findUniqueOrThrow({ where })).toMatchObject({ availabilityStatus: 'COMPLETE' });
  });

  it('rolls back the copied V2 graph before commit and detects a stale target schedule after retrying creation', async () => {
    const fixture = await v2Fixture(5);
    const key = randomUUID();
    const write = audit.write.bind(audit);
    const fail = jest.spyOn(audit, 'write').mockImplementationOnce(async (...args) => {
      await write(...args);
      throw new Error('Injected failure after copying the complete price and schedule graph');
    });
    const where = { tenantId_idempotencyKey: { tenantId: vendor.tenantId!, idempotencyKey: key } };
    const productsBefore = await db.product.count({ where: { tenantId: vendor.tenantId! } });
    try {
      await clone(fixture.data, key, vendor, fixture.source.id).expect(500);
    } finally {
      fail.mockRestore();
    }
    expect(await db.productCloneRequest.findUnique({ where })).toBeNull();
    expect(await db.product.count({ where: { tenantId: vendor.tenantId! } })).toBe(productsBefore);
    const { body: result } = await clone(fixture.data, key, vendor, fixture.source.id).expect(202);
    const target = (await getClonedOption(result.id)).schedules[0];
    await db.scheduleTemplate.update({ where: { id: target.id }, data: { version: { increment: 1 }, defaultCapacity: 28 } });
    await prioritizeDraft(result.id);
    await worker.runNext();
    const state = await db.productCloneRequest.findUniqueOrThrow({ where });
    expect(state.availabilityStatus).toBe('NEEDS_REVIEW');
    expect(readCloneProgress(state.progress).issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'SCHEDULE_CHANGED' })]));
    expect(await db.serviceSession.count({ where: { scheduleTemplateId: target.id } })).toBe(0);
    await request(app.getHttpServer()).post('/products/' + result.id + '/clone/retry')
      .set('x-test-user', vendor.sub).expect(202);
    await prioritizeDraft(result.id);
    await worker.runNext();
    expect((await getClonedOption(result.id)).schedules[0].sessions[0].inventoryState?.totalCapacity).toBe(28);
  });

  it('preserves required resource quantities and retries setup after the outlet can satisfy them', async () => {
    const fixture = await v2Fixture(4, true);
    const { body: draft } = await clone(fixture.data, randomUUID(), vendor, fixture.source.id).expect(202);
    await prioritizeDraft(draft.id);
    await worker.runNext();
    const where = { targetProductId: draft.id };
    const held = await db.productCloneRequest.findUniqueOrThrow({ where });
    expect(held.availabilityStatus).toBe('NEEDS_REVIEW');
    expect(readCloneProgress(held.progress).issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'RESOURCE_REVIEW' })]));
    const blocked = (await getClonedOption(draft.id)).schedules[0];
    expect(blocked.sessions).toHaveLength(0);
    expect(blocked.resourceRequirements).toMatchObject([{ specificResourceId: null, resourceType: 'GUIDE', quantity: 1, required: true }]);
    await db.resource.create({ data: {
      tenantId: vendor.tenantId!, outletId, type: 'GUIDE', name: 'Available guide', resourceCode: randomUUID(), allocationMode: 'EXCLUSIVE',
    } });
    await request(app.getHttpServer()).post('/products/' + draft.id + '/clone/retry')
      .set('x-test-user', vendor.sub).expect(202);
    await prioritizeDraft(draft.id);
    await worker.runNext();
    expect(await db.productCloneRequest.findUniqueOrThrow({ where })).toMatchObject({ availabilityStatus: 'COMPLETE' });
    expect((await getClonedOption(draft.id)).schedules[0].sessions).toHaveLength(4);
  });

  it('requires replacement rates covering the original selling window after an agreement model change', async () => {
    const fixture = await v2Fixture(4);
    await db.ratePlanCommercialVersion.updateMany({
      where: { ratePlanId: fixture.plan.id, status: 'ACTIVE', effectiveFrom: fixture.season }, data: { effectiveTo: null },
    });
    await db.vendorProfile.update({ where: { tenantId: vendor.tenantId! }, data: { defaultSupplierModel: 'NET_RATE' } });
    const { body: draft } = await clone(fixture.data, randomUUID(), vendor, fixture.source.id).expect(201);
    expect(draft.availabilityStatus).toBe('NEEDS_REVIEW');
    const row = await db.productCloneRequest.findUniqueOrThrow({ where: { targetProductId: draft.id } });
    expect(readCloneProgress(row.progress).issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'AGREEMENT_REVIEW', rateFrom: dateKey(fixture.today), rateTo: dateKey(fixture.season) }),
      expect.objectContaining({ code: 'AGREEMENT_REVIEW', rateFrom: dateKey(fixture.season), rateTo: dateKey(fixture.end) }),
    ]));
    const copied = await getClonedOption(draft.id);
    expect(copied.ratePlans).toHaveLength(0);
    expect(copied.schedules[0]).toMatchObject({ status: 'INACTIVE', sessions: [] });
    await request(app.getHttpServer()).post('/product-revisions/' + draft.revisionId + '/submit')
      .set('x-test-user', vendor.sub).send({ confirmed: true }).expect(409).expect(r => {
        expect(r.body.code).toBe('CLONE_AVAILABILITY_NEEDS_REVIEW');
      });

    const replacement = await db.ratePlan.create({ data: {
      variantId: copied.id, name: 'Replacement prices', ratePlanCode: 'REPLACEMENT',
      validFrom: fixture.today, validTo: fixture.season, currency: 'INR',
      commercialVersions: { create: {
        versionNumber: 1, status: 'DRAFT', effectiveFrom: fixture.today, effectiveTo: fixture.end,
        currency: 'INR', pricingUnit: 'PER_PERSON', supplierModel: 'NET_RATE', bookingMode: 'INSTANT',
        supplierBaseAmount: 950, createdById: vendor.sub, travellerPrices: { create: { travellerType: 'ADULT', amount: 950 } },
        sourcePayload: { agreementPricing: true, ticketMrp: { ADULT: 2000 } },
      } },
    } });
    const retry = () => request(app.getHttpServer()).post('/products/' + draft.id + '/clone/retry')
      .set('x-test-user', vendor.sub);
    await retry().expect(200).expect(response => expect(response.body.issues)
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: 'AGREEMENT_REVIEW', rateFrom: dateKey(fixture.season) })])));
    await db.ratePlan.update({ where: { id: replacement.id }, data: {
      validTo: fixture.end, scheduleMappings: { create: { scheduleTemplateId: copied.schedules[0].id } },
    } });
    await retry().expect(202).expect(response => {
      expect(response.body.issues.some((issue: { code: string }) => issue.code === 'AGREEMENT_REVIEW')).toBe(false);
    });
    await prioritizeDraft(draft.id);
    await worker.runNext();
    expect(await db.productCloneRequest.findUniqueOrThrow({ where: { targetProductId: draft.id } }))
      .toMatchObject({ availabilityStatus: 'COMPLETE' });
  });

  it('displays the published clone source only for eligible vendors', async () => {
    const list = (actor: AuthUser) => request(app.getHttpServer()).get('/products/listing?search=SOURCE')
      .set('x-test-user', actor.sub);
    const rowOf = (rows: Array<{ id: string }>) => rows.find(row => row.id === productId);
    const vendorList = await list(vendor).expect(200);
    expect(rowOf(vendorList.body.items)).toMatchObject({
      actions: expect.arrayContaining(['CLONE']),
      cloneSource: { revisionId: publishedId, updatedAt: publishedAt, versionNumber: 1, status: 'PUBLISHED', hasUnpublishedEdits: true },
    });
    const viewerList = await list(viewer).expect(200);
    expect(rowOf(viewerList.body.items)).not.toHaveProperty('cloneSource');
    expect(rowOf(viewerList.body.items)).toMatchObject({ actions: expect.not.arrayContaining(['CLONE']) });
    await request(app.getHttpServer()).get('/products/' + productId + '/clone/source')
      .set('x-test-user', vendor.sub).expect(200).expect(response => {
        expect(response.body).toMatchObject({ revisionId: publishedId, updatedAt: publishedAt });
      });
    await request(app.getHttpServer()).get('/products/' + productId + '/clone/source')
      .set('x-test-user', colleague.sub).expect(404);
  });

  it('confirms a saved review, rejects a stale draft version, and restores destination-dependent review tasks', async () => {
    const { body: draft } = await clone(body(), randomUUID()).expect(201);
    const initial = await db.productRevision.findUniqueOrThrow({ where: { id: draft.revisionId } });
    const confirm = (at: Date, actor = vendor) => request(app.getHttpServer()).patch('/products/' + draft.id + '/clone/review')
      .set('x-test-user', actor.sub).send({ section: 'LOCATION', revisionId: draft.revisionId, revisionUpdatedAt: at.toISOString() });
    await confirm(initial.updatedAt, colleague).expect(404);
    await request(app.getHttpServer()).post('/product-revisions/' + draft.revisionId + '/submit')
      .set('x-test-user', superAdmin.sub).send({ confirmed: true }).expect(409);
    await confirm(initial.updatedAt).expect(200).expect(response => expect(response.body.reviewRequired).not.toContain('LOCATION'));
    await request(app.getHttpServer()).patch('/product-revisions/' + draft.revisionId).set('x-test-user', vendor.sub)
      .send({ cityName: 'Kochi' }).expect(200);
    await confirm(initial.updatedAt).expect(409).expect(response => expect(response.body.code).toBe('CLONE_DRAFT_CHANGED'));
    const detail = await request(app.getHttpServer()).get('/products/' + draft.id).set('x-test-user', vendor.sub).expect(200);
    expect(detail.body.cloneSetup.reviewRequired).toEqual(expect.arrayContaining(['LOCATION', 'ITINERARY', 'MEDIA', 'RATES', 'AVAILABILITY', 'FULFILMENT']));
    expect(await db.auditLog.count({ where: { action: 'PRODUCT_CLONE_SECTION_REVIEWED', entityId: draft.revisionId } })).toBe(1);
    expect((await db.productRevision.findUniqueOrThrow({ where: { id: publishedId } })).cityName).toBe('Munnar');
  });

  it('moves a complete cloned draft from vendor review through fresh admin QC before activating rates', async () => {
    const fixture = await v2Fixture(42, false, 35);
    const category = await db.activityCategory.create({ data: {
      code: randomUUID(), name: 'Clone review activity', subcategories: { create: { code: 'WALK', name: 'Walk' } },
    } });
    const content = await db.productRevision.update({ where: { id: fixture.data.sourceRevisionId }, data: {
      category: category.code, subCategory: 'WALK', meetingModel: 'FLEXIBLE_ENTRY', followItinerary: false,
      shortDescription: 'A guided introduction to the scenic estate and its local history.',
      description: 'Explore the forest trail and surrounding estate before your zip line session. A member of the local team will explain the safety rules, provide the equipment and guide each guest through the route.',
      highlights: ['Walk along the estate trail', 'Meet the local guides', 'Zip line above the forest'],
      included: ['Safety gear'], notIncluded: ['Hotel transfers'], cancellationPreset: 'FLEXIBLE',
      voucherCodeSource: 'PLATFORM', voucherAcceptedAs: 'MOBILE', voucherInstructions: 'Show the voucher at the entrance.',
      media: { create: { kind: 'IMAGE', fileAssetId: mediaAssetId } },
      fulfilmentPolicy: { create: {
        mode: 'AUTO', operationsContactName: 'Tour team', operationsContactEmail: 'tour@example.test',
        operationsContactPhone: '9876543210', emergencyContactPhone: '9876543210',
      } },
    } });
    for (const kind of ['VOYA_REVENUE', 'TAX'] as const) {
      await db.commercialRule.create({ data: {
        code: randomUUID(), name: 'QC test ' + kind, kind, scopeType: 'VENDOR', vendorTenantId: vendor.tenantId!,
        createdById: staff.sub, versions: { create: {
          status: 'ACTIVE', versionNumber: 1, effectiveFrom: addDays(fixture.today, -10), priority: 100000,
          createdById: staff.sub, config: kind === 'TAX' ? { percent: '18' } : { model: 'MARKUP_PERCENT', percent: '10' },
        } },
      } });
    }
    const sourceRates = await db.ratePlanCommercialVersion.findMany({ where: { ratePlanId: fixture.plan.id } });
    for (const rate of sourceRates) await db.ratePlanCommercialVersion.update({ where: { id: rate.id }, data: {
      sourcePayload: { ...(rate.sourcePayload as object), bookingRules: {
        refundPolicy: { kind: 'THRESHOLD_REFUND', rules: [{ value: 24, unit: 'hours', refundPct: 100 }], finalRefundPct: 0 },
      } },
    } });
    const { body: draft } = await clone({ ...fixture.data, productName: 'Thekkady forest zip line', sourceUpdatedAt: content.updatedAt.toISOString() },
      randomUUID(), vendor, fixture.source.id).expect(202);
    await prioritizeDraft(draft.id);
    await worker.runNext();
    await worker.runNext();
    const path = '/product-revisions/' + draft.revisionId + '/submit';
    const publish = (actor: AuthUser, checklist: string[]) => request(app.getHttpServer())
      .post('/admin/product-revisions/' + draft.revisionId + '/publish').set('x-test-user', actor.sub)
      .send({ checklist, rateParityNote: 'Checked the vendor price list.' });
    const checklist = productQcChecks.map(check => check.key);
    await publish(vendor, checklist).expect(403);
    await publish(staff, checklist).expect(409);
    await request(app.getHttpServer()).post(path).set('x-test-user', vendor.sub).send({ confirmed: true }).expect(409)
      .expect(response => expect(response.body.code).toBe('CLONE_REVIEW_REQUIRED'));
    const detail = await request(app.getHttpServer()).get('/products/' + draft.id).set('x-test-user', vendor.sub).expect(200);
    const revision = detail.body.revisions.find((row: { id: string }) => row.id === draft.revisionId);
    for (const section of detail.body.cloneSetup.reviewRequired) {
      await request(app.getHttpServer()).patch('/products/' + draft.id + '/clone/review')
        .set('x-test-user', vendor.sub).send({ section, revisionId: revision.id, revisionUpdatedAt: revision.updatedAt }).expect(200);
    }
    await request(app.getHttpServer()).get('/products/' + draft.id + '/readiness').set('x-test-user', vendor.sub).expect(200)
      .expect(response => expect(response.body.reasonCodes).toEqual([]));

    const pendingOption = await getClonedOption(draft.id);
    const pendingPlan = pendingOption.ratePlans[0];
    const pendingRate = pendingPlan.commercialVersions[0];
    await request(app.getHttpServer()).post('/rate-plan-commercial-versions/' + pendingRate.id + '/activate')
      .set('x-test-user', vendor.sub).expect(409).expect(response => expect(response.body.code).toBe('CLONE_QC_REQUIRED'));
    await request(app.getHttpServer()).post(path).set('x-test-user', vendor.sub).send({ confirmed: true }).expect(201)
      .expect(response => expect(response.body.status).toBe('UNDER_REVIEW'));
    await request(app.getHttpServer()).get('/admin/product-revisions/review').set('x-test-user', staff.sub).expect(200)
      .expect(response => expect(response.body).toEqual(expect.arrayContaining([expect.objectContaining({ id: draft.revisionId, productId: draft.id })])));
    await request(app.getHttpServer()).patch('/rate-plans/' + pendingPlan.id).set('x-test-user', vendor.sub)
      .send({ name: 'Changed during QC' }).expect(409).expect(response => expect(response.body.code).toBe('CLONE_QC_IN_PROGRESS'));
    await request(app.getHttpServer()).patch('/rate-plan-commercial-versions/' + pendingRate.id).set('x-test-user', vendor.sub)
      .send({ supplierBaseAmount: '2000' }).expect(409).expect(response => expect(response.body.code).toBe('CLONE_QC_IN_PROGRESS'));
    await request(app.getHttpServer()).post('/schedules/' + pendingOption.schedules[0].id + '/materialize').set('x-test-user', vendor.sub)
      .send({ expectedVersion: pendingOption.schedules[0].version, dateFrom: dateKey(fixture.today), dateTo: dateKey(fixture.today) })
      .expect(409).expect(response => expect(response.body.code).toBe('CLONE_QC_IN_PROGRESS'));
    await request(app.getHttpServer()).patch('/products/' + draft.id + '/currency').set('x-test-user', vendor.sub)
      .send({ currency: 'USD' }).expect(409).expect(response => expect(response.body.code).toBe('CLONE_QC_IN_PROGRESS'));
    await publish(staff, checklist.slice(1)).expect(409);
    expect(await db.product.findUnique({ where: { id: draft.id } })).toMatchObject({ status: 'DRAFT' });
    const clonedOption = await getClonedOption(draft.id);
    expect(clonedOption.ratePlans[0].commercialVersions.every(rate => rate.status === 'DRAFT')).toBe(true);
    await db.vendorProfile.update({ where: { tenantId: vendor.tenantId! }, data: { defaultSupplierCommissionPercent: 18 } });
    await publish(staff, checklist).expect(409).expect(response => expect(response.body.code).toBe('CLONE_RATE_REVIEW_REQUIRED'));
    await db.vendorProfile.update({ where: { tenantId: vendor.tenantId! }, data: { defaultSupplierCommissionPercent: 17 } });
    await publish(staff, checklist).expect(201);
    expect(await db.product.findUnique({ where: { id: draft.id } })).toMatchObject({ status: 'LIVE', currentRevisionId: draft.revisionId });
    expect(await db.adminWorkItem.findUnique({ where: { type_referenceId: { type: 'PRODUCT', referenceId: draft.revisionId } } }))
      .toMatchObject({ checklist, decidedById: staff.sub, decision: 'publish' });
    expect((await getClonedOption(draft.id)).ratePlans[0].commercialVersions.every(rate => rate.status === 'ACTIVE' && rate.activatedById === staff.sub)).toBe(true);
    expect(await db.product.findUnique({ where: { id: fixture.source.id } })).toMatchObject({ status: 'LIVE', currentRevisionId: content.id });
    expect((await db.ratePlanCommercialVersion.findUniqueOrThrow({ where: { id: fixture.current.id } })).activatedById).toBe(vendor.sub);
  });

  it('rolls back the request, records and audit when the transaction fails and allows the same key to retry', async () => {
    const key = randomUUID();
    const where = { tenantId: vendor.tenantId! };
    const products = await db.product.count({ where });
    const audits = await db.auditLog.count({ where: { ...where, action: 'PRODUCT_CLONED' } });
    const write = audit.write.bind(audit);
    const fail = jest.spyOn(audit, 'write').mockImplementationOnce(async (...args) => {
      await write(...args);
      throw new Error('Injected transaction failure');
    });
    try {
      await clone(body(), key).expect(500);
    } finally {
      fail.mockRestore();
    }
    expect(await db.product.count({ where })).toBe(products);
    expect(await db.productCloneRequest.count({ where: { ...where, idempotencyKey: key } })).toBe(0);
    expect(await db.auditLog.count({ where: { ...where, action: 'PRODUCT_CLONED' } })).toBe(audits);
    await clone(body(), key).expect(201);
    expect(await db.product.count({ where })).toBe(products + 1);
  });
});
