import { Prisma, PrismaClient, AgentVerificationStatus, BookingMode, BookingStatus, ChargeType, CommercialRuleKind, CommercialRuleVersionStatus, CommercialScopeType, CommercialStackingMode, CommercialVersionStatus, EvidenceMatchMode, FulfilmentEvidenceKind, FulfilmentMode, OrganizationRole, PricingUnit, PayoutStatus, ProductRevisionStatus, ProductStatus, ProductType, RatePlanStatus, SupplierCommercialModel, TenantKind, TravellerType, UserRole, VendorVerificationStatus, VariantStatus } from '@prisma/client';
import { hash } from 'bcryptjs';
import { PDFDocument } from 'pdf-lib';
import { renewableDocumentTypes } from '../src/vendor/document-health';
import { mkdir, writeFile } from 'fs/promises';
import { join, resolve } from 'path';
import { zonedTimeToUtc } from '../src/schedules/schedule-utils';
import { allocateVendorVoucherShortCode } from '../src/common/public-identifiers';
import { encryptSecret, maskAccountNumber } from '../src/common/secret-crypto';
import { onboardingBankProof } from '../src/onboarding/onboarding-bank';

const db = new PrismaClient();
const storageRoot = resolve(process.env.STORAGE_ROOT || join(process.cwd(), 'storage'));
const days = (offset: number) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + offset); return d; };
const slug = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
const samples = [
  ['Sunrise Trek to Top Station', ProductType.ACTIVITY, 'TICKET_ONLY', ProductStatus.LIVE, 1, 4.8, 'Guided early-morning trek through the Munnar highlands with sunrise viewpoints and local guide support.'],
  ['Athirappilly Excursion from Kochi to Munnar', ProductType.ACTIVITY, 'SIGHTSEEING', ProductStatus.LIVE, 2, 4.9, 'En-route excursion to Athirappilly Waterfalls while travelling from Kochi to Munnar.'],
  ['Photoshoot at Tata Tea Museum', ProductType.ACTIVITY, 'TICKET_ONLY', ProductStatus.DRAFT, 3, 4.8, 'Tea-estate photoshoot experience with edited images and optional museum visit.'],
  ['Traditional Meal of Kerala', ProductType.MEALS, 'MEALS', ProductStatus.DRAFT, 4, 4.5, 'Traditional Kerala meal experience served on the Kochi-Munnar route.'],
  ['Bus Tickets from Bangalore to Munnar', ProductType.TRANSFER, 'POINT_TO_POINT', ProductStatus.LIVE, 5, 5, 'Overnight semi-sleeper bus transfer between Bangalore and Munnar.'],
] as const;

