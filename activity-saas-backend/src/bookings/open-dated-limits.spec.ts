import { randomUUID } from 'node:crypto';
import { BookingMode, Prisma, PrismaClient } from '@prisma/client';
import { AuthUser } from '../common/auth.types';
import { FulfilmentService } from '../fulfilment/fulfilment.service';
import { InventoryReservationService } from '../inventory/inventory-reservation.service';
import { PrismaService } from '../prisma/prisma.service';
import { addDays } from '../schedules/schedule-utils';
import { BookingCreateDto, BookingPreviewDto } from './booking.dto';
import { BookingSnapshotService } from './booking-snapshot.service';
import { BookingsService } from './bookings.service';
import { localPurchaseDate, openDatedSalesLimitError, openDatedVisitorLimitError } from './open-dated';
import { demoHost, gatewayId } from './payment-flow';

const timezone = 'Asia/Kolkata';
const testUrl = process.env.OPEN_DATED_TEST_DATABASE_URL;
const describeDatabase = testUrl ? describe : describe.skip;

it('starts a new daily limit at the activity’s local midnight', () => {
  expect(localPurchaseDate(new Date('2026-12-17T18:29:59Z'), timezone)).toEqual(new Date('2026-12-17'));
  expect(localPurchaseDate(new Date('2026-12-17T18:30:00Z'), timezone)).toEqual(new Date('2026-12-18'));
});