async function main() {
  if (!['development', 'demo'].includes(process.env.NODE_ENV || '')) {
    throw new Error('Demo seed requires NODE_ENV=development or demo.');
  }
  const demoPassword = process.env.DEMO_PASSWORD;
  if (!demoPassword) throw new Error('DEMO_PASSWORD must be configured before seeding demo users.');
  const passwordHash = await hash(demoPassword, 12);
  const created = await db.$transaction(async tx => {
    // Never repair an existing workspace or reset credentials, even after a partial import.
    if (await tx.tenant.findFirst({ select: { id: true } }) || await tx.user.findFirst({ select: { id: true } })) return false;
    await seedEmptyDatabase(tx, passwordHash);
    return true;
  }, { timeout: 60000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  console.log(created ? 'Seeded demo vendor, super admin, admin and agent users from DEMO_PASSWORD.'
    : 'Skipped demo seed: existing tenants or users were left unchanged.');
}

async function seedEmptyDatabase(prisma: Prisma.TransactionClient, passwordHash: string) {
  const tenant = await prisma.tenant.create({ data: { name: 'Blue Mountain Adventures', slug: 'blue-mountain-adventures', kind: TenantKind.VENDOR } });
  const agentTenant = await prisma.tenant.create({ data: { name: 'Demo Travel Agent', slug: 'demo-travel-agent', kind: TenantKind.TRAVEL_AGENT } });
  const vendorUser = await prisma.user.create({ data: { email: 'vendor@voya.demo', passwordHash, fullName: 'Binu Mathew', role: UserRole.VENDOR, organizationRole: OrganizationRole.OWNER, tenantId: tenant.id } });
  const adminUser = await prisma.user.create({ data: { email: 'superadmin@voya.demo', passwordHash, fullName: 'Voya Super Admin', role: UserRole.SUPER_ADMIN } });
  await prisma.user.create({ data: { email: 'admin@voya.demo', passwordHash, fullName: 'Voya Admin', role: UserRole.ADMIN } });
  await prisma.user.create({ data: { email: 'agent@voya.demo', passwordHash, fullName: 'Demo Travel Agent', role: UserRole.TRAVEL_AGENT, organizationRole: OrganizationRole.OWNER, tenantId: agentTenant.id } });
  await prisma.agentProfile.create({ data: { tenantId: agentTenant.id, legalBusinessName: 'Demo Travel Agent', verificationStatus: AgentVerificationStatus.APPROVED, reviewReason: 'Controlled Phase 5 demo fixture' } });

  const legalBusinessName = 'Blue Mountain Adventures Pvt. Ltd.';
  const addressLine = '12 Sample Tea Garden Road';
  const city = 'Munnar', state = 'Kerala', pinCode = '685612';
  const owner = { role: 'Owner / authorised signatory', name: vendorUser.fullName, designation: 'Director', mobile: '0000000001', email: vendorUser.email, hours: '09:00–18:00 Mon–Sat' };
  const operations = { role: 'Reservations & operations', name: 'Maya Demo', designation: 'Operations lead', mobile: '0000000002', email: 'operations@example.com', hours: '07:00–22:00 daily' };
  const accounts = { role: 'Accounts & payouts', name: 'Ravi Demo', designation: 'Accounts lead', mobile: '0000000003', email: 'accounts@example.com', hours: '10:00–18:00 Mon–Sat' };
  const emergency = { role: 'On-ground emergency', name: 'Tara Demo', designation: 'Duty manager', mobile: '0000000004', email: 'duty@example.com', hours: '24 hours daily' };
  const sampleNumber = '000000004821';
  const beneficiary = {
    accountNumberMasked: maskAccountNumber(sampleNumber), accountHolder: legalBusinessName,
    bankName: 'Demo Bank Only', ifsc: 'DEMO0000000', currency: 'INR',
  };
  const accountType = 'CURRENT';
  const profile = await prisma.vendorProfile.create({ data: {
    tenantId: tenant.id, voucherShortCode: await allocateVendorVoucherShortCode(prisma),
    legalBusinessName, displayName: tenant.name, operatingCity: city, operatingRegion: state,
    gstin: '32AACCB1234F1Z5', category: 'Trekking, Nature & Wildlife', supplierType: 'Direct operator',
    registrationMobile: owner.mobile, verificationStatus: VendorVerificationStatus.VERIFIED, readinessScore: 100,
    payoutAccountMasked: beneficiary.accountNumberMasked, payoutAccountHolder: legalBusinessName,
    payoutBankName: beneficiary.bankName, payoutBranch: 'Munnar Demo', payoutIfsc: beneficiary.ifsc,
    payoutSwift: 'DEMOIN00XXX', payoutAccountType: accountType, payoutCurrency: beneficiary.currency,
    documentStatus: { gstin: { status: 'VERIFIED' }, pan: { status: 'VERIFIED' }, bankProof: { status: 'VERIFIED' }, tradeLicense: { status: 'VERIFIED' }, publicLiabilityInsurance: { status: 'VERIFIED' }, vehiclePermit: { status: 'VERIFIED' } },
  } });
  await mkdir(join(storageRoot, 'private', 'vendor-documents'), { recursive: true });
  const demoDocuments = [
    ['GSTIN', 'gstin-certificate.pdf'], ['PAN', 'pan-card.pdf'], ['BANK_PROOF', 'bank-proof.pdf'],
    ['TRADE_LICENSE', 'trade-license.pdf'], ['PUBLIC_LIABILITY_INSURANCE', 'liability-insurance.pdf'],
    ['VEHICLE_PERMIT', 'vehicle-permit.pdf'],
  ] as const;
  for (const [type, label] of demoDocuments) {
    const doc = await prisma.vendorDocument.upsert({
      where: { tenantId_type: { tenantId: tenant.id, type } }, update: {},
      create: { tenantId: tenant.id, type, currentStatus: 'VERIFIED' },
    });
    if (doc.currentStatus !== 'VERIFIED' || await prisma.vendorDocumentVersion.findFirst({ where: { vendorDocumentId: doc.id } })) continue;
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([595, 842]);
    page.drawText('VOYA DEMO ONLY - NO LEGAL VALIDITY', { x: 48, y: 745, size: 18 });
    page.drawText('Synthetic test data / ' + type, { x: 48, y: 705, size: 14 });
    const demoPdf = await pdf.save();
    const storageKey = `private/vendor-documents/demo-${tenant.id}-${type.toLowerCase()}.pdf`;
    await writeFile(join(storageRoot, storageKey), demoPdf, { flag: 'wx' });
    const asset = await prisma.fileAsset.upsert({ where: { storageKey }, update: {}, create: { tenantId: tenant.id, storageKey, originalName: label, mimeType: 'application/pdf', sizeBytes: demoPdf.length, visibility: 'PRIVATE', purpose: 'VENDOR_DOCUMENT', entityType: 'VendorDocument', createdById: vendorUser.id } });
    await prisma.vendorDocumentVersion.create({ data: {
      vendorDocumentId: doc.id, versionNumber: 1, fileAssetId: asset.id, status: 'VERIFIED',
      expiresAt: renewableDocumentTypes.has(type) ? days(365) : null,
      createdById: vendorUser.id, reviewedById: adminUser.id, reviewedAt: new Date(),
    } });
  }
  const now = new Date();
  const accountNumberCiphertext = encryptSecret(sampleNumber);
  const application = await prisma.vendorOnboardingApplication.create({ data: {
    tenantId: tenant.id, status: 'APPROVED', currentStep: 8,
    firstName: 'Binu', lastName: 'Mathew', contactNumber: owner.mobile,
    businessDisplayName: tenant.name, legalBusinessName, addressLine, city, state, pinCode,
    latitude: '10.0889000', longitude: '77.0595000',
    gstStatus: 'REGISTERED', gstin: profile.gstin, panNumber: 'AACCB1234F',
    supplementalData: {
      entityType: 'Private Limited', supplierType: profile.supplierType, yearEstablished: '2016',
      registrationNumber: 'DEMO-KL-2016-001', website: 'https://example.com/blue-mountain',
      operatingAddressSame: true, operatingCities: city, categories: profile.category,
      contacts: [owner, operations, accounts, emergency], languages: 'Malayalam, English, Tamil',
      customerHelpline: operations.mobile, settlementCycle: 'Weekly T+7 after activity date',
      paymentPreference: 'Bank transfer (demo only)',
    },
    accountHolderName: legalBusinessName, bankName: beneficiary.bankName, accountType,
    bankAccountCiphertext: accountNumberCiphertext, bankAccountMasked: beneficiary.accountNumberMasked,
    ifscCode: beneficiary.ifsc, bankOwnershipConfirmed: true, bankVerificationStatus: 'VERIFIED',
    startedAt: now, submittedAt: now, submittedById: vendorUser.id,
    reviewedAt: now, reviewedById: adminUser.id, reviewReason: 'Synthetic demo approval',
  } });
  const proofDocumentId = await onboardingBankProof(prisma, tenant.id);
  if (!proofDocumentId) throw new Error('Missing demo bank proof');
  const bank = await prisma.vendorBankAccount.create({ data: {
    tenantId: tenant.id, onboardingApplicationId: application.id, ...beneficiary,
    accountNumberCiphertext, accountType, proofDocumentId, verificationStatus: 'VERIFIED',
    verificationNote: 'Synthetic demo only. No real verification or payment destination.',
    verifiedById: adminUser.id, verifiedAt: now,
  } });
  const defaultOutlet = await prisma.vendorOutlet.create({ data: {
    tenantId: tenant.id, outletCode: 'MAIN', name: 'Main outlet', isDefault: true, bankAccountId: bank.id,
    location: [addressLine, city, state, pinCode].join(', '),
    contactName: operations.name, contactEmail: operations.email, contactPhone: operations.mobile,
  } });
  // A preference for display only. Never enable automated settlement in the fixture.
  await prisma.vendorSettlementPolicy.create({ data: {
    vendorTenantId: tenant.id, cycleMode: 'WEEKLY', weeklyDay: 1, settlementDelayDays: 7,
    eligibilityTrigger: 'SERVICE_COMPLETED', active: false, reviewRequired: true,
  } });
  const products: Record<string, { id: string }> = {};
  for (const [name, type, subType, status, rank, starRating, description] of samples) {
    let product = await prisma.product.findFirst({ where: { tenantId: tenant.id, revisions: { some: { productName: name } } } });
    const revisionStatus = status === ProductStatus.LIVE ? ProductRevisionStatus.PUBLISHED : ProductRevisionStatus.DRAFT;
    if (!product) {
      product = await prisma.product.create({ data: { tenantId: tenant.id, outletId: defaultOutlet.id, productCode: `SEED-${slug(name)}`, status, revisions: { create: { versionNumber: 1, status: revisionStatus, productName: name, type, subType, description, shortDescription: name, highlights: ['Service as described'], channels: ['B2B', 'B2C'], labels: ['Demo'], subCategory: 'Experiences', rank, starRating, cityName: 'Munnar', countryName: 'INDIA', stateName: 'Kerala', address: 'Munnar, Kerala', terms: ['Cancellation terms apply as per the selected rate plan.'], importantInfo: ['Carry a valid photo ID.'], thingsToCarry: ['Comfortable footwear', 'Water bottle'], createdById: vendorUser.id } } } });
      const revision = await prisma.productRevision.findFirstOrThrow({ where: { productId: product.id, versionNumber: 1 } });
      if (revisionStatus === ProductRevisionStatus.PUBLISHED) await prisma.product.update({ where: { id: product.id }, data: { currentRevisionId: revision.id } });
    }
    if (!product.outletId) await prisma.product.update({ where: { id: product.id }, data: { outletId: defaultOutlet.id } });
    products[name] = product;
  }
  const demoPolicies: Record<string, { mode: FulfilmentMode; requiredEvidenceKinds: FulfilmentEvidenceKind[] }> = {
    'Sunrise Trek to Top Station': { mode: FulfilmentMode.AUTO, requiredEvidenceKinds: [] },
    'Athirappilly Excursion from Kochi to Munnar': { mode: FulfilmentMode.PNR_ONLY, requiredEvidenceKinds: [FulfilmentEvidenceKind.PNR_REFERENCE] },
    'Photoshoot at Tata Tea Museum': { mode: FulfilmentMode.TICKET_QR, requiredEvidenceKinds: [FulfilmentEvidenceKind.TICKET_FILE, FulfilmentEvidenceKind.QR_TOKEN] },
  };
  for (const [productName, policy] of Object.entries(demoPolicies)) { const product = products[productName]; if (!product) continue; const revision = await prisma.productRevision.findFirst({ where: { productId: product.id, status: ProductRevisionStatus.PUBLISHED }, orderBy: { versionNumber: 'desc' } }); if (revision) await prisma.productFulfilmentPolicy.upsert({ where: { productRevisionId: revision.id }, update: { ...policy, evidenceMatchMode: EvidenceMatchMode.ANY, reviewRequired: false }, create: { productRevisionId: revision.id, ...policy, evidenceMatchMode: EvidenceMatchMode.ANY, reviewRequired: false } }); }
  const ensureVariant = async (productId: string, variantCode: string, name: string, fields: Record<string, unknown> = {}) => {
    const revision = await prisma.productRevision.findFirst({ where: { productId }, orderBy: { versionNumber: 'desc' }, select: { id: true } });
    if (!revision) throw new Error(`Cannot seed variant ${variantCode}: product ${productId} has no revision`);
    return prisma.productVariant.upsert({ where: { productId_revisionId_variantCode: { productId, revisionId: revision.id, variantCode } }, update: {}, create: { productId, revisionId: revision.id, variantCode, name, status: VariantStatus.ACTIVE, ...fields } });
  };
  const trek = products['Sunrise Trek to Top Station'];
  const shared = await ensureVariant(trek.id, 'SUNRISE_SHARED_0515', 'Shared SUV · 05:15 pickup', { durationMinutes: 240, privateShared: 'Shared', vehicleType: 'SUV (Innova/Xylo)', pickupIncluded: true, pickupTimings: '05:15 AM', dropoffIncluded: true, dropoffTimings: '10:30 AM', pickupInput: 'Munnar town pickup point', inclusions: ['Trek guide', 'Breakfast', 'Entry support'], exclusions: ['Personal expenses', 'Travel insurance'], suitableFor: ['ADULT', 'CHILD', 'SENIOR'] });
  await ensureVariant(trek.id, 'SUNRISE_PRIVATE_SUV', 'Private SUV Experience', { durationMinutes: 240, privateShared: 'Private', vehicleType: 'SUV' });
  await ensureVariant(trek.id, 'SUNSET_TREK', 'Sunset Trek Variant', { durationMinutes: 240, privateShared: 'Shared', vehicleType: 'SUV' });
  const plan = await prisma.ratePlan.upsert({ where: { variantId_ratePlanCode: { variantId: shared.id, ratePlanCode: 'RP-DEMO-001' } }, update: {}, create: { variantId: shared.id, ratePlanCode: 'RP-DEMO-001', name: 'Standard B2B', status: RatePlanStatus.ACTIVE, description: 'Flexible per-person rate for the sunrise trek.', validFrom: days(-30), validTo: days(365), basePrice: 1499, minPax: 1, maxPax: 15, affiliates: ['Holidays'], instantConfirmation: true, cutOffMinutes: 120, adultRequired: true, minAdultRequired: 1, travellerRules: { create: [{ type: TravellerType.ADULT, displayName: 'Adult', minAge: 12, maxAge: 99, minCount: 1, maxCount: 15 }, { type: TravellerType.CHILD, displayName: 'Child', minAge: 5, maxAge: 11 }, { type: TravellerType.SENIOR, displayName: 'Senior', minAge: 60, maxAge: 99 }] }, cancellationRules: { create: [{ minDaysBefore: 6, chargeValue: 0, chargeType: ChargeType.PERCENTAGE }, { minDaysBefore: 1, maxDaysBefore: 5, chargeValue: 50, chargeType: ChargeType.PERCENTAGE }, { minDaysBefore: 0, maxDaysBefore: 0, chargeValue: 100, chargeType: ChargeType.PERCENTAGE }] } } });
  const ensureCommercial = async (ratePlan: { id: string; currency: string; validFrom: Date; validTo: Date; basePrice: any }, prices: Array<[TravellerType, number]> = []) => {
    const pricingUnit = prices.length ? PricingUnit.PER_PERSON : PricingUnit.PER_BOOKING;
    const version = await prisma.ratePlanCommercialVersion.upsert({ where: { ratePlanId_versionNumber: { ratePlanId: ratePlan.id, versionNumber: 1 } }, update: { status: CommercialVersionStatus.ACTIVE, supplierModel: SupplierCommercialModel.NET_RATE, pricingUnit, supplierBaseAmount: ratePlan.basePrice, bookingMode: BookingMode.INSTANT, currency: ratePlan.currency }, create: { ratePlanId: ratePlan.id, versionNumber: 1, status: CommercialVersionStatus.ACTIVE, effectiveFrom: ratePlan.validFrom, effectiveTo: ratePlan.validTo, supplierModel: SupplierCommercialModel.NET_RATE, pricingUnit, supplierBaseAmount: ratePlan.basePrice, bookingMode: BookingMode.INSTANT, currency: ratePlan.currency, createdById: vendorUser.id, sourcePayload: { seed: 'phase3-explicit-net-rate' } } });
    for (const [travellerType, amount] of prices) await prisma.ratePlanTravellerPrice.upsert({ where: { commercialVersionId_travellerType: { commercialVersionId: version.id, travellerType } }, update: { amount }, create: { commercialVersionId: version.id, travellerType, amount } });
  };
  await ensureCommercial(plan, [[TravellerType.ADULT, 1499], [TravellerType.CHILD, 999], [TravellerType.SENIOR, 1299]]);
  let schedule = await prisma.scheduleTemplate.findFirst({ where: { variantId: shared.id, scheduleCode: 'SEED-SUNRISE-SHARED' } });
  if (!schedule) schedule = await prisma.scheduleTemplate.create({ data: { variantId: shared.id, scheduleCode: 'SEED-SUNRISE-SHARED', name: 'Sunrise shared operating schedule', status: 'ACTIVE', operatingModel: 'MULTIPLE_SLOTS', timezone: 'Asia/Kolkata', effectiveFrom: days(-30), effectiveTo: days(365), operatingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'], capacityUnit: 'PERSON', capacityUnitReviewRequired: false, defaultCapacity: 12, sourcePayload: { seed: 'phase4-operational-schedule' } } });
  await prisma.scheduleTemplate.update({ where: { id: schedule.id }, data: { status: 'ACTIVE', capacityUnitReviewRequired: false, archivedAt: null } });
  await prisma.ratePlanSchedule.upsert({ where: { ratePlanId_scheduleTemplateId: { ratePlanId: plan.id, scheduleTemplateId: schedule.id } }, update: { active: true }, create: { ratePlanId: plan.id, scheduleTemplateId: schedule.id } });
  const agentChannel = await prisma.distributionChannel.upsert({ where: { code: 'VOYA_AGENT' }, update: { active: true, name: 'Voya Travel Agent Marketplace' }, create: { code: 'VOYA_AGENT', name: 'Voya Travel Agent Marketplace' } });
  await prisma.ratePlanChannelMapping.upsert({ where: { ratePlanId_channelId: { ratePlanId: plan.id, channelId: agentChannel.id } }, update: { enabled: true }, create: { ratePlanId: plan.id, channelId: agentChannel.id, enabled: true } });
  const seedSlots = [] as Array<{ id: string; slotCode: string; startTime: string; endTime: string | null }>;
  for (const [index, startTime] of ['06:00', '09:30'].entries()) { const endTime = startTime === '06:00' ? '10:00' : '13:30'; let slot = await prisma.scheduleSlotTemplate.findFirst({ where: { scheduleTemplateId: schedule.id, startTime, archivedAt: null } }); if (!slot) slot = await prisma.scheduleSlotTemplate.create({ data: { scheduleTemplateId: schedule.id, slotCode: `SEED-${startTime.replace(':', '')}`, label: `Sunrise ${startTime}`, startTime, endTime, rank: index } }); seedSlots.push(slot); }
  for (let day = 0; day < 7; day++) for (const slot of seedSlots) { const serviceDate = days(day); const session = await prisma.serviceSession.upsert({ where: { scheduleTemplateId_serviceDate_sessionKey: { scheduleTemplateId: schedule.id, serviceDate, sessionKey: slot.slotCode } }, update: {}, create: { scheduleTemplateId: schedule.id, slotTemplateId: slot.id, serviceDate, sessionKey: slot.slotCode, localStartTime: slot.startTime, localEndTime: slot.endTime, startsAt: zonedTimeToUtc(serviceDate, slot.startTime, 'Asia/Kolkata'), endsAt: slot.endTime ? zonedTimeToUtc(serviceDate, slot.endTime, 'Asia/Kolkata') : null, status: 'OPEN', sourcePayload: { seed: 'phase4-operational-session' } } }); await prisma.inventoryState.upsert({ where: { sessionId: session.id }, update: {}, create: { sessionId: session.id, totalCapacity: 12, blockedCapacity: day === 5 ? (slot.startTime === '06:00' ? 12 : 10) : (slot.startTime === '06:00' ? 4 : 2), sourcePayload: { seed: 'phase4-operational-inventory' } } }); }
  const vehicle = await prisma.resource.upsert({ where: { tenantId_outletId_resourceCode: { tenantId: tenant.id, outletId: defaultOutlet.id, resourceCode: 'SEED-SUV-01' } }, update: { active: true, archivedAt: null }, create: { tenantId: tenant.id, outletId: defaultOutlet.id, resourceCode: 'SEED-SUV-01', name: 'Sunrise SUV 01', type: 'VEHICLE', allocationMode: 'EXCLUSIVE', sourcePayload: { seed: 'phase4-resource-example' } } });
  await prisma.scheduleResourceRequirement.upsert({ where: { requirementKey: `${schedule.id}:VEHICLE:${vehicle.id}` }, update: { required: false, active: true, archivedAt: null }, create: { scheduleTemplateId: schedule.id, resourceType: 'VEHICLE', specificResourceId: vehicle.id, quantity: 1, required: false, active: true, requirementKey: `${schedule.id}:VEHICLE:${vehicle.id}` } });
  const extras = [['Sunrise Trek to Top Station', 'SUNRISE_PRIVATE_SUV', 'Private SUV Experience', 4999], ['Sunrise Trek to Top Station', 'SUNSET_TREK', 'Sunset Trek Variant', 1799], ['Athirappilly Excursion from Kochi to Munnar', 'ATHI_STANDARD', 'Standard Waterfall Excursion', 899], ['Athirappilly Excursion from Kochi to Munnar', 'ATHI_PRIVATE', 'Private Vehicle Excursion', 3499], ['Photoshoot at Tata Tea Museum', 'PHOTO_BASIC', 'Basic Photoshoot', 1299], ['Photoshoot at Tata Tea Museum', 'PHOTO_PREMIUM', 'Premium Photoshoot', 2499], ['Traditional Meal of Kerala', 'MEAL_LUNCH', 'Kerala Lunch Experience', 999], ['Traditional Meal of Kerala', 'MEAL_DINNER', 'Kerala Dinner Experience', 1199], ['Bus Tickets from Bangalore to Munnar', 'BUS_SEMI_SLEEPER', 'Semi Sleeper Transfer', 1499]] as const;
  for (const [productName, code, name, price] of extras) { const product = products[productName]; const variant = await ensureVariant(product.id, code, name, { durationMinutes: 180, inclusions: ['Service as described'], exclusions: ['Personal expenses'] }); const extraPlan = await prisma.ratePlan.upsert({ where: { variantId_ratePlanCode: { variantId: variant.id, ratePlanCode: `SEED-${code}` } }, update: {}, create: { variantId: variant.id, ratePlanCode: `SEED-${code}`, name: 'Standard B2B', status: RatePlanStatus.ACTIVE, validFrom: days(-30), validTo: days(365), basePrice: price, minPax: 1, maxPax: 15, instantConfirmation: true, cutOffMinutes: 120 } }); await ensureCommercial(extraPlan); }
  const ensureGlobalRule = async (code: string, name: string, kind: CommercialRuleKind, config: Record<string, unknown>) => {
    const rule = await prisma.commercialRule.upsert({ where: { code_scopeType: { code, scopeType: CommercialScopeType.GLOBAL } }, update: {}, create: { code, name, kind, scopeType: CommercialScopeType.GLOBAL, createdById: adminUser.id } });
    await prisma.commercialRuleVersion.upsert({ where: { ruleId_versionNumber: { ruleId: rule.id, versionNumber: 1 } }, update: { status: CommercialRuleVersionStatus.ACTIVE, config: config as Prisma.InputJsonValue }, create: { ruleId: rule.id, versionNumber: 1, status: CommercialRuleVersionStatus.ACTIVE, effectiveFrom: days(-30), config: config as Prisma.InputJsonValue, priority: 0, stackingMode: CommercialStackingMode.EXCLUSIVE, createdById: adminUser.id, activatedById: adminUser.id } });
  };
  await ensureGlobalRule('SEED-VOYA-REVENUE-ZERO', 'Seed explicit zero Voya revenue', CommercialRuleKind.VOYA_REVENUE, { model: 'MARKUP_FIXED', fixedAmount: '0' });
  await ensureGlobalRule('SEED-TAX-NONE', 'Seed explicit non-taxable commercial quote', CommercialRuleKind.TAX, { mode: 'NONE', rate: '0', taxableBase: 'AGENT_PRE_TAX', accountableParty: 'NONE', roundingPolicy: 'HALF_UP' });
  const ensureAgentRule = async (code: string, name: string, kind: CommercialRuleKind, config: Record<string, unknown>) => { const rule = await prisma.commercialRule.upsert({ where: { code_scopeType: { code, scopeType: CommercialScopeType.AGENT } }, update: { agentTenantId: agentTenant.id }, create: { code, name, kind, scopeType: CommercialScopeType.AGENT, agentTenantId: agentTenant.id, createdById: adminUser.id } }); await prisma.commercialRuleVersion.upsert({ where: { ruleId_versionNumber: { ruleId: rule.id, versionNumber: 1 } }, update: { status: CommercialRuleVersionStatus.ACTIVE, config: config as Prisma.InputJsonValue }, create: { ruleId: rule.id, versionNumber: 1, status: CommercialRuleVersionStatus.ACTIVE, effectiveFrom: days(-30), config: config as Prisma.InputJsonValue, priority: 10, stackingMode: CommercialStackingMode.EXCLUSIVE, createdById: adminUser.id, activatedById: adminUser.id } }); };
  await ensureAgentRule('SEED-DEMO-AGENT-COMMERCIAL', 'Demo Agent markup', CommercialRuleKind.AGENT_COMMERCIAL, { model: 'NET_PLUS_MARKUP', markupAmount: '0' });
  await ensureAgentRule('SEED-DEMO-AGENT-ELIGIBILITY', 'Demo Agent allowed', CommercialRuleKind.ELIGIBILITY, { decision: 'ALLOW' });
  if (!(await prisma.promotion.findFirst({ where: { productId: trek.id, name: 'Low Occupancy Booster' } }))) await prisma.promotion.create({ data: { productId: trek.id, name: 'Low Occupancy Booster', discountPercent: 18, startsAt: new Date(), endsAt: new Date(Date.now() + 48 * 3600_000), maxDiscountedBookings: 10 } });
  const bookings = [['BK-77291', 'MakeMyTrip', 'Sunrise Trek to Top Station', 4, 5996, BookingStatus.CONFIRMED, 1], ['BK-77288', 'Klook', 'Sunrise Trek to Top Station', 2, 2998, BookingStatus.PENDING, 2], ['BK-77286', 'GetYourGuide', 'Photoshoot at Tata Tea Museum', 6, 18600, BookingStatus.PENDING, 3], ['BK-77280', 'Direct - Voya', 'Traditional Meal of Kerala', 3, 4500, BookingStatus.CONFIRMED, 4], ['BK-77275', 'Viator', 'Athirappilly Excursion from Kochi to Munnar', 3, 2697, BookingStatus.CANCELLED, 1]] as const;
  for (const [bookingCode, channel, productName, pax, amount, status, day] of bookings) {
    const productId = products[productName].id;
    const revision = await prisma.productRevision.findFirstOrThrow({
      where: { productId, productName }, orderBy: { versionNumber: 'asc' }, select: { id: true },
    });
    await prisma.booking.upsert({
      where: { bookingCode }, update: {},
      create: {
        vendorTenantId: tenant.id, outletId: defaultOutlet.id, productId, productRevisionId: revision.id,
        ratePlanId: productName === 'Sunrise Trek to Top Station' ? plan.id : null,
        bookingCode, channel, serviceDate: days(day), pax, paxBreakdown: { adult: pax }, amount, status,
        ...(status === BookingStatus.CANCELLED ? { events: { create: {
          eventType: 'ARCHIVE_RECORD_ADDED',
          reason: 'Imported as cancelled. The original cancellation reason and refund outcome are unavailable.',
        } } } : {}),
        customerName: `Demo Guest ${bookingCode.slice(-2)}`, customerEmail: `guest${bookingCode.slice(-2)}@example.com`,
      },
    });
  }
  for (const p of [{ reference: 'PO-2026-001', amount: 184220, status: PayoutStatus.SCHEDULED, dueDate: days(4) }, { reference: 'PO-2026-000', amount: 42900, status: PayoutStatus.IN_TRANSIT, dueDate: days(2) }, { reference: 'PO-2026-099', amount: 126500, status: PayoutStatus.PAID, dueDate: days(-7) }]) {
    await prisma.payout.create({ data: {
      tenantId: tenant.id, ...p, outletId: defaultOutlet.id, mockTransfer: true,
      beneficiarySnapshot: { ...beneficiary, provider: 'DEMO_ONLY' },
    } });
  }
}
main().catch((e) => { console.error(e); process.exit(1); }).finally(() => db.$disconnect());