describeDatabase('open-dated limits with PostgreSQL', () => {
  jest.setTimeout(30_000);
  let db: PrismaClient;
  let vendor: AuthUser;
  let agent: AuthUser;
  let outletId: string;
  let channelId: string;
  let voucherAssetId: string;
  let checkout: BookingsService;
  let fulfilment: FulfilmentService;
  const policyFingerprint = 'daily-limit-test-policy';
  const modes = new Map<string, { id: string; mode: BookingMode }>();

  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
        url.pathname !== '/voya_open_dated_limits_test' || url.searchParams.has('host')) {
      throw new Error('OPEN_DATED_TEST_DATABASE_URL must identify the dedicated loopback test database.');
    }
    db = new PrismaClient({ datasources: { db: { url: testUrl! } } });
    const [where] = await db.$queryRaw<Array<{ name: string; host: string }>>`
      SELECT current_database() AS name, host(inet_server_addr()) AS host
    `;
    expect(where).toEqual({ name: 'voya_open_dated_limits_test', host: '127.0.0.1' });
    const supplier = await db.tenant.create({ data: {
      name: 'Open ticket test supplier', slug: randomUUID(), kind: 'VENDOR',
      vendorProfile: { create: {
        legalBusinessName: 'Munnar gardens', operatingCity: 'Munnar', operatingRegion: 'Kerala',
        voucherShortCode: randomUUID(), verificationStatus: 'VERIFIED',
      } },
    } });
    const agency = await db.tenant.create({ data: {
      name: 'Open ticket test agent', slug: randomUUID(), kind: 'TRAVEL_AGENT',
      agentProfile: { create: { legalBusinessName: 'Test agent', verificationStatus: 'APPROVED' } },
    } });
    async function actor(tenantId: string, role: 'VENDOR' | 'TRAVEL_AGENT'): Promise<AuthUser> {
      const row = await db.user.create({ data: {
        tenantId, role, organizationRole: 'OWNER', email: randomUUID() + '@open-ticket.test',
        fullName: 'Test user', passwordHash: 'test-only',
      } });
      return { sub: row.id, tenantId, role, organizationRole: row.organizationRole, email: row.email };
    }
    vendor = await actor(supplier.id, 'VENDOR');
    agent = await actor(agency.id, 'TRAVEL_AGENT');
    outletId = (await db.vendorOutlet.create({
      data: { tenantId: supplier.id, outletCode: 'MUN', name: 'Munnar' },
    })).id;
    channelId = (await db.distributionChannel.upsert({
      where: { code: 'VOYA_AGENT' }, create: { code: 'VOYA_AGENT', name: 'VOYA Agent' }, update: {},
    })).id;
    voucherAssetId = (await db.fileAsset.create({ data: {
      tenantId: supplier.id, storageKey: randomUUID(), originalName: 'voucher.pdf', mimeType: 'application/pdf',
      sizeBytes: 100, purpose: 'BOOKING_VOUCHER', visibility: 'PRIVATE',
    } })).id;
    const prisma = db as unknown as PrismaService;
    const audit = { write: jest.fn() } as never;
    const outbox = { enqueue: jest.fn() } as never;
    const commercial = {
      evaluateInternal: async ({ ratePlanId }: { ratePlanId: string }) => {
        const version = modes.get(ratePlanId)!;
        return {
          ready: true, bookingMode: version.mode, openDatedValidityDays: 30, confirmationSlaMinutes: 10,
          finalAmount: '100', currency: 'INR', ratePlanCommercialVersionId: version.id,
          quoteFingerprint: 'price-' + ratePlanId, reasonCodes: [], supplier: { vendorPayable: '80' },
        };
      },
      projectForAgent: ({ finalAmount, currency }: { finalAmount: string; currency: string }) => ({ finalAmount, currency }),
      toBookingSnapshotData: ({ ratePlanCommercialVersionId }: { ratePlanCommercialVersionId: string }):
        Omit<Prisma.BookingEconomicsSnapshotUncheckedCreateInput, 'bookingId'> => ({
        ratePlanCommercialVersionId, currency: 'INR', pricingUnit: 'PER_PERSON', supplierCommercialModel: 'NET_RATE',
        supplierGrossBasis: 100, supplierCommission: 20, vendorPayable: 80, taxMode: 'NONE', taxAmount: 0, taxContext: {},
        voyaRevenue: 20, agentFacingAmount: 100, agentCommission: 0,
        promotionAmount: 0, promotionContext: {}, focAmount: 0, focContext: {}, finalAmount: 100,
        commercialEligibility: {}, calculationInputs: {}, calculationOutputs: {}, ruleTrace: {},
      }),
    };
    const inventory = new InventoryReservationService(prisma, audit, outbox,
      { resourceReadiness: async () => ({ ready: true }) } as never);
    checkout = new BookingsService(prisma, {} as never, audit, outbox, {
      evaluate: async () => ({ eligible: true, gates: [], capacityConsumption: 1 }),
    } as never, commercial as never, inventory,
    { load: async () => ({ policy: [], fingerprint: policyFingerprint }) } as never,
    new BookingSnapshotService(), { forAgent: (row: { id: string }) => ({ id: row.id }) } as never);
    fulfilment = new FulfilmentService(prisma, {} as never, audit, outbox,
      { evaluate: () => ({ ready: true }) } as never, {} as never, undefined, inventory);
  });

  afterAll(async () => db?.$disconnect());

  async function fixture(dailyTicketSalesLimit: number, dailyVisitorLimit: number, mode: BookingMode = 'INSTANT') {
    const today = localPurchaseDate(new Date(), timezone);
    const yesterday = addDays(today, -1);
    const end = addDays(today, 40);
    const product = await db.product.create({ data: {
      tenantId: vendor.tenantId!, outletId, status: 'LIVE', productCode: randomUUID(),
    } });
    const revisionFields = {
      productId: product.id, createdById: vendor.sub, type: 'ACTIVITY' as const, subType: 'TOUR',
      countryName: 'India', stateName: 'Kerala', cityName: 'Munnar',
    };
    const revision = await db.productRevision.create({ data: {
      ...revisionFields, versionNumber: 1, status: 'PUBLISHED',
      productName: 'Tea garden entry', description: 'Published ticket.',
      sourcePayload: { openDatedLimits: { dailyTicketSalesLimit, dailyVisitorLimit } },
      fulfilmentPolicy: { create: { mode: 'AUTO' } },
    } });
    await db.product.update({ where: { id: product.id }, data: { currentRevisionId: revision.id } });
    await db.productRevision.create({ data: {
      ...revisionFields, versionNumber: 2, status: 'DRAFT',
      productName: 'Unpublished limits', description: 'Draft ticket.',
      sourcePayload: { openDatedLimits: { dailyTicketSalesLimit: 1, dailyVisitorLimit: 1 } },
    } });
    async function option(code: string) {
      const variant = await db.productVariant.create({
        data: { productId: product.id, revisionId: revision.id, variantCode: code, name: code },
      });
      const schedule = await db.scheduleTemplate.create({ data: {
        variantId: variant.id, scheduleCode: code, name: code, operatingModel: 'ALL_DAY', status: 'ACTIVE',
        timezone, effectiveFrom: yesterday, effectiveTo: end,
        operatingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'], capacityUnit: 'BOOKING', defaultCapacity: 20,
      } });
      const session = await db.serviceSession.create({ data: {
        scheduleTemplateId: schedule.id, serviceDate: today, sessionKey: 'DATE',
        inventoryState: { create: { totalCapacity: 20 } },
      } });
      const plan = await db.ratePlan.create({ data: {
        variantId: variant.id, ratePlanCode: code, name: code, validFrom: yesterday, validTo: end,
        scheduleMappings: { create: { scheduleTemplateId: schedule.id } }, channelMappings: { create: { channelId } },
      } });
      const version = await db.ratePlanCommercialVersion.create({ data: {
        ratePlanId: plan.id, versionNumber: 1, effectiveFrom: yesterday, createdById: vendor.sub, bookingMode: mode,
      } });
      modes.set(plan.id, { id: version.id, mode });
      return { ratePlanId: plan.id, sessionId: session.id };
    }
    return { first: await option('ENTRY'), second: await option('ENTRY_PLUS'), productId: product.id, today };
  }

  function selection(ratePlanId: string, quantity: number): BookingPreviewDto {
    return { ratePlanId, openDated: true, travellers: [{ travellerType: 'ADULT', quantity, isLead: true }] };
  }

  async function prepare(ratePlanId: string, pax: number): Promise<BookingCreateDto> {
    const dto = selection(ratePlanId, pax);
    const quote = await checkout.preview(agent, dto);
    expect(quote.eligible).toBe(true);
    if (!('quoteFingerprint' in quote)) throw new Error('Expected bookable quote');
    return {
      ...dto, customerName: 'Test guest', expectedQuoteFingerprint: quote.quoteFingerprint!,
      expectedCancellationPolicyFingerprint: policyFingerprint, expectedContextFingerprint: quote.contextFingerprint!,
      cancellationPolicyAcknowledged: true, priceChangeAcknowledged: false,
    };
  }

  async function voucher(bookingId: string) {
    const code = randomUUID();
    await db.bookingFulfilment.create({ data: {
      bookingId, mode: 'AUTO', vouchers: { create: {
        bookingId, versionNumber: 1, voucherCode: code, fileAssetId: voucherAssetId,
        sourceEvidenceFingerprint: 'test', contentFingerprint: 'test',
      } },
    } });
    return code;
  }

  it('enforces one sales allowance across options at commit and replays the winning checkout', async () => {
    const { first, second, productId } = await fixture(3, 12);
    const inputs = await Promise.all([prepare(first.ratePlanId, 2), prepare(second.ratePlanId, 2)]);
    const keys = [randomUUID(), randomUUID()];
    const results = await Promise.allSettled(inputs.map((input, i) => checkout.create(agent, input, keys[i])));
    expect(results).toEqual(expect.arrayContaining([
      { status: 'fulfilled', value: { id: expect.any(String) } },
      { status: 'rejected', reason: expect.objectContaining({ response: openDatedSalesLimitError }) },
    ]));
    const winner = results.findIndex(result => result.status === 'fulfilled');
    const saved = await db.booking.findFirstOrThrow({ where: { productId } });
    expect(saved).toMatchObject({ pax: 2, sessionId: null, status: 'CONFIRMED' });
    await expect(checkout.create(agent, inputs[winner], keys[winner])).resolves.toEqual({ id: saved.id });
    expect(await db.booking.count({ where: { productId } })).toBe(1);
    const blocked = await checkout.preview(agent, selection(second.ratePlanId, 2));
    expect(blocked).toMatchObject({ eligible: false, openDatedTicketsLeft: 1, gates: expect.arrayContaining([
      expect.objectContaining({ status: 'FAIL', code: openDatedSalesLimitError.code }),
    ]) });
    await db.booking.update({ where: { id: saved.id }, data: { status: 'CANCELLED' } });
    expect(await checkout.preview(agent, selection(second.ratePlanId, 2))).toMatchObject({ openDatedTicketsLeft: 1 });
  });

  it.each(['VENDOR_CONFIRMATION', 'MANUAL_ON_REQUEST'] as const)('releases expired %s purchase reservations', async mode => {
    const { first, second, productId } = await fixture(2, 10, mode);
    const input = await prepare(first.ratePlanId, 2);
    await checkout.create(agent, input, randomUUID());
    expect(await checkout.preview(agent, selection(second.ratePlanId, 1))).toMatchObject({
      eligible: false, openDatedTicketsLeft: 0,
    });
    await db.booking.updateMany({ where: { productId }, data: { confirmationDueAt: new Date(0) } });
    expect(await checkout.preview(agent, selection(second.ratePlanId, 2))).toMatchObject({
      eligible: true, openDatedTicketsLeft: 2,
    });
    await expect(checkout.create(agent, await prepare(second.ratePlanId, 2), randomUUID()))
      .resolves.toEqual({ id: expect.any(String) });
  });

  it('applies the same allowance to paid checkout and charges only once', async () => {
    const env = process.env;
    process.env = { ...env, VOYA_NEW_PUBLIC_URL: demoHost, VENDOR_PORTAL_URL: demoHost };
    try {
      await db.paymentGatewayConfig.upsert({
        where: { id: gatewayId }, update: { enabled: true }, create: { id: gatewayId, enabled: true, updatedBy: vendor.sub },
      });
      const { first, second } = await fixture(2, 10);
      const dto = { ...await prepare(first.ratePlanId, 2), method: 'CARD', paymentVersion: 0 };
      const key = randomUUID();
      const failed = await checkout.checkout(agent, { ...dto, outcome: 'FAIL' }, key);
      expect(failed).toMatchObject({ state: 'FAILED' });
      const pending = await checkout.checkout(agent, { ...dto, outcome: 'PEND', paymentVersion: 1 }, key);
      expect(pending).toMatchObject({ state: 'PENDING' });
      expect(await checkout.preview(agent, selection(second.ratePlanId, 2))).toMatchObject({ openDatedTicketsLeft: 2 });
      const stale = { ...await prepare(second.ratePlanId, 1), method: 'CARD', outcome: 'CAPTURE', paymentVersion: 0 } as const;
      const capture = { ...dto, outcome: 'CAPTURE', paymentVersion: 2 } as const;
      const result = await checkout.checkout(agent, capture, key);
      expect(result).toMatchObject({ booking: { id: expect.any(String) } });
      await expect(checkout.checkout(agent, capture, key)).resolves.toEqual(result);
      await expect(checkout.checkout(agent, stale, randomUUID())).rejects.toMatchObject({ response: openDatedSalesLimitError });
      expect(await db.paymentTransaction.count({ where: { action: 'CAPTURE', order: { requestKey: key } } })).toBe(1);
    } finally {
      process.env = env;
    }
  });

  it('admits one competing party, keeps the blocked voucher usable and counts the visit on its own date', async () => {
    const { first, second, today, productId } = await fixture(10, 3);
    const one = await checkout.create(agent, await prepare(first.ratePlanId, 2), randomUUID());
    const two = await checkout.create(agent, await prepare(second.ratePlanId, 2), randomUUID());
    const rows = await db.booking.findMany({ where: { id: { in: [one.id, two.id] } }, orderBy: { id: 'asc' } });
    // Both tickets were sold yesterday but are being used today. Each also has a separate schedule.
    const yesterday = addDays(today, -1);
    await db.booking.updateMany({ where: { productId }, data: { openValidFrom: yesterday } });
    const codes = await Promise.all(rows.map(row => voucher(row.id)));
    const results = await Promise.allSettled(rows.map((row, i) => fulfilment.checkIn(vendor, row.id, undefined, codes[i])));
    expect(results).toEqual(expect.arrayContaining([
      { status: 'fulfilled', value: expect.objectContaining({ id: expect.any(String) }) },
      { status: 'rejected', reason: expect.objectContaining({ response: openDatedVisitorLimitError }) },
    ]));
    const winner = results.findIndex(result => result.status === 'fulfilled');
    const admitted = await db.booking.findUniqueOrThrow({ where: { id: rows[winner].id }, include: { redemption: true } });
    const refused = await db.booking.findUniqueOrThrow({ where: { id: rows[1 - winner].id }, include: { redemption: true } });
    expect(admitted).toMatchObject({ status: 'REDEEMED', openValidFrom: yesterday, serviceDate: today });
    expect(refused).toMatchObject({ status: 'CONFIRMED', sessionId: null, redemption: null });
    await expect(fulfilment.checkIn(vendor, admitted.id, undefined, codes[winner])).resolves.toEqual(admitted.redemption);
    expect(await db.inventoryAllocation.count({ where: { bookingId: refused.id } })).toBe(0);
    expect(await checkout.preview(agent, selection(first.ratePlanId, 2))).toMatchObject({ openDatedTicketsLeft: 10 });
    // A prior day's redemption leaves today's visitor allowance available.
    await db.booking.update({ where: { id: admitted.id }, data: { serviceDate: yesterday } });
    await expect(fulfilment.checkIn(vendor, refused.id, undefined, codes[1 - winner]))
      .resolves.toMatchObject({ bookingId: refused.id });
  });
});
