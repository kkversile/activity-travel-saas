import { adminProductTabs, type AdminProductTab } from './governance.dto';
import { listingCandidates, listingRevisionSelect, listingRevisions, productContentScore } from '../catalogue/product-listing-content';
import { AGENT_TIERS_SETTING_KEY, readAgentTierDefaults } from '../common/agent-tier-defaults';
import { appendFeedChanges } from '../distribution/distribution-event.service';
import { publishMmtCategoryChanges } from '../distribution/mmt-category-mappings';
import { ProductDestinationsService } from '../catalogue/product-destinations.service';
import { readCatalogueUsage } from './admin-catalogue-usage';
import { listAdminTaxonomy, readTaxonomyRetirement, setTaxonomyActive } from './admin-taxonomy-retirement';
import { lockActivityTaxonomy } from '../common/activity-taxonomy-lock';
import { refreshVendorProductFeeds } from '../distribution/vendor-availability-feed';
import { readProductRegisterFeeds } from '../distribution/product-feed-status';
import { PLATFORM_THEME_KEY, PLATFORM_THEMES, PlatformTheme, PlatformThemeColors, normalizePlatformTheme, normalizePlatformThemeColors, readPlatformTheme } from '../common/platform-theme';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { OutboxStatus } from '@prisma/client';
import { AgentCommercialChangeStatus, AgentVerificationStatus, AgentWalletCreditApprovalStatus, BookingStatus, DocumentReviewStatus, PayoutRecordType, PayoutReleaseApprovalStatus, PayoutStatus, PlatformCouponStatus, type PlatformCoupon, Prisma, ProductRevisionStatus, ProductStatus, RefundStatus, SupplierCommercialModel, TenantKind, UserRole, VendorCommercialChangeStatus, VendorOnboardingStatus, VendorVerificationStatus } from '@prisma/client';
import { hash } from 'bcryptjs';
import { canProposePlatformCoupon, canProposeVendorCommercial, requireApprovalReviewer } from '../common/work-queue-approval-roles';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { refundReviewState } from '../bookings/refund-review';
import { hasPermission } from '../common/permissions';
import { OutboxService } from '../outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { Optional } from '@nestjs/common';
import { ChannelMappingService } from '../distribution/channel-mapping.service';
import { ChannelDistributionReadinessService } from '../distribution/channel-distribution-readiness.service';
import { defaultVisitorPricingSettings, normalizeVisitorPricingSettings, VISITOR_PRICING_SETTINGS_KEY, VisitorPricingSettings } from '../common/visitor-pricing-settings';
import { ACTIVITY_CONTENT_SETTINGS_KEY, ActivityContentSettings, defaultActivityContentSettings, normalizeActivityContentSettings } from '../common/activity-content-settings';
import { VENDOR_VERIFICATION_SETTINGS_KEY, VendorVerificationSettings, defaultVendorVerificationSettings, normalizeVendorVerificationSettings } from '../common/mobile-verification-settings';
import { PublicEntity, allocatePublicCode, allocateVendorVoucherShortCode, ensurePublicIdentifier, publicIdentifier, publicIdentifierMap } from '../common/public-identifiers';
import { summarizeVendorCommercialTerms, summarizeVendorMetrics } from './vendor-metrics';
import { assertVendorOnboardingDocumentsApproved, vendorOnboardingReviewStatuses } from './vendor-onboarding-approval';
import { hasUnapprovedInitialCommission, initialCommissionReviewLimit, initialVendorReviewSelect, isInitialVendorReview, lockVendorReview, needsInitialCommissionReview, pendingVendorCommercialSelect, vendorCommercialReviewNeedsSuperAdmin } from './vendor-onboarding-commercials';
import { OnboardingEmailService } from '../onboarding/onboarding-email.service';
import { catalogueRegistrationOptions, normalizeRegistrationOfferTypes, REGISTRATION_OFFER_TYPES_SETTING_KEY } from '../common/registration-offer-types';
import type { AgentApplicationDecisionDto, AgentApplicationReviewDto, CreateAdminDto, CreatePlatformCouponDto, InviteStaffDto, VendorAccountManagerDto } from './governance.dto';
import { STAFF_ROLES, StaffRole } from '../common/staff-roles';
import { issueStaffSetup, staffDirectoryEntry, staffDirectorySelect } from './admin-staff';
import { agentTermChanges, changesOnlyAgentCredit } from './agent-commercial-review';
import { agencyApplicationReady, agencyOwnerCounts, isAwaitingAgencyOwner, isOpenAgencyApplication } from './agent-application-readiness';
import { platformCouponActivationBlocker, readPlatformCouponUsage } from './platform-coupon-usage';
import { canSelfApproveDemoCoupon } from './demo-coupon-approval';
import { readAdminDashboard } from './admin-dashboard';
import { readAdminOperationalAlerts } from './admin-operational-alerts';
import { readAdminNavigationCounts } from './admin-navigation-counts';
import { readVendorDirectory } from './vendor-directory';
import { canManageVendorAgreementRecord } from '../vendor-tools/vendor-agreement-record.service';
import { productionBookingSql, productionBookingWhere } from '../common/booking-reporting';
import { supplyContacts, updateSupplyContact, platformSettingsSnapshot, platformTemplates, previewPlatformTemplate, updatePlatformControls, updatePlatformTemplate } from './admin-platform-settings';
import type { SupplyContactDto, CompanySettingsDto, NotificationDraftDto, NotificationTemplateDto, ReviewSlaDto } from './admin-platform-settings.dto';
import { AuditFilters, listAdminAudit } from './admin-audit-query';
import { vendorPromotionImpact } from '../common/vendor-promotion-impact';
import { promotionModerationEvent } from '../common/notification-templates';
import { agentCreditStatementEvidence, latestAgentCreditStatement, summarizeAgentCredit } from './agent-credit-aging';
import { addVendorStaffNote, listVendorStaffNotes } from './vendor-staff-notes';
import { activeSupplyManager, canAssignSupplyManager, supplyManagerChoices, vendorInvitationPhone } from './vendor-invitation';
import { vendorSetupUrl } from '../common/vendor-portal-url';
import { CommercialService } from '../commercial/commercial.service';
import { readAdminProductQuotes } from './admin-product-quotes';
import { applyDueVendorCommercialChange, dueVendorCommercialWhere, scheduledVendorCommercialWhere, vendorCommercialEffectiveAt } from '../commercial/vendor-commercial-schedule';

const profileSelect = { id: true, tenantId: true, legalBusinessName: true, operatingCity: true, operatingRegion: true, supplierType: true, accountManagerName: true, defaultSupplierModel: true, defaultSupplierCommissionPercent: true, voucherShortCode: true, gstin: true, category: true, verificationStatus: true, readinessScore: true, payoutAccountMasked: true, payoutAccountHolder: true, payoutBankName: true, payoutBranch: true, payoutIfsc: true, payoutSwift: true, payoutAccountType: true, payoutCurrency: true } satisfies Prisma.VendorProfileSelect;
const documentsInclude = { vendorDocuments: { include: { versions: { orderBy: { versionNumber: 'desc' as const }, include: { fileAsset: { select: { id: true, originalName: true, mimeType: true, sizeBytes: true, visibility: true, purpose: true } } } } } } };
const AGENT_TIERS_PENDING_SETTING_KEY = 'admin.agent-tiers.pending';

function couponAmount(value: string, label: string) {
  if (!/^(?:\d{1,10}(?:\.\d{1,2})?|\.\d{1,2})$/.test(value.trim()) || Number(value) <= 0) {
    throw new BadRequestException(label + ' must be a positive amount with up to two decimal places.');
  }
  return new Prisma.Decimal(value.trim());
}

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, @Optional() private readonly distributionMappings?: ChannelMappingService, @Optional() private readonly distributionReadiness?: ChannelDistributionReadinessService, @Optional() private readonly onboardingEmail?: OnboardingEmailService, @Optional() private readonly productDestinations?: ProductDestinationsService, @Optional() private readonly commercial?: CommercialService) {}
  vendorStaffNotes(tenantId: string, before?: string) { return listVendorStaffNotes(this.prisma, tenantId, before); }
  addVendorStaffNote(actor: AuthUser, tenantId: string, input: { note: string; requestId: string }) {
    return addVendorStaffNote(this.prisma, this.audit, actor, tenantId, input);
  }

  appearance() { return readPlatformTheme(this.prisma); }

  async updateAppearance(actor: AuthUser, theme: PlatformTheme, colors?: Partial<PlatformThemeColors>) {
    this.assertSuperAdmin(actor);
    if (!PLATFORM_THEMES.includes(theme)) throw new BadRequestException('Unknown theme');
    const safeColors = normalizePlatformThemeColors(theme, colors);
    return this.prisma.$transaction(async (tx) => {
      // Nullable tenantId is not unique in PostgreSQL; serialize global creation.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(724091)::text`;
      const before = await tx.globalSetting.findFirst({ where: { tenantId: null, key: PLATFORM_THEME_KEY } });
      const saved = before
        ? await tx.globalSetting.update({ where: { id: before.id }, data: { value: { theme, colors: safeColors }, adminId: actor.sub } })
        : await tx.globalSetting.create({ data: { tenantId: null, key: PLATFORM_THEME_KEY, value: { theme, colors: safeColors }, adminId: actor.sub } });
      await this.audit.write(tx, { actor, action: 'PLATFORM_THEME_UPDATED', entityType: 'GlobalSetting', entityId: saved.id, beforeState: { theme: normalizePlatformTheme(before?.value), colors: normalizePlatformThemeColors(normalizePlatformTheme(before?.value), (before?.value as any)?.colors) }, afterState: { theme, colors: safeColors } });
      return { theme, colors: safeColors, updatedAt: saved.updatedAt };
    });
  }

  private assertSuperAdmin(actor: AuthUser) {
    if (actor.role !== UserRole.SUPER_ADMIN)
      throw new ForbiddenException('Only a Super Admin can manage platform accounts');
  }

  supplyContacts() { return supplyContacts(this.prisma); }

  saveSupplyContact(actor: AuthUser, dto: SupplyContactDto) {
    this.assertSuperAdmin(actor);
    return updateSupplyContact(this.prisma, this.audit, actor, dto);
  }

  platformControls() { return platformSettingsSnapshot(this.prisma); }

  savePlatformSla(actor: AuthUser, { version, ...sla }: ReviewSlaDto) {
    this.assertSuperAdmin(actor);
    return updatePlatformControls(this.prisma, this.audit, actor, version, { sla });
  }

  savePlatformCompany(actor: AuthUser, { version, ...company }: CompanySettingsDto) {
    this.assertSuperAdmin(actor);
    return updatePlatformControls(this.prisma, this.audit, actor, version, { company });
  }

  notificationTemplates() { return platformTemplates(this.prisma); }

  previewNotificationTemplate(event: string, dto: NotificationDraftDto) {
    return previewPlatformTemplate(event, dto);
  }

  saveNotificationTemplate(actor: AuthUser, event: string, dto: NotificationTemplateDto) {
    this.assertSuperAdmin(actor);
    return updatePlatformTemplate(this.prisma, this.audit, actor, event, dto);
  }

  async commercialGuardrails() {
    const row = await this.prisma.commercialGuardrailConfiguration.findUniqueOrThrow({ where: { id: 'default' } });
    return { ...row, minimumNetMarginPercent: Number(row.minimumNetMarginPercent), websiteGatewayFeePercent: Number(row.websiteGatewayFeePercent) };
  }

  async submitCommercialGuardrails(actor: AuthUser, input: { minimumNetMarginPercent: number; websiteGatewayFeePercent: number; expectedVersion: number }) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CommercialGuardrailConfiguration" WHERE "id" = 'default' FOR UPDATE`;
      const current = await tx.commercialGuardrailConfiguration.findUniqueOrThrow({ where: { id: 'default' } });
      if (current.version !== input.expectedVersion) throw new ConflictException('COMMERCIAL_GUARDRAIL_VERSION_MISMATCH');
      if (current.pendingConfiguration) throw new ConflictException('COMMERCIAL_GUARDRAIL_CHANGE_PENDING');
      const configuration = { minimumNetMarginPercent: Number(input.minimumNetMarginPercent), websiteGatewayFeePercent: Number(input.websiteGatewayFeePercent) };
      const pending = await tx.commercialGuardrailConfiguration.update({
        where: { id: 'default' },
        data: { pendingConfiguration: configuration, pendingUpdatedById: actor.sub, pendingUpdatedAt: new Date() },
      });
      await this.audit.write(tx, { actor, action: 'COMMERCIAL_GUARDRAILS_SUBMITTED', entityType: 'CommercialGuardrailConfiguration', entityId: 'default', beforeState: { minimumNetMarginPercent: Number(current.minimumNetMarginPercent), websiteGatewayFeePercent: Number(current.websiteGatewayFeePercent), version: current.version }, afterState: { pendingConfiguration: configuration, submittedById: actor.sub } });
      return { ...pending, minimumNetMarginPercent: Number(pending.minimumNetMarginPercent), websiteGatewayFeePercent: Number(pending.websiteGatewayFeePercent) };
    });
  }

  async approveCommercialGuardrails(actor: AuthUser) {
    if (actor.role !== UserRole.SUPER_ADMIN) throw new ForbiddenException('Only a Super Admin can approve commercial guardrails');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CommercialGuardrailConfiguration" WHERE "id" = 'default' FOR UPDATE`;
      const current = await tx.commercialGuardrailConfiguration.findUniqueOrThrow({ where: { id: 'default' } });
      if (!current.pendingConfiguration) throw new ConflictException('No commercial-guardrail proposal is awaiting approval');
      if (current.pendingUpdatedById === actor.sub) throw new ConflictException('A different Super Admin must approve this commercial-guardrail change');
      const configuration = current.pendingConfiguration as { minimumNetMarginPercent: number; websiteGatewayFeePercent: number };
      const updated = await tx.commercialGuardrailConfiguration.update({
        where: { id: 'default' },
        data: { ...configuration, version: { increment: 1 }, updatedById: actor.sub, pendingConfiguration: Prisma.DbNull, pendingUpdatedById: null, pendingUpdatedAt: null },
      });
      await this.audit.write(tx, { actor, action: 'COMMERCIAL_GUARDRAILS_APPROVED', entityType: 'CommercialGuardrailConfiguration', entityId: 'default', beforeState: { minimumNetMarginPercent: Number(current.minimumNetMarginPercent), websiteGatewayFeePercent: Number(current.websiteGatewayFeePercent), pendingConfiguration: configuration, version: current.version }, afterState: { minimumNetMarginPercent: Number(updated.minimumNetMarginPercent), websiteGatewayFeePercent: Number(updated.websiteGatewayFeePercent), version: updated.version } });
      return { ...updated, minimumNetMarginPercent: Number(updated.minimumNetMarginPercent), websiteGatewayFeePercent: Number(updated.websiteGatewayFeePercent) };
    });
  }

  async visitorPricingSettings() {
    const setting = await this.prisma.globalSetting.findFirst({ where: { tenantId: null, key: VISITOR_PRICING_SETTINGS_KEY }, select: { value: true, updatedAt: true, adminId: true } });
    return { ...normalizeVisitorPricingSettings(setting?.value || defaultVisitorPricingSettings), updatedAt: setting?.updatedAt || null, updatedById: setting?.adminId || null };
  }

  async registrationOfferTypes(db: Pick<Prisma.TransactionClient, 'globalSetting' | 'activityCategory'> = this.prisma) {
    const setting = await db.globalSetting.findFirst({ where: { tenantId: null, key: REGISTRATION_OFFER_TYPES_SETTING_KEY }, select: { value: true, updatedAt: true } });
    const options = await catalogueRegistrationOptions(db, setting?.value);
    return { items: options.filter(item => item.active), updatedAt: setting?.updatedAt || null };
  }

  updateRegistrationOfferType(actor: AuthUser, id: string, input: { label?: string; status?: boolean; sortOrder?: number }) {
    return this.prisma.$transaction(async (tx) => {
      await lockActivityTaxonomy(tx, true);
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(1836020834, 1)::text`;
      const currentSetting = await tx.globalSetting.findFirst({ where: { tenantId: null, key: REGISTRATION_OFFER_TYPES_SETTING_KEY }, select: { id: true, value: true } });
      const before = await catalogueRegistrationOptions(tx, currentSetting?.value);
      const category = before.find(item => item.id === id && item.active);
      if (!category) throw new NotFoundException('An active Catalogue category is required.');
      if (input.label !== undefined && input.label.trim() !== category.label) throw new BadRequestException('The category name comes from the product catalogue.');
      const updated = { ...category, status: input.status ?? category.status, sortOrder: input.sortOrder ?? category.sortOrder };
      const after = before.map(item => item.id === id ? updated : item)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));
      const catalogueIds = new Set(before.map(item => item.id));
      const dormant = normalizeRegistrationOfferTypes(currentSetting?.value).filter(item => !catalogueIds.has(item.id));
      const stored = [...after.map(({ active, ...item }) => item), ...dormant] as Prisma.InputJsonValue;
      const saved = currentSetting
        ? await tx.globalSetting.update({ where: { id: currentSetting.id }, data: { value: stored, adminId: actor.sub }, select: { id: true, updatedAt: true } })
        : await tx.globalSetting.create({ data: { tenantId: null, adminId: actor.sub, key: REGISTRATION_OFFER_TYPES_SETTING_KEY, value: stored }, select: { id: true, updatedAt: true } });
      await this.audit.write(tx, { actor, action: 'REGISTRATION_OFFER_TYPE_UPDATED', entityType: 'GlobalSetting', entityId: saved.id, beforeState: before, afterState: after });
      return { items: after.filter(item => item.active), updatedAt: saved.updatedAt };
    });
  }

  async updateVisitorPricingSettings(actor: AuthUser, input: Partial<VisitorPricingSettings>) {
    const before = await this.prisma.globalSetting.findFirst({ where: { tenantId: null, key: VISITOR_PRICING_SETTINGS_KEY }, select: { id: true, value: true } });
    const next = normalizeVisitorPricingSettings({ ...normalizeVisitorPricingSettings(before?.value), ...input });
    const setting = await this.prisma.$transaction(async (tx) => {
      const saved = before
        ? await tx.globalSetting.update({ where: { id: before.id }, data: { value: next, adminId: actor.sub }, select: { value: true, updatedAt: true, adminId: true } })
        : await tx.globalSetting.create({ data: { tenantId: null, adminId: actor.sub, key: VISITOR_PRICING_SETTINGS_KEY, value: next }, select: { value: true, updatedAt: true, adminId: true } });
      await this.audit.write(tx, { actor, action: 'VISITOR_PRICING_SETTINGS_UPDATED', entityType: 'GlobalSetting', entityId: before?.id || VISITOR_PRICING_SETTINGS_KEY, beforeState: normalizeVisitorPricingSettings(before?.value), afterState: next });
      return saved;
    });
    return { ...normalizeVisitorPricingSettings(setting.value), updatedAt: setting.updatedAt, updatedById: setting.adminId };
  }

  async vendorVerificationSettings() {
    const setting = await this.prisma.globalSetting.findFirst({ where: { tenantId: null, key: VENDOR_VERIFICATION_SETTINGS_KEY }, select: { value: true, updatedAt: true, adminId: true } });
    return { ...normalizeVendorVerificationSettings(setting?.value || defaultVendorVerificationSettings), updatedAt: setting?.updatedAt || null, updatedById: setting?.adminId || null };
  }

  async updateVendorVerificationSettings(actor: AuthUser, input: Partial<VendorVerificationSettings>) {
    const before = await this.prisma.globalSetting.findFirst({ where: { tenantId: null, key: VENDOR_VERIFICATION_SETTINGS_KEY }, select: { id: true, value: true } });
    const next = normalizeVendorVerificationSettings({ ...normalizeVendorVerificationSettings(before?.value), ...input });
    const setting = await this.prisma.$transaction(async (tx) => {
      const saved = before
        ? await tx.globalSetting.update({ where: { id: before.id }, data: { value: next, adminId: actor.sub }, select: { value: true, updatedAt: true, adminId: true } })
        : await tx.globalSetting.create({ data: { tenantId: null, adminId: actor.sub, key: VENDOR_VERIFICATION_SETTINGS_KEY, value: next }, select: { value: true, updatedAt: true, adminId: true } });
      await this.audit.write(tx, { actor, action: 'VENDOR_VERIFICATION_SETTINGS_UPDATED', entityType: 'GlobalSetting', entityId: before?.id || VENDOR_VERIFICATION_SETTINGS_KEY, beforeState: normalizeVendorVerificationSettings(before?.value), afterState: next });
      return saved;
    });
    return { ...normalizeVendorVerificationSettings(setting.value), updatedAt: setting.updatedAt, updatedById: setting.adminId };
  }

  async activityContentSettings() {
    const setting = await this.prisma.globalSetting.findFirst({ where: { tenantId: null, key: ACTIVITY_CONTENT_SETTINGS_KEY }, select: { value: true, updatedAt: true, adminId: true } });
    return { ...normalizeActivityContentSettings(setting?.value || defaultActivityContentSettings), updatedAt: setting?.updatedAt || null, updatedById: setting?.adminId || null };
  }

  async configurationOverview() {
    const [categories, subcategories, products, variants, cancellationRules, taxRules, channels, scheduleExceptions, content] = await Promise.all([
      this.prisma.activityCategory.count({ where: { active: true } }),
      this.prisma.activitySubcategory.count({ where: { active: true } }),
      this.prisma.productRevision.findMany({ select: { cityName: true } }),
      this.prisma.productVariant.findMany({ select: { pointsOfInterest: true } }),
      this.prisma.cancellationRule.count(),
      this.prisma.commercialRule.count({ where: { kind: 'TAX' as any, archivedAt: null } }),
      this.prisma.distributionChannel.count({ where: { active: true } }),
      this.prisma.scheduleException.count(),
      this.activityContentSettings(),
    ]);
    const cities = new Set(products.map((row) => row.cityName).filter(Boolean)).size;
    const pois = new Set(variants.flatMap((row) => row.pointsOfInterest || []).filter(Boolean)).size;
    return [
      { key: 'categories', title: 'Categories & tags', detail: `${categories} categories · ${subcategories} active subcategories`, route: '/admin/catalogue' },
      { key: 'cities', title: 'Cities & POIs', detail: `${cities} cities · ${pois} linked points of interest`, route: '/admin/locations' },
      { key: 'cancellation', title: 'Cancellation rules', detail: `${cancellationRules} persisted cancellation rules`, route: null },
      { key: 'rejection', title: 'Rejection reasons', detail: 'Recorded through approval and audit decisions', route: '/admin/approvals' },
      { key: 'documents', title: 'Document rules', detail: 'Vendor KYC and licence requirements are managed in onboarding', route: '/admin/vendors' },
      { key: 'agents', title: 'Agent tiers', detail: 'Tier thresholds, commission and credit defaults', route: '/admin/agents' },
      { key: 'tax', title: 'Tax settings', detail: `${taxRules} active tax pricing rules`, route: '/admin/commercial' },
      { key: 'gateway', title: 'Payment gateway', detail: 'Collection mode and base currency', route: '/admin/settlements' },
      { key: 'notifications', title: 'Notification templates', detail: 'Edit and preview operational email templates', route: '/admin/settings#notification-templates' },
      { key: 'api', title: 'API partners', detail: `${channels} active distribution channels`, route: '/admin/distribution' },
      { key: 'content', title: 'Content guidelines', detail: `${content.terms.length} default terms · ${content.howToRedeem.length} redemption instructions`, route: '/admin/settings#activity-content' },
      { key: 'blackouts', title: 'Holidays & blackouts', detail: `${scheduleExceptions} persisted schedule exceptions`, route: '/admin/products' },
    ];
  }

  async updateActivityContentSettings(actor: AuthUser, input: Partial<ActivityContentSettings>) {
    const before = await this.prisma.globalSetting.findFirst({ where: { tenantId: null, key: ACTIVITY_CONTENT_SETTINGS_KEY }, select: { id: true, value: true } });
    const current = normalizeActivityContentSettings(before?.value || defaultActivityContentSettings);
    const next = normalizeActivityContentSettings({ ...current, ...input });
    const setting = await this.prisma.$transaction(async (tx) => {
      const saved = before
        ? await tx.globalSetting.update({ where: { id: before.id }, data: { value: next, adminId: actor.sub }, select: { value: true, updatedAt: true, adminId: true } })
        : await tx.globalSetting.create({ data: { tenantId: null, adminId: actor.sub, key: ACTIVITY_CONTENT_SETTINGS_KEY, value: next }, select: { value: true, updatedAt: true, adminId: true } });
      await this.audit.write(tx, { actor, action: 'ACTIVITY_CONTENT_SETTINGS_UPDATED', entityType: 'GlobalSetting', entityId: before?.id || ACTIVITY_CONTENT_SETTINGS_KEY, beforeState: current, afterState: next });
      return saved;
    });
    return { ...normalizeActivityContentSettings(setting.value), updatedAt: setting.updatedAt, updatedById: setting.adminId };
  }

  async platformAdmins() {
    const rows = await this.prisma.user.findMany({ where: { role: UserRole.ADMIN }, select: { id: true, email: true, fullName: true, role: true, active: true, createdAt: true, updatedAt: true }, orderBy: { createdAt: 'asc' } });
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.USER, rows.map((row) => row.id));
    return rows.map((row) => ({ ...row, publicCode: codes.get(row.id) || null }));
  }

  async staffDirectory(actor: AuthUser) {
    this.assertSuperAdmin(actor);
    const rows = await this.prisma.user.findMany({
      where: { role: { in: [UserRole.SUPER_ADMIN, UserRole.ADMIN] }, tenantId: null },
      select: staffDirectorySelect,
      orderBy: [{ role: 'asc' }, { fullName: 'asc' }, { id: 'asc' }],
    });
    return rows.map(staffDirectoryEntry);
  }

  auditLog(input: AuditFilters) {
    return listAdminAudit(this.prisma, input);
  }

  async promotions() {
    const rows = await this.prisma.promotion.findMany({ include: { product: { include: { currentRevision: { select: { productName: true } }, tenant: { select: { id: true, name: true, vendorProfile: { select: { legalBusinessName: true } } } } } } }, orderBy: [{ active: 'desc' }, { startsAt: 'desc' }] });
    const ids = rows.map(row => row.id);
    const paused = rows.filter(row => !row.active && row.adminPauseReason).map(row => row.id);
    const [codes, impact, pauseEmails] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.PROMOTION, ids),
      vendorPromotionImpact(this.prisma, ids),
      paused.length ? this.prisma.$queryRaw<Array<{ promotionId: string; status: OutboxStatus; accepted: boolean }>>`
        SELECT DISTINCT ON (event."aggregateId") event."aggregateId" AS "promotionId", event.status::text,
          CASE WHEN jsonb_typeof(event.payload->'reviewEmailReceipts') = 'array'
            THEN jsonb_array_length(event.payload->'reviewEmailReceipts') > 0 ELSE FALSE END AS accepted
        FROM "OutboxEvent" event
        JOIN "Promotion" promotion ON promotion.id = event."aggregateId"
        JOIN "Product" product ON product.id = promotion."productId" AND product."tenantId" = event."tenantId"
        WHERE event."aggregateType" = 'Promotion' AND event."eventType" = ${promotionModerationEvent}
          AND event."aggregateId" IN (${Prisma.join(paused)}) AND NOT promotion.active
          AND event.payload->'active' = 'false'::jsonb AND event.payload->>'reason' = promotion."adminPauseReason"
        ORDER BY event."aggregateId", event."createdAt" DESC, event.id DESC
      ` : Promise.resolve([]),
    ]);
    const pauseEmailByPromotion = new Map(pauseEmails.map(({ promotionId, status, accepted }) => [promotionId, { status, accepted }]));
    return rows.map(row => ({
      id: row.id, publicCode: codes.get(row.id) ?? null, name: row.name, productId: row.productId,
      productName: row.product.currentRevision?.productName || row.product.productCode, productCode: row.product.productCode,
      vendorTenantId: row.product.tenant.id, vendorName: row.product.tenant.vendorProfile?.legalBusinessName || row.product.tenant.name,
      promotionType: row.promotionType, discountPercent: Number(row.discountPercent),
      discountAmount: row.discountAmount == null ? null : Number(row.discountAmount), conditionValue: row.conditionValue,
      startsAt: row.startsAt, endsAt: row.endsAt, bookingStartsAt: row.bookingStartsAt, bookingEndsAt: row.bookingEndsAt,
      validWeekdays: row.validWeekdays, stackWithPlatform: row.stackWithPlatform, fundingOwner: row.fundingOwner,
      maxDiscountedBookings: row.maxDiscountedBookings, bookings: impact.get(row.id)?.bookings ?? 0,
      bookingLimitReached: row.maxDiscountedBookings != null && (impact.get(row.id)?.limitUses ?? 0) >= row.maxDiscountedBookings,
      active: row.active, draft: row.draft, adminPauseReason: row.adminPauseReason,
      pauseEmail: row.adminPauseReason ? pauseEmailByPromotion.get(row.id) ?? null : null,
    }));
  }

  async createPromotion(actor: AuthUser, input: Record<string, unknown>) {
    const productId = String(input.productId || '');
    const name = String(input.name || '').trim();
    const promotionType = String(input.promotionType || 'PERCENTAGE_OFF').toUpperCase();
    const conditional = ['EARLY_BIRD', 'LAST_MINUTE', 'GROUP_DISCOUNT'].includes(promotionType);
    const conditionValue = conditional ? Number(input.conditionValue) : null;
    const discountPercent = Number(input.discountPercent || 0);
    const discountAmount = input.discountAmount == null || input.discountAmount === '' ? null : Number(input.discountAmount);
    const fixed = promotionType === 'FLAT_OFF' || (conditional && discountAmount != null && discountPercent === 0);
    const discountValue = fixed ? discountAmount : discountPercent;
    const startsAt = new Date(String(input.startsAt || ''));
    const endsAtInput = String(input.endsAt || '');
    const endsAt = new Date(endsAtInput);
    if (/^\d{4}-\d{2}-\d{2}$/.test(endsAtInput)) endsAt.setUTCHours(23, 59, 59, 999);
    const validWeekdays = Array.isArray(input.validWeekdays) ? [...new Set(input.validWeekdays.map(String))] : [];
    const maxDiscountedBookings = input.maxDiscountedBookings == null || input.maxDiscountedBookings === ''
      ? null : Number(input.maxDiscountedBookings);
    if (!productId || !name || (!conditional && !['PERCENTAGE_OFF', 'FLAT_OFF'].includes(promotionType)) ||
        discountValue == null || !Number.isFinite(discountValue) || discountValue <= 0 || (!fixed && discountValue > 100) ||
        !(endsAt > startsAt) || validWeekdays.some(day => !['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'].includes(day))) {
      throw new ConflictException('Provide a valid promotion type, discount, activity dates and weekdays.');
    }
    if (conditional && (conditionValue == null || !Number.isInteger(conditionValue) || conditionValue < 1 || conditionValue > 2_147_483_647)) {
      throw new BadRequestException('Enter a positive whole number for the booking condition.');
    }
    if (maxDiscountedBookings != null && (!Number.isInteger(maxDiscountedBookings) || maxDiscountedBookings < 1 || maxDiscountedBookings > 2_147_483_647)) {
      throw new BadRequestException('Enter a positive whole number for the discounted booking limit.');
    }
    const terms = { productId, name, promotionType, discountPercent: fixed ? 0 : discountPercent,
      discountAmount: fixed ? discountAmount : null, conditionValue, startsAt, endsAt, validWeekdays,
      stackWithPlatform: Boolean(input.stackWithPlatform), fundingOwner: String(input.fundingOwner || 'SUPPLIER'), maxDiscountedBookings };
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${productId} FOR UPDATE`;
      const product = await tx.product.findFirst({ where: { id: productId, deletedAt: null }, select: { tenantId: true } });
      if (!product) throw new NotFoundException('Product not found.');
      const overlap = await tx.promotion.findFirst({ where: { productId, active: true, draft: false,
        startsAt: { lte: endsAt }, endsAt: { gte: startsAt } }, select: { id: true } });
      if (overlap) throw new ConflictException('An active promotion already overlaps this product and activity dates.');
      const row = await tx.promotion.create({ data: terms });
      const publicCode = await allocatePublicCode(tx, PublicEntity.PROMOTION, 'PRM-', 4);
      await ensurePublicIdentifier(tx, PublicEntity.PROMOTION, row.id, publicCode);
      await this.audit.write(tx, { actor, tenantId: product.tenantId, action: 'ADMIN_PROMOTION_CREATED',
        entityType: 'Promotion', entityId: row.id, afterState: { publicCode, ...terms } });
      return { ...row, publicCode };
    });
  }

  async updatePromotion(actor: AuthUser, id: string, input: Record<string, unknown>) {
    const { active } = input;
    if (typeof active !== 'boolean') throw new BadRequestException('Choose whether to pause or resume the promotion.');
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (!active && (!reason || reason.length > 500)) {
      throw new BadRequestException('Enter a reason for the vendor in up to 500 characters.');
    }
    return this.prisma.$transaction(async tx => {
      const existing = await tx.promotion.findUnique({
        where: { id }, include: { product: { select: { tenantId: true, deletedAt: true, isTestData: true } } },
      });
      if (!existing || existing.product.deletedAt) throw new NotFoundException('Promotion not found.');
      const publicCode = await publicIdentifier(tx, PublicEntity.PROMOTION, id);
      if (existing.active === active && (active || existing.adminPauseReason)) return { id, publicCode, active };

      const now = new Date();
      if (existing.draft || (existing.endsAt && existing.endsAt < now) || (existing.bookingEndsAt && existing.bookingEndsAt < now)) {
        throw new ConflictException('Only current or scheduled promotions can be paused or resumed.');
      }
      if (active && existing.startsAt && existing.endsAt) {
        await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${existing.productId} FOR UPDATE`;
        const overlaps = await tx.promotion.findFirst({
          where: { id: { not: id }, productId: existing.productId, active: true, draft: false,
            startsAt: { lte: existing.endsAt }, endsAt: { gte: existing.startsAt } },
          select: { id: true },
        });
        if (overlaps) throw new ConflictException('An active promotion already overlaps this product and activity window.');
      }
      const adminPauseReason = active ? null : reason;
      const changed = await tx.promotion.updateMany({
        where: { id, active: existing.active, updatedAt: existing.updatedAt }, data: { active, adminPauseReason },
      });
      if (!changed.count) {
        const current = await tx.promotion.findUniqueOrThrow({ where: { id }, select: { active: true, adminPauseReason: true } });
        if (current.active === active && (active || current.adminPauseReason)) return { id, publicCode, active };
        throw new ConflictException('The promotion changed. Reload and try again.');
      }
      const tenantId = existing.product.tenantId;
      await this.audit.write(tx, {
        actor, tenantId, action: active ? 'ADMIN_PROMOTION_ACTIVATED' : 'ADMIN_PROMOTION_PAUSED',
        entityType: 'Promotion', entityId: id, reason: adminPauseReason ?? undefined,
        beforeState: { active: existing.active, adminPauseReason: existing.adminPauseReason },
        afterState: { publicCode, active, adminPauseReason },
      });
      if (!active || existing.adminPauseReason) {
        await this.outbox.enqueue(tx, {
          tenantId, eventType: promotionModerationEvent, aggregateType: 'Promotion', aggregateId: id,
          payload: { publicCode, active, reason: adminPauseReason, qaOnlyTestFixture: existing.product.isTestData },
        });
      }
      return { id, publicCode, active };
    });
  }

  async platformCoupons() {
    const rows = await this.prisma.platformCoupon.findMany({ orderBy: [{ status: 'asc' }, { startsAt: 'desc' }, { createdAt: 'desc' }] });
    if (!rows.length) return [];
    const [codes, usage] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.PLATFORM_COUPON, rows.map(row => row.id)),
      readPlatformCouponUsage(this.prisma, rows),
    ]);
    return rows.map((row, index) => ({ ...row, publicCode: codes.get(row.id) ?? null, ...usage[index] }));
  }

  private async requireCouponCapacity(tx: Prisma.TransactionClient, coupon: PlatformCoupon) {
    const [usage] = await readPlatformCouponUsage(tx, [coupon]);
    const blocker = platformCouponActivationBlocker(coupon, usage);
    if (blocker) throw new ConflictException(blocker);
  }

  async createPlatformCoupon(actor: AuthUser, input: CreatePlatformCouponDto) {
    if (!canProposePlatformCoupon(actor))
      throw new ForbiddenException('Only Revenue or Agent Management can propose a platform coupon.');
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    const discountType = input.discountType.trim().toUpperCase();
    const discountValue = couponAmount(input.discountValue, 'Discount');
    if (!/^[A-Z0-9_-]{3,40}$/.test(code) || !name || !['PERCENT', 'FIXED'].includes(discountType)
      || (discountType === 'PERCENT' && discountValue.gt(100))) {
      throw new BadRequestException('Provide a valid coupon code, name and discount.');
    }
    const discountCap = input.discountCap == null ? null : couponAmount(input.discountCap, 'Maximum discount');
    const minimumOrder = input.minimumOrder == null ? null : couponAmount(input.minimumOrder, 'Minimum order');
    const budgetAmount = input.budgetAmount == null ? null : couponAmount(input.budgetAmount, 'Budget');
    if (discountType === 'FIXED' && discountCap) throw new BadRequestException('Only a percentage discount can have a maximum discount.');
    const startsAt = input.startsAt ? new Date(input.startsAt) : null;
    const endsAt = input.endsAt ? new Date(input.endsAt) : null;
    if (Boolean(startsAt) !== Boolean(endsAt) ||
      (startsAt && endsAt && !(startsAt.getTime() < endsAt.getTime()))) {
      throw new BadRequestException('Provide a valid coupon date window or leave both dates open.');
    }
    const terms = { code, name, discountType, discountValue, discountCap, minimumOrder, budgetAmount, startsAt, endsAt,
      firstBookingOnly: input.firstBookingOnly ?? false, maxRedemptions: input.maxRedemptions ?? null };
    try {
      return await this.prisma.$transaction(async tx => {
        const row = await tx.platformCoupon.create({ data: { ...terms, createdById: actor.sub } });
        const publicCode = await allocatePublicCode(tx, PublicEntity.PLATFORM_COUPON, 'CPN-', 4);
        await ensurePublicIdentifier(tx, PublicEntity.PLATFORM_COUPON, row.id, publicCode);
        await this.audit.write(tx, { actor, action: 'PLATFORM_COUPON_CREATED', entityType: 'PlatformCoupon', entityId: row.id,
          afterState: { publicCode, ...terms, status: row.status } });
        return { ...row, publicCode };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
        && Array.isArray(error.meta?.target) && error.meta.target.includes('code')) {
        throw new ConflictException('This coupon code is already in use.');
      }
      throw error;
    }
  }

  async decidePlatformCoupon(actor: AuthUser, id: string, decision: 'APPROVE' | 'REJECT', reason?: string) {
    requireApprovalReviewer(actor, 'PLATFORM_COUPON');
    if (decision === 'REJECT' && !reason?.trim()) throw new ConflictException('A rejection reason is required.');
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "PlatformCoupon" WHERE id = ${id} FOR UPDATE`;
      const existing = await tx.platformCoupon.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Platform coupon not found.');
      if (existing.status !== PlatformCouponStatus.PENDING_APPROVAL) throw new ConflictException('This coupon is no longer awaiting approval.');
      const demoSelfApproval = decision === 'APPROVE' && canSelfApproveDemoCoupon(actor, existing);
      if (existing.createdById === actor.sub && !demoSelfApproval) throw new ConflictException('A different Super Admin must review this coupon.');
      if (decision === 'APPROVE') await this.requireCouponCapacity(tx, existing);
      const status = decision === 'APPROVE' ? PlatformCouponStatus.ACTIVE : PlatformCouponStatus.REJECTED;
      const update = await tx.platformCoupon.updateMany({ where: { id, status: PlatformCouponStatus.PENDING_APPROVAL },
        data: { status, approvedById: decision === 'APPROVE' ? actor.sub : null, decisionReason: reason?.trim() || null } });
      if (!update.count) throw new ConflictException('This coupon has already been reviewed.');
      const row = await tx.platformCoupon.findUniqueOrThrow({ where: { id } });
      const publicCode = await publicIdentifier(tx, PublicEntity.PLATFORM_COUPON, id);
      await this.audit.write(tx, { actor, action: decision === 'APPROVE' ? 'PLATFORM_COUPON_APPROVED' : 'PLATFORM_COUPON_REJECTED',
        entityType: 'PlatformCoupon', entityId: id, reason, beforeState: { status: existing.status }, afterState: { publicCode, status },
        ...(demoSelfApproval ? { metadata: { demoSelfApproval: true } } : {}) });
      return { ...row, publicCode };
    });
  }

  async setPlatformCouponStatus(actor: AuthUser, id: string, status: 'ACTIVE' | 'PAUSED') {
    requireApprovalReviewer(actor, 'PLATFORM_COUPON');
    return this.prisma.$transaction(async tx => {
      const before = status === 'PAUSED' ? PlatformCouponStatus.ACTIVE : PlatformCouponStatus.PAUSED;
      if (status === 'ACTIVE') {
        await tx.$queryRaw`SELECT id FROM "PlatformCoupon" WHERE id = ${id} FOR UPDATE`;
        const coupon = await tx.platformCoupon.findFirst({ where: { id, status: before, approvedById: { not: null } } });
        if (!coupon) throw new ConflictException('Only an approved coupon can be paused or resumed.');
        await this.requireCouponCapacity(tx, coupon);
      }
      const update = await tx.platformCoupon.updateMany({ where: { id, status: before, approvedById: { not: null } }, data: { status } });
      if (!update.count) throw new ConflictException('Only an approved coupon can be paused or resumed.');
      const row = await tx.platformCoupon.findUniqueOrThrow({ where: { id } });
      const publicCode = await publicIdentifier(tx, PublicEntity.PLATFORM_COUPON, id);
      await this.audit.write(tx, { actor, action: status === 'ACTIVE' ? 'PLATFORM_COUPON_ACTIVATED' : 'PLATFORM_COUPON_PAUSED',
        entityType: 'PlatformCoupon', entityId: id, beforeState: { status: before }, afterState: { ...row, publicCode } });
      return { ...row, publicCode };
    });
  }

  async impersonationTargets() {
    const rows = await this.prisma.user.findMany({
      where: { active: true, role: { in: [UserRole.ADMIN, UserRole.VENDOR, UserRole.TRAVEL_AGENT] } },
      select: { id: true, email: true, fullName: true, role: true, tenantId: true, organizationRole: true, active: true, createdAt: true },
      orderBy: [{ role: 'asc' }, { fullName: 'asc' }],
    });
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.USER, rows.map((row) => row.id));
    return rows.map((row) => ({ ...row, publicCode: codes.get(row.id) || null }));
  }

  async createAdmin(actor: AuthUser, input: CreateAdminDto) {
    this.assertSuperAdmin(actor);
    return this.createAdminAccount(actor, input);
  }

  async inviteStaff(actor: AuthUser, input: InviteStaffDto) {
    this.assertSuperAdmin(actor);
    if (!STAFF_ROLES.includes(input.staffRole)) throw new BadRequestException('Choose a staff role');
    if (Buffer.byteLength(input.password, 'utf8') > 72) throw new BadRequestException('Use a shorter temporary password');
    return this.createAdminAccount(actor, input, input.staffRole);
  }

  private async createAdminAccount(actor: AuthUser, input: CreateAdminDto, staffRole?: StaffRole) {
    const fullName = input.fullName.trim();
    if (fullName.length < 2) throw new BadRequestException('Enter the staff member’s full name');
    const email = input.email.trim().toLowerCase();
    if (email === actor.email.toLowerCase()) throw new ConflictException('This account is already the signed-in Super Admin');
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) throw new ConflictException('An account with this email already exists');
    const passwordHash = await hash(input.password, 10);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { email, passwordHash, fullName, role: UserRole.ADMIN, staffRole, tenantId: null, organizationRole: null, active: true, mustChangePassword: true }, select: { id: true, email: true, fullName: true, role: true, active: true, createdAt: true, updatedAt: true } });
        const publicCode = await allocatePublicCode(tx, PublicEntity.USER, 'STF-', 4);
        await ensurePublicIdentifier(tx, PublicEntity.USER, user.id, publicCode);
        const setup = staffRole ? await issueStaffSetup(tx, user.id) : undefined;
        await this.audit.write(tx, { actor, action: staffRole ? 'STAFF_INVITED' : 'ADMIN_CREATED', entityType: 'User', entityId: user.id,
          afterState: { email, fullName, role: user.role, active: user.active, ...(setup && { staffRole, setupExpiresAt: setup.expiresAt.toISOString() }) } });
        await this.outbox.enqueue(tx, { eventType: 'ADMIN_CREATED', aggregateType: 'User', aggregateId: user.id, payload: { email, role: user.role } });
        return { ...user, publicCode, ...(setup && { staffRole, ...setup }) };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' &&
          Array.isArray(error.meta?.target) && error.meta.target.includes('email')) {
        throw new ConflictException('An account with this email already exists');
      }
      throw error;
    }
  }

  async assignStaffRole(actor: AuthUser, id: string, staffRole: StaffRole, expectedStaffRole: string | null) {
    this.assertSuperAdmin(actor);
    if (!STAFF_ROLES.includes(staffRole)) throw new BadRequestException('Choose a staff role');
    return this.prisma.$transaction(async tx => {
      const account = await tx.user.findFirst({ where: { id, role: UserRole.ADMIN, tenantId: null }, select: staffDirectorySelect });
      if (!account) throw new NotFoundException('Staff account not found');
      if (account.staffRole !== expectedStaffRole) throw new ConflictException('The staff role changed. Refresh and try again.');
      if (account.staffRole === staffRole) return staffDirectoryEntry(account);
      const changed = await tx.user.updateMany({ where: { id, role: UserRole.ADMIN, tenantId: null, staffRole: expectedStaffRole }, data: { staffRole } });
      if (changed.count !== 1) throw new ConflictException('The staff role changed. Refresh and try again.');
      await this.audit.write(tx, { actor, action: 'STAFF_ROLE_CHANGED', entityType: 'User', entityId: id,
        beforeState: { staffRole: account.staffRole }, afterState: { staffRole } });
      return staffDirectoryEntry(await tx.user.findUniqueOrThrow({ where: { id }, select: staffDirectorySelect }));
    });
  }

  async reissueStaffSetup(actor: AuthUser, id: string) {
    this.assertSuperAdmin(actor);
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
      const account = await tx.user.findFirst({
        where: { id, role: UserRole.ADMIN, tenantId: null, active: true }, select: staffDirectorySelect,
      });
      if (!account) throw new NotFoundException('Active staff account not found');
      if (account.authenticator) throw new ConflictException('This staff account already has an authenticator');
      const setup = await issueStaffSetup(tx, id);
      await this.audit.write(tx, { actor, action: 'STAFF_SETUP_CODE_ISSUED', entityType: 'User', entityId: id,
        afterState: { setupExpiresAt: setup.expiresAt.toISOString() } });
      return setup;
    });
  }

  private assertVendorInvitationAccess(actor: AuthUser) {
    if (!canAssignSupplyManager(actor)) {
      throw new ForbiddenException('Only Supply and authorized admins can invite vendors.');
    }
  }

  async vendorInvitationOptions(actor: AuthUser) {
    this.assertVendorInvitationAccess(actor);
    const [managers, { items }] = await Promise.all([supplyManagerChoices(this.prisma), this.registrationOfferTypes()]);
    return { managers, categories: items.filter(item => item.status).map(({ id, label }) => ({ id, label })) };
  }

  async createVendor(actor: AuthUser, input: { vendorName: string; ownerName?: string; cityName?: string; mobile?: string; supplierType?: string; email: string; commercialModel?: string; commissionPercent?: number; accountManagerName?: string; accountManagerId?: string; offerTypeId?: string }) {
    this.assertVendorInvitationAccess(actor);
    const vendorName = input.vendorName.trim();
    const ownerName = input.ownerName?.trim() || vendorName;
    const cityName = input.cityName?.trim() || 'Not set';
    const email = input.email.trim().toLowerCase();
    const invitation = Boolean(input.accountManagerId || input.offerTypeId);
    const mobile = invitation ? vendorInvitationPhone(input.mobile) : input.mobile?.trim() || null;
    if (!vendorName) throw new BadRequestException('Enter the vendor name.');
    if (invitation && (!input.accountManagerId || !input.offerTypeId || !mobile)) {
      throw new BadRequestException('Choose a Supply manager, a main category and a valid owner mobile number.');
    }
    const setupUrl = invitation ? vendorSetupUrl() : undefined;
    const commissionPercent = input.commissionPercent == null ? null : Number(input.commissionPercent);
    if (commissionPercent != null && (!Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 100)) throw new ConflictException('Commission must be between 0 and 100 percent');
    if (input.commercialModel === 'COMMISSIONABLE' && commissionPercent == null) throw new ConflictException('Commission percent is required for a commission model');
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) throw new ConflictException('An account with this email already exists');
    const passwordHash = await hash(randomBytes(32).toString('base64url'), 10);
    const slugBase = vendorName.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'vendor';
    const created = await this.prisma.$transaction(async (tx) => {
      if (invitation) await lockActivityTaxonomy(tx);
      const [manager, category] = invitation ? await Promise.all([
        tx.user.findFirst({ where: { id: input.accountManagerId, ...activeSupplyManager }, select: { id: true, fullName: true } }),
        this.registrationOfferTypes(tx).then(({ items }) => items.find(item => item.id === input.offerTypeId && item.status)),
      ]) : [null, null];
      if (invitation && (!manager || !category)) throw new ConflictException('The selected Supply manager or main category is unavailable. Refresh the choices and try again.');
      const tenant = await tx.tenant.create({ data: { name: vendorName, slug: `${slugBase}-${randomBytes(4).toString('hex')}`, kind: TenantKind.VENDOR } });
      await tx.vendorOutlet.create({ data: { tenantId: tenant.id, outletCode: 'MAIN', name: vendorName, isDefault: true } });
      await ensurePublicIdentifier(tx, PublicEntity.VENDOR, tenant.id, await allocatePublicCode(tx, PublicEntity.VENDOR, 'SUP-', 4));
      const user = await tx.user.create({ data: { tenantId: tenant.id, email, passwordHash, fullName: ownerName, role: UserRole.VENDOR, organizationRole: 'OWNER', active: true, mustChangePassword: true }, select: { id: true, email: true, fullName: true, role: true, tenantId: true, active: true } });
      await ensurePublicIdentifier(tx, PublicEntity.USER, user.id, await allocatePublicCode(tx, PublicEntity.USER, 'VU-', 5));
      const accountManagerName = manager?.fullName ?? (input.accountManagerName?.trim() || null);
      await tx.vendorProfile.create({ data: { tenantId: tenant.id, legalBusinessName: vendorName, operatingCity: cityName,
        operatingRegion: invitation ? 'Not set' : cityName, registrationMobile: mobile, supplierType: input.supplierType || null,
        accountManagerName, ...(manager ? { accountManagerId: manager.id } : {}), ...(category ? { category: category.label } : {}),
        defaultSupplierModel: input.commercialModel as SupplierCommercialModel | undefined, defaultSupplierCommissionPercent: commissionPercent,
        voucherShortCode: await allocateVendorVoucherShortCode(tx) } });
      if (invitation) {
        const [firstName, ...lastName] = ownerName.split(/\s+/);
        await tx.vendorOnboardingApplication.create({ data: { tenantId: tenant.id, legalBusinessName: vendorName, businessDisplayName: vendorName,
          city: cityName, firstName, lastName: lastName.join(' ') || null, contactNumber: mobile } });
      }
      await this.audit.write(tx, { actor, tenantId: tenant.id, action: 'VENDOR_CREATED', entityType: 'User', entityId: user.id,
        afterState: { email: user.email, fullName: user.fullName, role: user.role, tenantId: tenant.id, active: user.active,
          ...(manager && { accountManagerId: manager.id, accountManagerName }), ...(category && { category: category.label }) } });
      await this.outbox.enqueue(tx, { tenantId: tenant.id, eventType: 'VENDOR_CREATED', aggregateType: 'User', aggregateId: user.id, payload: { email: user.email, role: user.role } });
      return { ...user, vendorName };
    });
    return { ...created, inviteRequired: true, ...(invitation && { mobile, setupUrl }) };
  }

  async vendorInvitation(actor: AuthUser, tenantId: string) {
    this.assertVendorInvitationAccess(actor);
    const tenant = await this.prisma.tenant.findFirst({ where: { id: tenantId, kind: TenantKind.VENDOR },
      select: { name: true, vendorProfile: { select: { registrationMobile: true } }, users: {
        where: { role: UserRole.VENDOR, organizationRole: 'OWNER', active: true, mustChangePassword: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1, select: { id: true, fullName: true, email: true },
      } } });
    const owner = tenant?.users[0];
    if (!tenant || !owner) throw new NotFoundException('This vendor has no pending owner setup.');
    const email = await this.prisma.auditLog.findFirst({ where: { tenantId, action: 'VENDOR_INVITATION_EMAILED',
      entityType: 'User', entityId: owner.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    return { id: owner.id, tenantId, vendorName: tenant.name, fullName: owner.fullName, email: owner.email,
      mobile: vendorInvitationPhone(tenant.vendorProfile?.registrationMobile), setupUrl: vendorSetupUrl(),
      emailLastSentAt: email?.createdAt ?? null };
  }

  async sendVendorInvitation(actor: AuthUser, tenantId: string) {
    const invitation = await this.vendorInvitation(actor, tenantId);
    if (!this.onboardingEmail) throw new ServiceUnavailableException('Email delivery is not configured');
    await this.onboardingEmail.notifyInvitation(invitation.email, invitation.vendorName, invitation.setupUrl);
    await this.audit.write(this.prisma, { actor, tenantId, action: 'VENDOR_INVITATION_EMAILED', entityType: 'User', entityId: invitation.id });
    return { sent: true };
  }

  async setAdminStatus(actor: AuthUser, id: string, active: boolean) {
    this.assertSuperAdmin(actor);
    const before = await this.prisma.user.findFirst({ where: { id, role: UserRole.ADMIN }, select: { id: true, email: true, fullName: true, role: true, active: true } });
    if (!before) throw new NotFoundException('Admin account not found');
    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id }, data: { active }, select: { id: true, email: true, fullName: true, role: true, active: true, createdAt: true, updatedAt: true } });
      await this.audit.write(tx, { actor, action: active ? 'ADMIN_ACTIVATED' : 'ADMIN_DEACTIVATED', entityType: 'User', entityId: user.id, beforeState: before, afterState: { email: user.email, fullName: user.fullName, role: user.role, active: user.active } });
      await this.outbox.enqueue(tx, { eventType: active ? 'ADMIN_ACTIVATED' : 'ADMIN_DEACTIVATED', aggregateType: 'User', aggregateId: user.id, payload: { email: user.email, role: user.role, active } });
      return user;
    });
    return updated;
  }

  async resetAdminPassword(actor: AuthUser, id: string, password: string) {
    this.assertSuperAdmin(actor);
    const before = await this.prisma.user.findFirst({ where: { id, role: UserRole.ADMIN }, select: { id: true, email: true, fullName: true, role: true, active: true } });
    if (!before) throw new NotFoundException('Admin account not found');
    const passwordHash = await hash(password, 10);
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true }, select: { id: true, email: true, fullName: true, role: true, active: true, createdAt: true, updatedAt: true } });
      await this.audit.write(tx, { actor, action: 'ADMIN_PASSWORD_RESET', entityType: 'User', entityId: user.id, beforeState: { email: before.email, fullName: before.fullName, role: before.role, active: before.active }, afterState: { email: user.email, fullName: user.fullName, role: user.role, active: user.active } });
      await this.outbox.enqueue(tx, { eventType: 'ADMIN_PASSWORD_RESET', aggregateType: 'User', aggregateId: user.id, payload: { email: user.email, role: user.role } });
      return user;
    });
  }

  async resetManagedUserPassword(actor: AuthUser, id: string, password: string) {
    this.assertSuperAdmin(actor);
    const before = await this.prisma.user.findFirst({ where: { id, role: { in: [UserRole.VENDOR, UserRole.TRAVEL_AGENT] } }, select: { id: true, email: true, fullName: true, role: true, active: true, tenantId: true } });
    if (!before) throw new NotFoundException('Vendor or Travel Agent account not found');
    const passwordHash = await hash(password, 10);
    const action = before.role === UserRole.VENDOR ? 'VENDOR_PASSWORD_RESET' : 'TRAVEL_AGENT_PASSWORD_RESET';
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true }, select: { id: true, email: true, fullName: true, role: true, tenantId: true, active: true, createdAt: true, updatedAt: true } });
      await this.audit.write(tx, { actor, tenantId: user.tenantId || undefined, action, entityType: 'User', entityId: user.id, beforeState: before, afterState: { email: user.email, fullName: user.fullName, role: user.role, tenantId: user.tenantId, active: user.active, mustChangePassword: true } });
      await this.outbox.enqueue(tx, { tenantId: user.tenantId || undefined, eventType: action, aggregateType: 'User', aggregateId: user.id, payload: { email: user.email, role: user.role, tenantId: user.tenantId } });
      return user;
    });
  }

  async agentTiers(client = this.prisma as Prisma.TransactionClient) {
    const setting = await client.globalSetting.findFirst({
      where: { tenantId: null, key: AGENT_TIERS_SETTING_KEY }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { value: true, updatedAt: true, adminId: true },
    });
    return { tiers: readAgentTierDefaults(setting?.value), updatedAt: setting?.updatedAt || null, updatedById: setting?.adminId || null };
  }

  async updateAgentTiers(actor: AuthUser, tiers: unknown, reasonInput: string, baseUpdatedAt?: string | null) {
    if (!Array.isArray(tiers) || !tiers.length || tiers.some((tier) => !tier || typeof tier !== 'object' || !String((tier as any).name || '').trim() || !Number.isFinite(Number((tier as any).commissionPercent)) || Number((tier as any).commissionPercent) < 0 || Number((tier as any).commissionPercent) > 100 || !Number.isFinite(Number((tier as any).creditLimit)) || Number((tier as any).creditLimit) < 0 || !Number.isInteger(Number((tier as any).creditDays)) || Number((tier as any).creditDays) < 0)) throw new ConflictException('Provide valid agent tier commission, credit limit and credit days.');
    const reason = reasonInput?.trim();
    if (!reason || reason.length < 5 || reason.length > 500) throw new ConflictException('Provide a reason between 5 and 500 characters.');
    const next = { tiers: tiers.map((tier: any) => ({ name: String(tier.name).trim(), threshold: String(tier.threshold || '').trim(), commissionPercent: Number(tier.commissionPercent), creditLimit: Number(tier.creditLimit), creditDays: Number(tier.creditDays) })) };
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('agent-tier-defaults'))::text AS locked`;
      const pending = await tx.globalSetting.findFirst({ where: { tenantId: null, key: AGENT_TIERS_PENDING_SETTING_KEY }, select: { id: true } });
      if (pending) throw new ConflictException('Agent tier defaults already have a pending approval.');
      const current = await this.agentTiers(tx);
      if (baseUpdatedAt !== undefined && baseUpdatedAt !== (current.updatedAt?.toISOString() ?? null))
        throw new ConflictException('Agent tier defaults changed. Reload the approved terms before submitting.');
      const request = await tx.globalSetting.create({ data: { key: AGENT_TIERS_PENDING_SETTING_KEY, value: { ...next, reason }, adminId: actor.sub } });
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('public-identifiers:APPROVAL'))::text AS locked`;
      const publicCode = await allocatePublicCode(tx, PublicEntity.APPROVAL, 'APR-', 6);
      await ensurePublicIdentifier(tx, PublicEntity.APPROVAL, `AGENT_TIER_DEFAULTS:${request.id}`, publicCode);
      await this.audit.write(tx, { actor, action: 'AGENT_TIER_DEFAULTS_REQUESTED', entityType: 'GlobalSetting', entityId: request.id, reason, afterState: { ...next, status: 'PENDING' } });
      return { id: request.id, publicCode, tiers: next.tiers, status: 'PENDING', requestedById: actor.sub };
    });
  }

  async approveAgentTiers(actor: AuthUser, requestId: string, reviewNote?: string) {
    if (!hasPermission(actor, 'agent.tiers.review')) throw new ForbiddenException('Your role cannot approve agent tier defaults.');
    const reviewReason = typeof reviewNote === 'string' ? reviewNote.trim() : '';
    if (reviewReason.length > 500) throw new ConflictException('Provide a review note no longer than 500 characters.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM global_settings WHERE id = ${requestId}
        AND "tenantId" IS NULL AND key = ${AGENT_TIERS_PENDING_SETTING_KEY} FOR UPDATE`;
      const pending = await tx.globalSetting.findFirst({ where: { id: requestId, tenantId: null, key: AGENT_TIERS_PENDING_SETTING_KEY } });
      if (!pending) throw new NotFoundException('Agent tier change request not found');
      if (pending.adminId === actor.sub) throw new ConflictException('AGENT_TIER_MAKER_CANNOT_APPROVE');
      const active = await tx.globalSetting.findFirst({
        where: { tenantId: null, key: AGENT_TIERS_SETTING_KEY }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        select: { id: true, value: true },
      });
      const next = { tiers: (pending.value as any).tiers };
      const saved = active
        ? await tx.globalSetting.update({ where: { id: active.id }, data: { value: next, adminId: actor.sub } })
        : await tx.globalSetting.create({ data: { key: AGENT_TIERS_SETTING_KEY, value: next, adminId: actor.sub } });
      await tx.globalSetting.update({ where: { id: requestId }, data: {
        key: `admin.agent-tiers.change.${requestId}`, value: {
          ...(pending.value as any), status: 'APPROVED', reviewedById: actor.sub,
          reviewedAt: new Date().toISOString(), reviewReason: reviewReason || null,
        }, adminId: actor.sub,
      } });
      await this.audit.write(tx, {
        actor, action: 'AGENT_TIER_DEFAULTS_APPROVED', entityType: 'GlobalSetting', entityId: requestId,
        reason: reviewReason || (pending.value as any).reason, beforeState: { tiers: readAgentTierDefaults(active?.value) }, afterState: next,
      });
      return { tiers: readAgentTierDefaults(saved.value), updatedAt: saved.updatedAt, updatedById: saved.adminId };
    });
  }

  async rejectAgentTiers(actor: AuthUser, requestId: string, reasonInput: string) {
    if (!hasPermission(actor, 'agent.tiers.review')) throw new ForbiddenException('Your role cannot reject agent tier defaults.');
    const reason = reasonInput?.trim();
    if (!reason || reason.length < 3 || reason.length > 500) throw new ConflictException('A rejection reason between 3 and 500 characters is required.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM global_settings WHERE id = ${requestId}
        AND "tenantId" IS NULL AND key = ${AGENT_TIERS_PENDING_SETTING_KEY} FOR UPDATE`;
      const pending = await tx.globalSetting.findFirst({ where: { id: requestId, tenantId: null, key: AGENT_TIERS_PENDING_SETTING_KEY } });
      if (!pending) throw new NotFoundException('Agent tier change request not found');
      if (pending.adminId === actor.sub) throw new ConflictException('AGENT_TIER_MAKER_CANNOT_REJECT');
      await tx.globalSetting.update({ where: { id: requestId }, data: { key: `admin.agent-tiers.change.${requestId}`, value: { ...(pending.value as any), status: 'REJECTED', reviewReason: reason, reviewedById: actor.sub, reviewedAt: new Date().toISOString() }, adminId: actor.sub } });
      await this.audit.write(tx, { actor, action: 'AGENT_TIER_DEFAULTS_REJECTED', entityType: 'GlobalSetting', entityId: requestId, reason, beforeState: { tiers: (pending.value as any).tiers, requestedById: pending.adminId }, afterState: { status: 'REJECTED' } });
      return { id: requestId, status: 'REJECTED' };
    });
  }

  async agents(includeContacts = true, includeCreditStatement = false) {
    const now = new Date(); const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const agents = await this.prisma.tenant.findMany({
      where: { kind: TenantKind.TRAVEL_AGENT }, select: {
        id: true, name: true, slug: true, createdAt: true,
        agentProfile: { select: { legalBusinessName: true, verificationStatus: true, reviewedAt: true, ...(includeContacts && { reviewReason: true }) } },
        agentCommercialProfile: { select: {
          tier: true, commissionPercent: true, creditLimit: true, creditDays: true,
          walletBalance: true, creditOutstanding: true, markupAllowedPercent: true,
        } },
        agentCreditStatements: latestAgentCreditStatement,
        _count: { select: { ...agencyOwnerCounts, agentCreditStatements: { where: { status: 'PENDING' } } } },
        users: { select: { active: true, organizationRole: true, lastLoginAt: true, ...(includeContacts && { id: true, email: true, fullName: true }) } },
      }, orderBy: { createdAt: 'desc' },
    });
    const [publicCodes, sales] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.AGENT, agents.map(agent => agent.id)),
      this.prisma.booking.groupBy({
        by: ['agentTenantId', 'currency'], orderBy: { currency: 'asc' },
        where: { ...productionBookingWhere, agentTenantId: { not: null }, createdAt: { gte: since, lte: now } },
        _count: { _all: true }, _sum: { amount: true },
      }),
    ]);
    const byAgent = new Map<string, { currency: string; amount: string; count: number }[]>();
    for (const row of sales) {
      if (!row.agentTenantId) continue;
      const amounts = byAgent.get(row.agentTenantId) ?? [];
      amounts.push({ currency: row.currency, amount: row._sum.amount?.toString() ?? '0', count: row._count._all });
      byAgent.set(row.agentTenantId, amounts);
    }
    return agents.map(({ users, agentCreditStatements, _count, ...agent }) => {
      const sales30d = byAgent.get(agent.id) ?? [];
      const statement = agentCreditStatements?.[0];
      const balance = agent.agentCommercialProfile?.creditOutstanding;
      const userSummary = (users || []).reduce((summary, account) => ({
        active: summary.active + Number(account.active), total: summary.total + 1,
        lastLoginAt: account.lastLoginAt && (!summary.lastLoginAt || account.lastLoginAt > summary.lastLoginAt)
          ? account.lastLoginAt : summary.lastLoginAt,
      }), { active: 0, total: 0, lastLoginAt: null as Date | null });
      return { ...agent, ...(includeContacts ? { users } : { userSummary }), publicCode: publicCodes.get(agent.id) || null, sales30d,
        awaitingOwner: isOpenAgencyApplication(agent.agentProfile?.verificationStatus) && isAwaitingAgencyOwner(_count),
        creditAging: summarizeAgentCredit(statement, balance, now),
        ...(includeCreditStatement && statement && { creditStatementEvidence: agentCreditStatementEvidence(agent.id, statement, balance) }),
        creditStatementPending: Boolean(_count?.agentCreditStatements),
        bookings30d: sales30d.reduce((sum, row) => sum + row.count, 0),
        gmv30d: sales30d.reduce((sum, row) => sum + Number(row.amount), 0) };
    });
  }

  async inviteAgency(actor: AuthUser, input: { agencyName: string; email: string }) {
    const name = input.agencyName.trim(), email = input.email.trim().toLowerCase();
    if (name.length < 2) throw new BadRequestException('Enter the agency name.');
    const inviteToken = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(inviteToken).digest('hex');
    const expiresAt = new Date(Date.now() + 7 * 86400000);
    return this.prisma.$transaction(async tx => {
      // Serialize pending invitations for the same recipient across Admin requests.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('admin-agency-invitations'), hashtext(${email}))`;
      if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
        throw new ConflictException('An account already uses this email address.');
      }
      const previous = await tx.vendorTeamInvitation.findFirst({
        where: { email, role: 'OWNER', status: 'INVITED', tenant: { kind: TenantKind.TRAVEL_AGENT } },
        select: { id: true, tenantId: true, tenant: { select: { name: true, _count: { select: { users: true } } } } },
      });
      if (previous && (previous.tenant.name !== name || previous.tenant._count.users !== 0)) {
        throw new ConflictException('An owner invitation already exists for this email address.');
      }
      let tenantId: string;
      if (previous) {
        const refreshed = await tx.vendorTeamInvitation.updateMany({ where: { id: previous.id, status: 'INVITED' }, data: { tokenHash, expiresAt } });
        if (!refreshed.count) throw new ConflictException('This invitation was already accepted or revoked.');
        tenantId = previous.tenantId;
      } else {
        const tenant = await tx.tenant.create({ data: { name, kind: TenantKind.TRAVEL_AGENT, slug: 'agency-' + randomUUID(),
          agentProfile: { create: { legalBusinessName: name } },
          vendorTeamInvitations: { create: { role: 'OWNER', email, tokenHash, expiresAt } },
        }, select: { id: true } });
        tenantId = tenant.id;
        const code = await allocatePublicCode(tx, PublicEntity.AGENT, 'AGT-', 4);
        await ensurePublicIdentifier(tx, PublicEntity.AGENT, tenantId, code);
      }
      await this.audit.write(tx, { actor, tenantId, entityType: 'Agent', entityId: tenantId,
        action: previous ? 'AGENCY_INVITATION_RENEWED' : 'AGENCY_INVITED' });
      return { inviteToken, expiresAt, tenantId };
    });
  }

  async agentActivity(actor: AuthUser, tenantId: string) {
    const canViewGovernance = hasPermission(actor, 'agent.governance.view');
    const tenant = await this.prisma.tenant.findFirst({ where: { id: tenantId, kind: TenantKind.TRAVEL_AGENT }, select: { id: true } });
    if (!tenant) throw new NotFoundException('Travel agent not found');
    const [ledger, bookings, profile] = await Promise.all([
      this.prisma.agentWalletLedger.findMany({ where: { agentTenantId: tenantId }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 5,
        select: { id: true, createdAt: true, entryType: true, amount: true, balanceAfter: true, paymentMethod: true,
          ...(canViewGovernance && { reference: true }) } }),
      hasPermission(actor, 'booking.view.admin') ? this.prisma.booking.findMany({
        where: { ...productionBookingWhere, agentTenantId: tenantId }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 5,
        select: { id: true, bookingCode: true, serviceDate: true, status: true, amount: true, currency: true },
      }) : null,
      canViewGovernance ? this.prisma.agentProfile.findUnique({
        where: { tenantId }, select: { applicationEvidence: true, reviewedBy: { select: { fullName: true } } },
      }) : null,
    ]);
    const [bookingCodes, ledgerCodes] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.BOOKING, bookings?.map(row => row.id) ?? []),
      canViewGovernance ? publicIdentifierMap(this.prisma, PublicEntity.WALLET_LEDGER, ledger.map(row => row.id)) : null,
    ]);
    const evidence = profile?.applicationEvidence;
    const recordedEvidence = evidence && typeof evidence === 'object' && !Array.isArray(evidence) ? evidence : null;
    return {
      ledger: ledgerCodes ? ledger.map(row => ({ ...row, publicCode: ledgerCodes.get(row.id) ?? null })) : ledger,
      bookings: bookings?.map(row => ({ ...row, publicCode: bookingCodes.get(row.id) ?? null })) ?? null,
      ...(canViewGovernance && {
        canOpenWalletLedger: hasPermission(actor, 'settlement.view'),
        verification: profile ? {
          reviewerName: profile.reviewedBy?.fullName ?? null,
          checks: recordedEvidence ? {
            gstinVerified: typeof recordedEvidence.gstinVerified === 'boolean' ? recordedEvidence.gstinVerified : null,
            panMatches: typeof recordedEvidence.panMatches === 'boolean' ? recordedEvidence.panMatches : null,
            membershipVerified: typeof recordedEvidence.membershipVerified === 'boolean' ? recordedEvidence.membershipVerified : null,
            directorKycVerified: typeof recordedEvidence.directorKycVerified === 'boolean' ? recordedEvidence.directorKycVerified : null,
            reference: typeof recordedEvidence.reference === 'string' && recordedEvidence.reference.trim() ? recordedEvidence.reference : null,
          } : null,
        } : null,
      }),
    };
  }

  async updateAgentCommercials(actor: AuthUser, tenantId: string, input: { tier?: string; commissionPercent?: number; creditLimit?: number; creditDays?: number; markupAllowedPercent?: number; reason: string }) {
    const tenant = await this.prisma.tenant.findFirst({ where: { id: tenantId, kind: TenantKind.TRAVEL_AGENT }, select: { id: true, name: true } });
    if (!tenant) throw new NotFoundException('Travel Agent tenant not found');
    const reason = input.reason?.trim();
    if (!reason || reason.length < 5 || reason.length > 500) throw new ConflictException('Provide a reason between 5 and 500 characters.');
    const data = { ...(input.tier !== undefined ? { tier: String(input.tier).trim() } : {}), ...(input.commissionPercent !== undefined ? { commissionPercent: Number(input.commissionPercent) } : {}), ...(input.creditLimit !== undefined ? { creditLimit: Number(input.creditLimit) } : {}), ...(input.creditDays !== undefined ? { creditDays: Number(input.creditDays) } : {}), ...(input.markupAllowedPercent !== undefined ? { markupAllowedPercent: Number(input.markupAllowedPercent) } : {}) };
    if (!Object.keys(data).length || Object.values(data).some((value) => value === '' || (typeof value === 'number' && (!Number.isFinite(value) || value < 0))) || (data.commissionPercent !== undefined && data.commissionPercent > 100) || (data.markupAllowedPercent !== undefined && data.markupAllowedPercent > 100) || (data.creditDays !== undefined && !Number.isInteger(data.creditDays))) throw new ConflictException('Agent commercial values must be valid; percentages must be 0–100 and credit days a whole number.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      return this.createAgentCommercialRequest(tx, actor, tenantId, data, reason);
    });
  }

  private async createAgentCommercialRequest(tx: Prisma.TransactionClient, actor: AuthUser, tenantId: string, data: Prisma.InputJsonObject, reason: string) {
    const pending = await tx.agentCommercialChangeRequest.findFirst({ where: { tenantId, status: AgentCommercialChangeStatus.PENDING }, select: { id: true } });
    if (pending) throw new ConflictException('An agent commercial change is already awaiting approval.');
    const request = await tx.agentCommercialChangeRequest.create({ data: { tenantId, proposedConfiguration: data, requestReason: reason, createdById: actor.sub } });
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('public-identifiers:APPROVAL'))::text AS locked`;
    const publicCode = await allocatePublicCode(tx, PublicEntity.APPROVAL, 'APR-', 6);
    await ensurePublicIdentifier(tx, PublicEntity.APPROVAL, `AGENT_COMMERCIAL:${request.id}`, publicCode);
    await this.audit.write(tx, { actor, tenantId, action: 'AGENT_COMMERCIAL_CHANGE_REQUESTED', entityType: 'AgentCommercialChangeRequest', entityId: request.id, reason, afterState: { proposedConfiguration: data, status: request.status } });
    return { ...request, publicCode };
  }

  async agentCommercialReview(actor: AuthUser, requestId: string) {
    const request = await this.prisma.agentCommercialChangeRequest.findFirst({
      where: { id: requestId, status: AgentCommercialChangeStatus.PENDING },
      include: { tenant: { select: { kind: true, agentCommercialProfile: true, agentCreditStatements: latestAgentCreditStatement } } },
    });
    if (!request || request.tenant.kind !== TenantKind.TRAVEL_AGENT) throw new NotFoundException('Pending agent commercial change not found.');
    const profile = request.tenant.agentCommercialProfile;
    if (actor.staffRole === 'FINANCE' && !changesOnlyAgentCredit(request.proposedConfiguration, profile)) {
      throw new ForbiddenException('Finance can review credit limit and credit days changes.');
    }
    const now = new Date();
    const statement = request.tenant.agentCreditStatements?.[0];
    const gmv = await this.prisma.$queryRaw<Array<{ currency: string; amount: string }>>`
      SELECT b.currency, sum(b.amount)::text AS amount
      FROM "Booking" b
      WHERE b."agentTenantId" = ${request.tenantId}
        AND b."createdAt" BETWEEN (${now}::timestamp - INTERVAL '12 months') AND ${now}
        AND ${productionBookingSql}
      GROUP BY b.currency ORDER BY b.currency
    `;
    return {
      changes: agentTermChanges(request.proposedConfiguration, profile),
      gmv,
      creditOutstanding: profile?.creditOutstanding.toString() ?? '0',
      creditAging: summarizeAgentCredit(statement, profile?.creditOutstanding, now),
      ...(statement && hasPermission(actor, 'agent.credit.statement.manage') && {
        creditStatementEvidence: agentCreditStatementEvidence(request.tenantId, statement, profile?.creditOutstanding),
      }),
    };
  }

  async approveAgentCommercialChange(actor: AuthUser, requestId: string) {
    if (!hasPermission(actor, 'agent.commercial.review')) throw new ForbiddenException('Your staff role cannot approve agent commercial changes.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AgentCommercialChangeRequest" WHERE "id" = ${requestId} FOR UPDATE`;
      const request = await tx.agentCommercialChangeRequest.findUnique({ where: { id: requestId }, include: { tenant: { select: { id: true, kind: true } } } });
      if (!request) throw new NotFoundException('Agent commercial change request not found');
      if (request.status !== AgentCommercialChangeStatus.PENDING) throw new ConflictException('AGENT_COMMERCIAL_CHANGE_NOT_PENDING');
      if (request.createdById === actor.sub) throw new ConflictException('AGENT_COMMERCIAL_MAKER_CANNOT_APPROVE');
      if (request.tenant.kind !== TenantKind.TRAVEL_AGENT) throw new ConflictException('AGENT_COMMERCIAL_TENANT_NOT_AGENT');
      const data = request.proposedConfiguration as Prisma.AgentCommercialProfileUncheckedUpdateInput;
      const before = await tx.agentCommercialProfile.findUnique({ where: { tenantId: request.tenantId } });
      if (actor.staffRole === 'FINANCE' && !changesOnlyAgentCredit(request.proposedConfiguration, before)) {
        throw new ForbiddenException('Finance can only approve credit limit and credit days changes.');
      }
      const proposed = request.proposedConfiguration as Record<string, string | number>;
      const profile = await tx.agentCommercialProfile.upsert({ where: { tenantId: request.tenantId }, update: data, create: { tenantId: request.tenantId, ...proposed } as Prisma.AgentCommercialProfileUncheckedCreateInput });
      const reviewed = await tx.agentCommercialChangeRequest.update({ where: { id: request.id }, data: { status: AgentCommercialChangeStatus.APPROVED, reviewedById: actor.sub, reviewedAt: new Date() } });
      await this.audit.write(tx, { actor, tenantId: request.tenantId, action: 'AGENT_COMMERCIAL_CHANGE_APPROVED', entityType: 'AgentCommercialChangeRequest', entityId: request.id, reason: request.requestReason, beforeState: before, afterState: { status: reviewed.status, proposedConfiguration: data, profile } });
      return { ...reviewed, profile };
    });
  }

  async rejectAgentCommercialChange(actor: AuthUser, requestId: string, reason: string) {
    if (!hasPermission(actor, 'agent.commercial.review')) throw new ForbiddenException('Your staff role cannot reject agent commercial changes.');
    const trimmed = reason?.trim();
    if (!trimmed || trimmed.length < 3 || trimmed.length > 500) throw new ConflictException('A rejection reason between 3 and 500 characters is required.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AgentCommercialChangeRequest" WHERE "id" = ${requestId} FOR UPDATE`;
      const request = await tx.agentCommercialChangeRequest.findUnique({ where: { id: requestId } });
      if (!request) throw new NotFoundException('Agent commercial change request not found');
      if (request.status !== AgentCommercialChangeStatus.PENDING) throw new ConflictException('AGENT_COMMERCIAL_CHANGE_NOT_PENDING');
      if (request.createdById === actor.sub) throw new ConflictException('AGENT_COMMERCIAL_MAKER_CANNOT_REJECT');
      if (actor.staffRole === 'FINANCE') {
        const profile = await tx.agentCommercialProfile.findUnique({ where: { tenantId: request.tenantId } });
        if (!changesOnlyAgentCredit(request.proposedConfiguration, profile)) {
          throw new ForbiddenException('Finance can only reject credit limit and credit days changes.');
        }
      }
      const reviewed = await tx.agentCommercialChangeRequest.update({ where: { id: request.id }, data: { status: AgentCommercialChangeStatus.REJECTED, reviewedById: actor.sub, reviewedAt: new Date(), reviewReason: trimmed } });
      await this.audit.write(tx, { actor, tenantId: request.tenantId, action: 'AGENT_COMMERCIAL_CHANGE_REJECTED', entityType: 'AgentCommercialChangeRequest', entityId: request.id, reason: trimmed, beforeState: { status: request.status }, afterState: { status: reviewed.status, reason: trimmed } });
      return reviewed;
    });
  }

  async creditAgentWallet(actor: AuthUser, tenantId: string, amountInput: number, reason: string, reference?: string, paymentMethod?: string) {
    const amount = Number(amountInput);
    if (!Number.isFinite(amount) || amount <= 0 || new Prisma.Decimal(amount).decimalPlaces() > 2 || !reason?.trim()) throw new ConflictException('A positive amount with at most two decimal places and a reason are required for a wallet credit.');
    const normalizedPaymentMethod = String(paymentMethod || 'MANUAL').trim().toUpperCase();
    if (!['MANUAL', 'UPI', 'NEFT', 'IMPS', 'BANK_TRANSFER', 'CHEQUE'].includes(normalizedPaymentMethod)) throw new ConflictException('Unsupported wallet payment method.');
    const tenant = await this.prisma.tenant.findFirst({ where: { id: tenantId, kind: TenantKind.TRAVEL_AGENT }, select: { id: true } });
    if (!tenant) throw new NotFoundException('Travel Agent tenant not found');
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.agentWalletCreditApprovalRequest.create({ data: { agentTenantId: tenantId, amount, paymentMethod: normalizedPaymentMethod, reference: reference?.trim() || null, reason: reason.trim(), requestedById: actor.sub } });
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('public-identifiers:APPROVAL'))::text AS locked`;
      const publicCode = await allocatePublicCode(tx, PublicEntity.APPROVAL, 'APR-', 6);
      await ensurePublicIdentifier(tx, PublicEntity.APPROVAL, `AGENT_WALLET_CREDIT:${request.id}`, publicCode);
      await this.audit.write(tx, { actor, tenantId, action: 'AGENT_WALLET_CREDIT_REQUESTED', entityType: 'AgentWalletCreditApprovalRequest', entityId: request.id, reason: reason.trim(), afterState: { amount, paymentMethod: normalizedPaymentMethod, reference: request.reference, status: request.status } });
      return { ...request, publicCode };
    });
  }

  async approveAgentWalletCredit(actor: AuthUser, requestId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AgentWalletCreditApprovalRequest" WHERE "id" = ${requestId} FOR UPDATE`;
      const request = await tx.agentWalletCreditApprovalRequest.findUnique({ where: { id: requestId }, include: { agentTenant: { select: { id: true, kind: true } } } });
      if (!request) throw new NotFoundException('Wallet credit request not found');
      if (request.status !== AgentWalletCreditApprovalStatus.PENDING) throw new ConflictException('WALLET_CREDIT_REQUEST_NOT_PENDING');
      if (request.requestedById === actor.sub) throw new ConflictException('WALLET_CREDIT_MAKER_CANNOT_APPROVE');
      if (request.agentTenant.kind !== TenantKind.TRAVEL_AGENT) throw new ConflictException('WALLET_CREDIT_TENANT_NOT_AGENT');
      const amount = Number(request.amount);
      const profile = await tx.agentCommercialProfile.upsert({ where: { tenantId: request.agentTenantId }, update: { walletBalance: { increment: amount } }, create: { tenantId: request.agentTenantId, walletBalance: amount } });
      const ledger = await tx.agentWalletLedger.create({ data: { agentTenantId: request.agentTenantId, entryType: 'MANUAL_CREDIT', paymentMethod: request.paymentMethod, amount, balanceAfter: profile.walletBalance, reason: request.reason, reference: request.reference, createdById: request.requestedById } });
      const reviewed = await tx.agentWalletCreditApprovalRequest.update({ where: { id: request.id }, data: { status: AgentWalletCreditApprovalStatus.APPROVED, reviewedById: actor.sub, reviewedAt: new Date(), ledgerEntryId: ledger.id } });
      await ensurePublicIdentifier(tx, PublicEntity.WALLET_LEDGER, ledger.id, await allocatePublicCode(tx, PublicEntity.WALLET_LEDGER, 'WL-', 7));
      await this.audit.write(tx, { actor, tenantId: request.agentTenantId, action: 'AGENT_WALLET_CREDIT_APPROVED', entityType: 'AgentWalletCreditApprovalRequest', entityId: request.id, reason: request.reason, beforeState: { status: request.status }, afterState: { status: reviewed.status, ledgerEntryId: ledger.id, walletBalance: profile.walletBalance } });
      return { ...reviewed, ledger: { ...ledger, publicCode: await publicIdentifier(tx, PublicEntity.WALLET_LEDGER, ledger.id) }, profile };
    });
  }

  async rejectAgentWalletCredit(actor: AuthUser, requestId: string, reason: string) {
    const trimmed = reason?.trim();
    if (!trimmed) throw new ConflictException('A rejection reason is required.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "AgentWalletCreditApprovalRequest" WHERE "id" = ${requestId} FOR UPDATE`;
      const request = await tx.agentWalletCreditApprovalRequest.findUnique({ where: { id: requestId } });
      if (!request) throw new NotFoundException('Wallet credit request not found');
      if (request.status !== AgentWalletCreditApprovalStatus.PENDING) throw new ConflictException('WALLET_CREDIT_REQUEST_NOT_PENDING');
      if (request.requestedById === actor.sub) throw new ConflictException('WALLET_CREDIT_MAKER_CANNOT_REJECT');
      const reviewed = await tx.agentWalletCreditApprovalRequest.update({ where: { id: request.id }, data: { status: AgentWalletCreditApprovalStatus.REJECTED, reviewedById: actor.sub, reviewedAt: new Date(), reviewReason: trimmed } });
      await this.audit.write(tx, { actor, tenantId: request.agentTenantId, action: 'AGENT_WALLET_CREDIT_REJECTED', entityType: 'AgentWalletCreditApprovalRequest', entityId: request.id, reason: trimmed, beforeState: { status: request.status }, afterState: { status: reviewed.status, reason: trimmed } });
      return reviewed;
    });
  }

  async agentWalletLedger(agentTenantId?: string, entryId?: string) {
    const rows = await this.prisma.agentWalletLedger.findMany({
      where: { ...(agentTenantId && { agentTenantId }), ...(entryId && { id: entryId }) },
      include: { agentTenant: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.WALLET_LEDGER, rows.map((row) => row.id));
    return rows.map((row) => ({ ...row, publicCode: codes.get(row.id) || null }));
  }
  async agentApplicationReview(actor: AuthUser, tenantId: string) {
    const application = await this.prisma.agentProfile.findFirst({
      where: { tenantId, tenant: { kind: TenantKind.TRAVEL_AGENT } },
      select: {
        id: true, legalBusinessName: true, verificationStatus: true, updatedAt: true,
        reviewReason: true, reviewedAt: true, applicationEvidence: true, applicationResponse: true,
        tenant: { select: { _count: { select: agencyOwnerCounts } } },
      },
    });
    if (!application) throw new NotFoundException('Agent application not found.');
    const { tenant, ...profile } = application;
    const open = isOpenAgencyApplication(profile.verificationStatus);
    const awaitingOwner = open && isAwaitingAgencyOwner(tenant._count);
    const [code, { tiers }] = await Promise.all([
      publicIdentifier(this.prisma, PublicEntity.APPROVAL, 'AGENT:' + profile.id), this.agentTiers(),
    ]);
    return { ...profile, code, tiers, awaitingOwner, canReview: open && !awaitingOwner && hasPermission(actor, 'agent.governance.edit') };
  }

  async decideAgentApplication(actor: AuthUser, tenantId: string, decision: AgentApplicationDecisionDto['decision'], input: AgentApplicationReviewDto) {
    if (!hasPermission(actor, 'agent.governance.edit')) throw new ForbiddenException('Your role cannot review agency applications.');
    const reason = input.reason?.trim();
    if (decision !== 'APPROVE' && (reason?.length ?? 0) < 5)
      throw new BadRequestException('Explain which documents are needed or why the application was rejected.');
    const evidence = {
      gstinVerified: input.gstinVerified, panMatches: input.panMatches, membershipVerified: input.membershipVerified,
      directorKycVerified: input.directorKycVerified, reference: input.evidenceReference.trim(),
    };
    if (decision === 'APPROVE' && (!evidence.gstinVerified || !evidence.panMatches || !evidence.directorKycVerified || evidence.reference.length < 3))
      throw new BadRequestException('Confirm the required KYC checks and provide the case or evidence reference.');
    if (decision === 'APPROVE' && (!input.tier || !input.payment))
      throw new BadRequestException('Choose an agency tier and payment method.');
    const status = { APPROVE: 'APPROVED', REQUEST_DOCUMENTS: 'CHANGES_REQUESTED', REJECT: 'REJECTED' }[decision] as AgentVerificationStatus;
    const eventType = { APPROVE: 'AGENT_APPROVED', REQUEST_DOCUMENTS: 'AGENT_DOCUMENTS_REQUESTED', REJECT: 'AGENT_APPLICATION_REJECTED' }[decision];
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const before = await tx.agentProfile.findFirst({
        where: { tenantId, tenant: { kind: TenantKind.TRAVEL_AGENT } },
        include: { tenant: { select: { _count: { select: agencyOwnerCounts } } } },
      });
      if (!before) throw new NotFoundException('Agent application not found.');
      if (!isOpenAgencyApplication(before.verificationStatus))
        throw new ConflictException('This application has already been decided.');
      if (isAwaitingAgencyOwner(before.tenant._count))
        throw new ConflictException('The agency owner must accept the invitation before review.');
      if (before.updatedAt.getTime() !== Date.parse(input.expectedUpdatedAt))
        throw new ConflictException('The application changed. Reload it before submitting a decision.');

      let creditRequest: string | null = null;
      if (decision === 'APPROVE') {
        const { tiers } = await this.agentTiers(tx);
        const tier = tiers.find(item => item.name === input.tier);
        if (!tier) throw new BadRequestException('Choose a currently available agency tier.');
        if (input.payment === 'CREDIT_LINE') {
          if (tier.creditLimit <= 0 || tier.creditDays <= 0)
            throw new BadRequestException('The selected tier has no credit terms.');
          const request = await this.createAgentCommercialRequest(tx, actor, tenantId,
            { creditLimit: tier.creditLimit, creditDays: tier.creditDays },
            `Credit line requested with the ${tier.name} agency application.`);
          creditRequest = request.publicCode;
        } else {
          const pending = await tx.agentCommercialChangeRequest.findFirst({
            where: { tenantId, status: AgentCommercialChangeStatus.PENDING }, select: { id: true },
          });
          if (pending) throw new ConflictException('Resolve the pending commercial change before approving wallet payments.');
        }
        const initialTerms = { tier: tier.name, commissionPercent: tier.commissionPercent, creditLimit: 0, creditDays: 0 };
        await tx.agentCommercialProfile.upsert({ where: { tenantId }, update: initialTerms, create: { tenantId, ...initialTerms } });
      }
      const reviewedAt = new Date();
      const profile = await tx.agentProfile.update({ where: { id: before.id }, data: {
        verificationStatus: status, reviewReason: decision === 'APPROVE' ? null : reason,
        applicationEvidence: evidence, reviewedAt, reviewedById: actor.sub,
      } });
      const work = { type: 'AGENT', referenceId: profile.id };
      const closedWork = { decision, decidedAt: reviewedAt, decidedById: actor.sub };
      await tx.adminWorkItem.upsert({ where: { type_referenceId: work }, create: { ...work, ...closedWork }, update: closedWork });
      await this.audit.write(tx, { actor, tenantId, action: eventType, entityType: 'AgentProfile', entityId: profile.id, reason,
        beforeState: { verificationStatus: before.verificationStatus }, afterState: {
          verificationStatus: status, legalBusinessName: profile.legalBusinessName, ...evidence,
          ...(decision === 'APPROVE' ? { tier: input.tier, payment: input.payment, creditRequest } : {}),
        } });
      await this.outbox.enqueue(tx, { tenantId, eventType, aggregateType: 'AgentProfile', aggregateId: profile.id,
        payload: { status, reason: decision === 'APPROVE' ? null : reason ?? null } });
      return { verificationStatus: status, creditRequest };
    });
  }

  async suspendAgent(actor: AuthUser, tenantId: string, reason: string) {
    const trimmed = reason?.trim();
    if (!trimmed) throw new ConflictException('A reason is required when suspending an agent.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      const before = await tx.agentProfile.findFirst({ where: { tenantId, tenant: { kind: TenantKind.TRAVEL_AGENT } } });
      if (!before) throw new NotFoundException('Travel Agent tenant not found.');
      if (before.verificationStatus !== 'APPROVED') throw new ConflictException('Only approved agents can be suspended.');
      const status = AgentVerificationStatus.SUSPENDED;
      const profile = await tx.agentProfile.update({ where: { id: before.id }, data: {
        verificationStatus: status, reviewReason: trimmed, reviewedAt: new Date(), reviewedById: actor.sub,
      } });
      await this.audit.write(tx, { actor, tenantId, action: 'AGENT_SUSPENDED', entityType: 'AgentProfile', entityId: profile.id,
        reason: trimmed, beforeState: { verificationStatus: before.verificationStatus }, afterState: { verificationStatus: status } });
      await this.outbox.enqueue(tx, { tenantId, eventType: 'AGENT_SUSPENDED', aggregateType: 'AgentProfile',
        aggregateId: profile.id, payload: { status, reason: trimmed } });
      return profile;
    });
  }

  async setRatePlanChannel(actor: AuthUser, ratePlanId: string, enabled: boolean) {
    if (!this.distributionMappings) throw new ConflictException('Distribution mapping service is unavailable');
    const channel = await this.prisma.distributionChannel.upsert({ where: { code: 'VOYA_AGENT' }, update: { active: true, type: 'INTERNAL_MARKETPLACE' }, create: { code: 'VOYA_AGENT', name: 'Voya Travel Agent Marketplace', type: 'INTERNAL_MARKETPLACE' } });
    const plan = await this.prisma.ratePlan.findUnique({ where: { id: ratePlanId }, include: { variant: { include: { product: true } } } });
    if (!plan) throw new NotFoundException('Rate plan not found');
    const productCurrent = await this.prisma.productChannelMapping.findUnique({ where: { channelId_productId: { channelId: channel.id, productId: plan.variant.product.id } }, select: { version: true, externalProductCode: true } });
    await this.distributionMappings.product(actor, { channelId: channel.id, productId: plan.variant.product.id, externalProductCode: productCurrent?.externalProductCode ?? plan.variant.product.productCode, status: 'ACTIVE' as any, ...(productCurrent ? { expectedVersion: productCurrent.version } : {}) });
    const variantCurrent = await this.prisma.variantChannelMapping.findUnique({ where: { channelId_variantId: { channelId: channel.id, variantId: plan.variant.id } }, select: { version: true, externalVariantCode: true } });
    await this.distributionMappings.variant(actor, { channelId: channel.id, variantId: plan.variant.id, externalVariantCode: variantCurrent?.externalVariantCode ?? plan.variant.variantCode, status: 'ACTIVE' as any, ...(variantCurrent ? { expectedVersion: variantCurrent.version } : {}) });
    const current = await this.prisma.ratePlanChannelMapping.findUnique({ where: { ratePlanId_channelId: { ratePlanId, channelId: channel.id } } });
    const mapping = await this.distributionMappings.rate(actor, { channelId: channel.id, ratePlanId, externalRatePlanCode: current?.externalRatePlanCode || plan.ratePlanCode, status: enabled ? 'ACTIVE' as any : 'DISABLED' as any, ...(current ? { expectedVersion: current.version } : {}) });
    return { ...mapping, enabled: mapping.status === 'ACTIVE' };
  }
  async updateCategoryMapping(actor: AuthUser, id: string, input: { code: string; previousCode: string | null }) {
    return this.prisma.$transaction(async tx => {
      const code = input.code || null;
      const changed = await tx.activityCategory.updateMany({
        where: { id, active: true, mmtCategoryCode: input.previousCode }, data: { mmtCategoryCode: code },
      });
      if (!changed.count) throw new ConflictException('The mapping changed. Refresh the catalogue and try again.');
      const category = await tx.activityCategory.findUniqueOrThrow({ where: { id }, select: { code: true } });
      const refreshedListings = input.previousCode === code ? 0 : await publishMmtCategoryChanges(tx, this.outbox, category.code, new Date());
      await this.audit.write(tx, { actor, action: 'CATEGORY_MMT_MAPPING_UPDATED', entityType: 'ActivityCategory', entityId: id,
        beforeState: { code: input.previousCode }, afterState: { code, refreshedListings } });
      return { id, mmtCategoryCode: code, refreshedListings };
    }, { timeout: 30000 });
  }

  catalogueUsage() {
    return readCatalogueUsage(this.prisma, this.productDestinations ?? new ProductDestinationsService(this.prisma, this.audit));
  }

  catalogueTaxonomy() {
    return listAdminTaxonomy(this.prisma);
  }

  taxonomyRetirementUsage(categoryId: string, subcategoryId?: string) {
    return readTaxonomyRetirement(this.prisma, categoryId, subcategoryId);
  }

  updateTaxonomyStatus(actor: AuthUser, categoryId: string, input: { subcategoryId?: string; active: boolean; reason: string }) {
    if (!hasPermission(actor, 'platform.settings.manage')) throw new ForbiddenException('Your role cannot change Catalogue availability.');
    return setTaxonomyActive(this.prisma, this.audit, actor, categoryId, input);
  }

  dashboard(actor: AuthUser, period = '30d') {
    return readAdminDashboard(this.prisma, actor, period);
  }
  operationalAlerts(actor: AuthUser) {
    return readAdminOperationalAlerts(this.prisma, actor);
  }
  navigationCounts(actor: AuthUser) {
    return readAdminNavigationCounts(this.prisma, actor);
  }
  async approvals(type?: string, currentUserId?: string, forEscalation = false, limit = forEscalation ? null : 100) {
    const normalized = type?.trim().toUpperCase();
    const [vendors, products, agents, refunds, payouts, walletCredits, agentCommercialChanges, agentTierChanges] = await Promise.all([
      normalized && normalized !== 'VENDOR' ? [] : this.prisma.vendorProfile.findMany({
        where: {
          verificationStatus: VendorVerificationStatus.PENDING,
          tenant: { vendorOnboarding: { is: { status: { in: vendorOnboardingReviewStatuses } } } },
        },
        select: {
          id: true, tenantId: true, legalBusinessName: true,
          tenant: { select: { vendorOnboarding: { select: {
            status: true, submittedAt: true, updatedAt: true, submittedBy: { select: { fullName: true } },
          } } } },
        },
      }),
      normalized && normalized !== 'PRODUCT' ? [] : this.prisma.productRevision.findMany({ where: { status: ProductRevisionStatus.UNDER_REVIEW, product: { deletedAt: null, tenant: { kind: TenantKind.VENDOR } } }, select: { id: true, productId: true, productName: true, submittedAt: true, updatedAt: true, createdById: true, product: { select: { tenantId: true, currentRevision: { select: { status: true } }, tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } } } } }, orderBy: { updatedAt: 'asc' }, take: limit ?? undefined }),
      normalized && normalized !== 'AGENT' ? [] : this.prisma.agentProfile.findMany({
        where: { verificationStatus: AgentVerificationStatus.PENDING, tenant: agencyApplicationReady },
        select: {
          id: true, tenantId: true, legalBusinessName: true, verificationStatus: true, updatedAt: true,
          tenant: { select: { users: {
            where: { role: 'TRAVEL_AGENT', organizationRole: 'OWNER', active: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1, select: { fullName: true },
          } } },
        },
      }),
      normalized && normalized !== 'REFUND' ? [] : this.prisma.refund.findMany({
        where: { AND: [{ OR:[{autoReason:null},{status:RefundStatus.FAILED}] }], status: { in: [RefundStatus.PENDING, RefundStatus.FAILED] }, OR: [{ reviewDecision: null }, { reviewDecision: 'APPROVED' }] },
        select: { id: true, bookingId: true, amount: true, currency: true, status: true, requestedAt: true, failedAt: true, updatedAt: true,
          autoReason:true, reviewDecision: true, reviewedAt: true, createdById: true, cancellation: { select: { initiatedByUserId: true } },
          booking: { select: { bookingCode: true, channel: true } } },
        orderBy: { requestedAt: 'asc' }, take: limit ?? undefined,
      }),
      normalized && normalized !== 'PAYOUT' ? [] : this.prisma.payout.findMany({
        where: { recordType: PayoutRecordType.CANONICAL,
          status: { in: [PayoutStatus.READY_TO_RELEASE, PayoutStatus.RELEASE_FAILED, PayoutStatus.RECONCILIATION_REQUIRED] } },
        select: { id: true, tenantId: true, amount: true, currency: true, status: true, createdAt: true,
          tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } },
          attempts: { orderBy: { attemptNumber: 'desc' }, take: 1, select: { occurredAt: true } },
          releaseApprovalRequests: { orderBy: { createdAt: 'desc' }, take: 1, select: {
            status: true, createdAt: true, handoffAt: true, reviewedAt: true, externalReference: true, requestedById: true,
            requestedBy: { select: { fullName: true } },
          } },
        },
        orderBy: { dueDate: 'asc' }, take: limit ?? undefined,
      }),
      normalized && normalized !== 'AGENT_WALLET_CREDIT' ? [] : this.prisma.agentWalletCreditApprovalRequest.findMany({ where: { status: AgentWalletCreditApprovalStatus.PENDING }, include: { agentTenant: { select: { id: true, name: true } }, requestedBy: { select: { id: true, fullName: true, email: true } } }, orderBy: { createdAt: 'asc' }, take: limit ?? undefined }),
      normalized && normalized !== 'AGENT_COMMERCIAL' ? [] : this.prisma.agentCommercialChangeRequest.findMany({ where: { status: AgentCommercialChangeStatus.PENDING }, include: { tenant: { select: { id: true, name: true, agentCommercialProfile: true } }, createdBy: { select: { id: true, fullName: true, email: true } } }, orderBy: { createdAt: 'asc' }, take: limit ?? undefined }),
      normalized && normalized !== 'AGENT_TIER_DEFAULTS' ? [] : this.prisma.globalSetting.findMany({ where: { tenantId: null, key: AGENT_TIERS_PENDING_SETTING_KEY }, orderBy: { createdAt: 'asc' }, take: limit ?? undefined }),
    ]);
    const refundRequesterIds = refunds.map(row => row.createdById ?? row.cancellation?.initiatedByUserId)
      .filter((value): value is string => Boolean(value));
    const requesterIds = [...new Set([...refundRequesterIds,
      ...agentTierChanges.flatMap(row => row.adminId ? [row.adminId] : []),
    ])];
    const [bookingCodes, payoutCodes, refundCodes, requesters, currentTiers] = await Promise.all([
      publicIdentifierMap(this.prisma, PublicEntity.BOOKING, [...new Set(refunds.map(row => row.bookingId))]),
      publicIdentifierMap(this.prisma, PublicEntity.PAYOUT, payouts.map(row => row.id)),
      publicIdentifierMap(this.prisma, PublicEntity.REFUND, refunds.map(row => row.id)),
      requesterIds.length ? this.prisma.user.findMany({ where: { id: { in: requesterIds } },
        select: { id: true, fullName: true } }) : [],
      agentTierChanges.length && !forEscalation ? this.agentTiers() : null,
    ]);
    const requesterNames = new Map(requesters.map(person => [person.id, person.fullName]));
    const items = [
      ...vendors.flatMap(row => {
        const application = row.tenant.vendorOnboarding;
        return application && vendorOnboardingReviewStatuses.includes(application.status)
          ? [{ id: row.id, type: 'VENDOR', title: row.legalBusinessName, status: application.status, ownerId: row.tenantId,
            updatedAt: application.submittedAt || application.updatedAt, requesterName: application.submittedBy?.fullName || 'Vendor application' }]
          : [];
      }),
      ...products.map((row) => ({ id: row.id, type: 'PRODUCT', title: row.productName, status: 'UNDER_REVIEW', ownerId: row.product.tenantId,
        productReviewKind: row.product.currentRevision?.status === ProductRevisionStatus.PUBLISHED ? 'PRODUCT_EDIT' : 'NEW_PRODUCT',
        ownerName: row.product.tenant.vendorProfile?.legalBusinessName || row.product.tenant.name, requesterId: row.createdById,
        canDecide: row.createdById !== currentUserId, updatedAt: row.submittedAt || row.updatedAt })),
      ...agents.map(row => ({
        id: row.id, type: 'AGENT', title: row.legalBusinessName, status: row.verificationStatus,
        ownerId: row.tenantId, updatedAt: row.updatedAt,
        requesterName: row.tenant.users[0]?.fullName || 'Agency invitation',
      })),
      ...refunds.map(row => {
        const reviewState = refundReviewState(row);
        const requesterId = row.createdById ?? row.cancellation?.initiatedByUserId;
        return {
          id: row.id, type: 'REFUND', title: `${row.status === RefundStatus.FAILED ? 'Failed refund' : 'Refund'} · ${bookingCodes.get(row.bookingId) || row.booking.bookingCode}`,
          status: row.status, reviewState, amount: Number(row.amount), currency: row.currency, ownerId: row.bookingId,
          requesterId, requesterName: requesterId ? requesterNames.get(requesterId) : undefined, publicCode: refundCodes.get(row.id),
          canDecide: reviewState === 'AWAITING_REVIEW' ? requesterId !== currentUserId : undefined,
          updatedAt: row.status === RefundStatus.FAILED ? row.failedAt ?? row.updatedAt : row.reviewedAt ?? row.requestedAt,
        };
      }),
      ...payouts.map(row => {
        const ownerName = row.tenant.vendorProfile?.legalBusinessName || row.tenant.name;
        const approval = row.releaseApprovalRequests[0];
        const pendingApproval = row.status === PayoutStatus.READY_TO_RELEASE && approval?.status === PayoutReleaseApprovalStatus.PENDING;
        const authorized = row.status === PayoutStatus.READY_TO_RELEASE &&
          approval?.status === PayoutReleaseApprovalStatus.APPROVED && approval.externalReference === null;
        const task = row.status === PayoutStatus.RELEASE_FAILED ? 'Failed payout'
          : row.status === PayoutStatus.RECONCILIATION_REQUIRED ? 'Payout needs reconciliation'
          : pendingApproval ? 'Payout release review'
          : authorized && approval.handoffAt ? 'Payout bank reference needed'
          : authorized ? 'Payout bank handoff ready' : 'Prepare payout release';
        const reference = payoutCodes.get(row.id);
        return { id: row.id, type: 'PAYOUT', title: `${task} · ${reference || ownerName}`, status: row.status,
          amount: Number(row.amount), currency: row.currency, ownerId: row.tenantId, ownerName, awaitingPayoutApproval: pendingApproval,
          requesterId: pendingApproval ? approval.requestedById : undefined,
          requesterName: pendingApproval ? approval.requestedBy.fullName : undefined,
          canDecide: pendingApproval ? approval.requestedById !== currentUserId : undefined,
          updatedAt: pendingApproval ? approval.createdAt
            : authorized ? approval.handoffAt ?? approval.reviewedAt ?? approval.createdAt
            : row.attempts[0]?.occurredAt ?? row.createdAt };
      }),
      ...walletCredits.map((row) => ({ id: row.id, type: 'AGENT_WALLET_CREDIT', title: `Manual wallet credit · ${row.agentTenant.name}`, status: row.status, amount: Number(row.amount), currency: 'INR', paymentMethod: row.paymentMethod, reference: row.reference, requestReason: row.reason, ownerId: row.agentTenantId, ownerName: row.agentTenant.name, requesterId: row.requestedById, requesterName: row.requestedBy.fullName || row.requestedBy.email, canDecide: Boolean(currentUserId && currentUserId !== row.requestedById), updatedAt: row.createdAt })),
      ...agentCommercialChanges.map((row) => {
        const creditOnly = changesOnlyAgentCredit(row.proposedConfiguration, row.tenant.agentCommercialProfile);
        return { id: row.id, type: 'AGENT_COMMERCIAL', title: `${creditOnly ? 'Credit terms' : 'Commercial terms'} · ${row.tenant.name}`,
          status: row.status, ownerId: row.tenantId, ownerName: row.tenant.name, requesterId: row.createdById,
          requesterName: row.createdBy.fullName || row.createdBy.email, canDecide: Boolean(currentUserId && currentUserId !== row.createdById),
          creditOnly, proposedConfiguration: row.proposedConfiguration, requestReason: row.requestReason, updatedAt: row.createdAt };
      }),
      ...agentTierChanges.map(row => ({
        id: row.id, type: 'AGENT_TIER_DEFAULTS', title: 'Agent tier defaults', status: 'PENDING',
        ownerId: row.id, requesterId: row.adminId, requesterName: row.adminId ? requesterNames.get(row.adminId) : null,
        canDecide: Boolean(currentUserId && currentUserId !== row.adminId),
        tierReview: currentTiers && { current: currentTiers.tiers, proposed: readAgentTierDefaults(row.value) },
        requestReason: (row.value as any).reason, updatedAt: row.createdAt,
      })),
    ].sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());
    if (forEscalation || !(this.prisma as any).publicIdentifier) return items.map((item) => ({ ...item, publicCode: null }));
    if (!items.length) return [];
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('public-identifiers:APPROVAL'))::text AS locked`;
      const codes = await publicIdentifierMap(tx, PublicEntity.APPROVAL, items.map(item => `${item.type}:${item.id}`));
      const itemsWithCodes = [];
      for (const item of items) {
        const identifierId = `${item.type}:${item.id}`;
        const existing: string | undefined = codes.get(identifierId);
        const publicCode = existing ?? await allocatePublicCode(tx, PublicEntity.APPROVAL, 'APR-', 6);
        if (!existing) await ensurePublicIdentifier(tx, PublicEntity.APPROVAL, identifierId, publicCode);
        itemsWithCodes.push({ ...item, publicCode });
      }
      return itemsWithCodes;
    }, { timeout: 30000 });
  }
  productVendors(vendorId?: string) {
    return this.prisma.tenant.findMany({
      where: { kind: TenantKind.VENDOR, ...(vendorId ? { id: vendorId } : {}) },
      select: {
        id: true, name: true,
        vendorProfile: { select: { legalBusinessName: true, defaultSupplierModel: true, defaultSupplierCommissionPercent: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  vendors() {
    return readVendorDirectory(this.prisma);
  }

  async vendorVerificationSummary() {
    const rows = await this.prisma.tenant.findMany({
      where: { kind: TenantKind.VENDOR },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true, name: true,
        vendorProfile: { select: { legalBusinessName: true, verificationStatus: true } },
        vendorDocuments: {
          orderBy: { type: 'asc' },
          select: { type: true, currentStatus: true, versions: {
            take: 1, orderBy: { versionNumber: 'desc' }, select: { expiresAt: true },
          } },
        },
      },
    });
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.VENDOR, rows.map(row => row.id));
    return rows.map(row => ({
      id: row.id, name: row.vendorProfile?.legalBusinessName || row.name,
      publicCode: codes.get(row.id) ?? null, verificationStatus: row.vendorProfile?.verificationStatus ?? 'PENDING',
      documents: row.vendorDocuments.map(({ type, currentStatus, versions }) => ({
        type, status: currentStatus, expiresAt: versions[0]?.expiresAt ?? null,
      })),
    }));
  }

  async vendorOverview(actor: AuthUser, tenantId: string) {
    const [vendor] = await readVendorDirectory(this.prisma, tenantId);
    if (!vendor) throw new NotFoundException('Vendor not found');
    const { accountManagerId, ...overview } = vendor;
    const canViewOwnerContact = hasPermission(actor, 'vendor.contact.admin');
    const canReadSuspension = hasPermission(actor, 'document.review') || hasPermission(actor, 'booking.manual.decide');
    const canReadAgreement = canManageVendorAgreementRecord(actor);
    const canAssignManager = Boolean(vendor.vendorProfile) && canAssignSupplyManager(actor);
    const [products, payouts, onboarding, payoutPolicy, owner, profile, suspension, agreement, managers] = await Promise.all([
      this.prisma.product.findMany({
        where: { tenantId, deletedAt: null, isTestData: false }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: { id: true, productCode: true, status: true, currentRevision: { select: { productName: true } } },
      }),
      hasPermission(actor, 'payout.view') ? this.prisma.payout.findMany({
        where: { tenantId }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 5,
        select: { id: true, amount: true, currency: true, status: true, dueDate: true },
      }) : null,
      this.prisma.vendorOnboardingApplication.findUnique({
        where: { tenantId },
        select: { bankVerificationStatus: true, contactNumber: canViewOwnerContact, phoneVerifiedAt: canViewOwnerContact },
      }),
      this.prisma.vendorSettlementPolicy.findUnique({
        where: { vendorTenantId: tenantId }, select: { cycleMode: true, weeklyDay: true, active: true, reviewRequired: true },
      }),
      canViewOwnerContact ? this.prisma.user.findFirst({
        where: { tenantId, active: true, role: UserRole.VENDOR, organizationRole: 'OWNER' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { fullName: true },
      }) : null,
      canViewOwnerContact ? this.prisma.vendorProfile.findUnique({
        where: { tenantId }, select: { registrationMobile: true },
      }) : null,
      canReadSuspension && vendor.vendorProfile?.verificationStatus === VendorVerificationStatus.SUSPENDED
        ? this.prisma.auditLog.findFirst({
          where: { tenantId, entityType: 'VendorProfile', action: 'VENDOR_SUSPENDED' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { reason: true },
        }) : null,
      canReadAgreement ? this.prisma.vendorAgreementRecord.findUnique({
        where: { tenantId },
        select: { effectiveFrom: true, renewalDate: true, autoRenews: true, fileAsset: { select: { archivedAt: true } } },
      }) : null,
      canAssignManager ? supplyManagerChoices(this.prisma) : null,
    ]);
    const codes = await publicIdentifierMap(this.prisma, PublicEntity.PRODUCT, products.map(row => row.id));
    const phones = [onboarding?.phoneVerifiedAt ? onboarding.contactNumber : null, profile?.registrationMobile];
    const phone = phones.map(value => value?.trim().replace(/[\s().-]/g, ''))
      .find(value => value && /^\+?\d{7,15}$/.test(value));
    return { ...overview, products: products.map(row => ({ ...row, publicCode: codes.get(row.id) ?? null })),
      payouts, payoutPolicy, bankVerificationStatus: onboarding?.bankVerificationStatus ?? null,
      ...(canViewOwnerContact && { ownerContact: { name: owner?.fullName ?? null, phone: phone ?? null } }),
      ...(canReadSuspension && { suspensionReason: suspension?.reason ?? null }),
      ...(managers && { managerAssignment: { currentId: accountManagerId ?? null, choices: managers } }),
      ...(agreement && { agreement: {
        effectiveFrom: agreement.effectiveFrom, renewalDate: agreement.renewalDate, autoRenews: agreement.autoRenews,
        signedPdfOnFile: Boolean(agreement.fileAsset && !agreement.fileAsset.archivedAt),
      } }),
    };
  }
  // Use the same revision as the product list, including drafts without a published revision.
  private productFilterSource() {
    // Keep the displayed revision in step with listingRevisions. The latest
    // candidate is still used for the review status and may be a rejection.
    return Prisma.sql`
      FROM "Product" p
      JOIN "Tenant" t ON t.id = p."tenantId" AND t.kind = 'VENDOR'
      LEFT JOIN "ProductRevision" current_revision ON current_revision.id = p."currentRevisionId"
      LEFT JOIN LATERAL (
        SELECT r.id, r.status, r."versionNumber" FROM "ProductRevision" r
        WHERE r."productId" = p.id AND r.status IN ('DRAFT', 'UNDER_REVIEW', 'REJECTED')
        ORDER BY r."versionNumber" DESC LIMIT 1
      ) working ON true
      LEFT JOIN LATERAL (
        SELECT r.id FROM "ProductRevision" r
        WHERE r."productId" = p.id AND r.status IN ('DRAFT', 'UNDER_REVIEW')
        ORDER BY r."versionNumber" DESC LIMIT 1
      ) draft_or_review ON working.status = 'REJECTED' AND current_revision.status IS DISTINCT FROM 'PUBLISHED'
      JOIN "ProductRevision" display ON display.id = COALESCE(
        CASE WHEN current_revision.status = 'PUBLISHED' THEN current_revision.id END,
        draft_or_review.id, working.id, current_revision.id)
      WHERE p."deletedAt" IS NULL`;
  }

  async markProductTestData(actor: AuthUser, id: string, isTestData: boolean) {
    return this.prisma.$transaction(async tx => {
      const where = { id, deletedAt: null, tenant: { kind: TenantKind.VENDOR } };
      const product = await tx.product.findFirst({ where, select: { id: true, tenantId: true } });
      if (!product) throw new NotFoundException('Product not found');
      const changed = await tx.product.updateMany({ where: { ...where, isTestData: !isTestData }, data: { isTestData } });
      if (!changed.count) return { id, isTestData };
      await this.audit.write(tx, { actor, tenantId: product.tenantId, action: 'PRODUCT_TEST_DATA_CHANGED',
        entityType: 'Product', entityId: id, beforeState: { isTestData: !isTestData }, afterState: { isTestData },
      });
      const targets = await tx.productChannelMapping.findMany({
        where: { productId: id, status: 'ACTIVE', channel: { active: true } },
        select: { channelId: true, externalProductCode: true },
      });
      const mapped = targets.map(({ channelId, externalProductCode }) => ({ channelId, externalResourceCode: externalProductCode }));
      const event = await this.outbox.enqueue(tx, { tenantId: product.tenantId, eventType: 'PRODUCT_TEST_DATA_CHANGED',
        aggregateType: 'Product', aggregateId: id, payload: { productId: id, targets: mapped },
      });
      if (mapped.length) await appendFeedChanges(tx, event, 'PRODUCT_CHANGED', mapped);
      return { id, isTestData };
    });
  }

  async productFilterOptions(hideTestData = false) {
    const pairs = await this.prisma.$queryRaw<Array<{ city: string | null; category: string | null }>>`
      SELECT DISTINCT display."cityName" AS city, display.category ${this.productFilterSource()}
      ${hideTestData ? Prisma.sql`AND NOT p."isTestData"` : Prisma.empty}`;
    const values = (key: 'city' | 'category') =>
      Array.from(new Set(pairs.flatMap(row => row[key] ? [row[key]] : []))).sort((a, b) => a.localeCompare(b));
    return { cities: values('city'), categories: values('category') };
  }

  async products(query: { search?: string; vendorId?: string; status?: string; tab?: AdminProductTab; type?: string; city?: string; category?: string; hideTestData?: string; page?: number; limit?: number }, includeFeedStatus = false, includeMargin = false, includeBoosts = false) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));
    const search = query.search?.trim();
    const revisionSelect = { ...listingRevisionSelect, channels: true, sourcePayload: true, submittedAt: true, rejectionReason: true };
    const { total, rows, statusCounts } = await this.prisma.$transaction(async tx => {
      const conditions: Prisma.ProductWhereInput[] = [];
      const base: Prisma.ProductWhereInput = { tenant: { kind: TenantKind.VENDOR }, deletedAt: null, tenantId: query.vendorId || undefined,
        isTestData: query.hideTestData === 'true' ? false : undefined };
      if (search) {
        const publicMatches = await tx.publicIdentifier.findMany({ where: { entityType: PublicEntity.PRODUCT, publicCode: { contains: search, mode: 'insensitive' } }, select: { entityId: true } });
        conditions.push({ OR: [
          { productCode: { contains: search, mode: 'insensitive' } },
          { tenant: { name: { contains: search, mode: 'insensitive' } } },
          { tenant: { vendorProfile: { legalBusinessName: { contains: search, mode: 'insensitive' } } } },
          { currentRevision: { productName: { contains: search, mode: 'insensitive' } } },
          { revisions: { some: { productName: { contains: search, mode: 'insensitive' } } } },
          ...(publicMatches.length ? [{ id: { in: publicMatches.map(row => row.entityId) } }] : []),
        ] });
      }
      const legacyNeedsChanges = !query.tab && query.status === 'NEEDS_CHANGES';
      if (query.city || query.category || legacyNeedsChanges) {
        const matching = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT p.id ${this.productFilterSource()}
          ${query.city ? Prisma.sql`AND display."cityName" = ${query.city}` : Prisma.empty}
          ${query.category ? Prisma.sql`AND display.category = ${query.category}` : Prisma.empty}
          ${legacyNeedsChanges ? Prisma.sql`AND p.status IN ('DRAFT', 'LIVE') AND working.status = 'REJECTED'
            AND (current_revision.id IS NULL OR working."versionNumber" >= current_revision."versionNumber")` : Prisma.empty}
        `;
        conditions.push({ id: { in: matching.map(product => product.id) } });
      }
      if (query.type) conditions.push({ currentRevision: { type: query.type as Prisma.EnumProductTypeFilter['equals'] } });
      const all: Prisma.ProductWhereInput = { OR: [
        { status: { in: ['DRAFT', 'LIVE', 'SUSPENDED', 'ARCHIVED'] } },
        { revisions: { some: { status: { in: ['DRAFT', 'UNDER_REVIEW', 'REJECTED'] } } } },
      ] };
      const stepWhere = (status: Prisma.ProductWhereInput) => ({ ...base, AND: [...conditions, status] });
      let counts: Record<AdminProductTab, number> | undefined;
      let where: Prisma.ProductWhereInput;
      if (query.tab) {
        const latest = await tx.$queryRaw<Array<{ id: string; status: ProductRevisionStatus }>>`
          SELECT p.id, working.status ${this.productFilterSource()}
          AND p.status IN ('DRAFT', 'LIVE') AND working.status IN ('UNDER_REVIEW', 'REJECTED')
          AND (current_revision.id IS NULL OR working."versionNumber" >= current_revision."versionNumber")
          ${query.vendorId ? Prisma.sql`AND p."tenantId" = ${query.vendorId}` : Prisma.empty}
          ${query.hideTestData === 'true' ? Prisma.sql`AND NOT p."isTestData"` : Prisma.empty}
        `;
        const filters: Record<AdminProductTab, Prisma.ProductWhereInput> = {
          ALL: all, LIVE: { status: 'LIVE', id: { notIn: latest.map(item => item.id) } },
          IN_QC: { id: { in: latest.filter(item => item.status === 'UNDER_REVIEW').map(item => item.id) } },
          NEEDS_CHANGES: { id: { in: latest.filter(item => item.status === 'REJECTED').map(item => item.id) } },
          PAUSED: { status: 'SUSPENDED' },
        };
        counts = Object.fromEntries(await Promise.all(adminProductTabs.map(async tab =>
          [tab, await tx.product.count({ where: stepWhere(filters[tab]) })] as const))) as Record<AdminProductTab, number>;
        where = stepWhere(filters[query.tab]);
      } else {
        const legacyFilters: Record<string, Prisma.ProductWhereInput> = {
          LIVE: { status: 'LIVE', currentRevision: { status: 'PUBLISHED' } },
          SUSPENDED: { status: 'SUSPENDED' }, ARCHIVED: { status: 'ARCHIVED' },
          UNDER_REVIEW: { status: { not: 'LIVE' }, revisions: { some: { status: 'UNDER_REVIEW' } } },
          CHANGES_PENDING: { status: 'LIVE', revisions: { some: { status: 'UNDER_REVIEW' } } },
          DRAFT: { OR: [{ status: 'DRAFT' }, { revisions: { some: { status: 'DRAFT' } } }] },
        };
        const legacy = query.status && Object.hasOwn(legacyFilters, query.status) ? legacyFilters[query.status] : {};
        where = stepWhere(query.status ? legacy : all);
      }
      const [total, rows] = await Promise.all([
        query.tab && counts ? counts[query.tab] : tx.product.count({ where }),
        tx.product.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit, select: {
          id: true, productCode: true, currency: true, status: true, updatedAt: true, isTestData: true, outlet: { select: { status: true } },
          _count: { select: { bookings: { where: { ...productionBookingWhere, createdAt: { gte: new Date(Date.now() - 30 * 86400000) } } } } },
          tenant: { select: { id: true, name: true, vendorProfile: { select: { legalBusinessName: true, verificationStatus: true, operatingCity: true } } } },
          currentRevision: { select: revisionSelect },
          revisions: { ...listingCandidates, select: revisionSelect },
          variants: { where: { status: { not: 'ARCHIVED' }, archivedAt: null }, select: {
            status: true, revisionId: true, ratePlans: { where: { status: 'ACTIVE' }, select: { id: true } },
          } },
        } }),
      ]);
      return { total, rows, statusCounts: counts };
    }, { isolationLevel: 'RepeatableRead', timeout: 15000 });
    const listings = rows.map(product => {
      const revision = listingRevisions(product).display;
      const sourceAdmin = (revision?.sourcePayload as any)?.admin;
      const selected = revision?.channels?.length ? revision.channels : sourceAdmin?.channels;
      const channels = Array.isArray(selected) ? selected.filter((value): value is string => typeof value === 'string') : [];
      return { product, revision, channels };
    });
    const productPlans = listings.map(({ product, revision }) => ({
      id: product.id,
      previewOnly: product.status !== 'LIVE' || revision?.status !== 'PUBLISHED',
      planIds: product.variants
        .filter(variant => variant.status === 'ACTIVE' && (variant.revisionId === null || variant.revisionId === revision?.id))
        .flatMap(variant => variant.ratePlans.map(plan => plan.id)),
    }));
    const productByPlan = new Map(productPlans.flatMap(product => product.planIds.map(id => [id, product.id] as const)));
    const [productFeeds, publicCodes, quotesByProduct, boosts] = await Promise.all([
      includeFeedStatus ? readProductRegisterFeeds(this.prisma, listings) : null,
      publicIdentifierMap(this.prisma, PublicEntity.PRODUCT, rows.map(product => product.id)),
      this.commercial ? readAdminProductQuotes(this.prisma, this.commercial, productPlans, includeMargin) : null,
      includeBoosts && this.commercial && productByPlan.size ? this.commercial.commissionBoosts([...productByPlan.keys()]) : [],
    ]);
    const boostsByProduct = new Map<string, typeof boosts>();
    for (const boost of boosts) {
      const productId = productByPlan.get(boost.ratePlanId);
      if (!productId) continue;
      const productBoosts = boostsByProduct.get(productId) ?? [];
      productBoosts.push(boost);
      boostsByProduct.set(productId, productBoosts);
    }
    const items = await Promise.all(listings.map(async ({ product, revision, channels }) => {
      const latest = product.revisions[0];
      const workingRevision = latest && (!product.currentRevision || latest.versionNumber >= product.currentRevision.versionNumber) ? latest : product.currentRevision;
      const plans = product.variants.flatMap(variant => variant.ratePlans);
      const priceQuotes = quotesByProduct?.get(product.id) ?? [];
      const singleQuote = priceQuotes.length === 1 ? priceQuotes[0] : null;
      const contentScore = productContentScore(revision).score;
      const feeds = productFeeds?.get(product.id);
      return {
        ...(includeFeedStatus ? { feeds } : {}),
        id: product.id, isTestData: product.isTestData, productCode: product.productCode,
        publicCode: publicCodes.get(product.id) || null, productStatus: product.status,
        workingRevisionId: workingRevision?.id || null, workingRevisionStatus: workingRevision?.status || null,
        workingSubmittedAt: workingRevision?.status === 'UNDER_REVIEW' ? workingRevision.submittedAt ?? workingRevision.updatedAt : null,
        workingRejectionReason: workingRevision?.status === 'REJECTED' ? workingRevision.rejectionReason : null,
        name: revision?.productName || product.productCode, bookings30d: product._count.bookings,
        category: revision?.category || null, type: revision?.type || null, subCategory: revision?.subCategory || null,
        city: revision?.cityName || null,
        destination: [revision?.cityName, revision?.stateName, revision?.countryName].filter(Boolean).join(', '),
        channels, priceQuotes, commissionBoosts: boostsByProduct.get(product.id) ?? [], sellPrice: singleQuote?.amount ?? null, sellCurrency: singleQuote?.currency ?? product.currency,
        netMargin: singleQuote?.marginPercent ?? null, contentScore,
        vendorCity: product.tenant.vendorProfile?.operatingCity ?? null,
        vendor: {
          id: product.tenant.id, name: product.tenant.vendorProfile?.legalBusinessName || product.tenant.name,
          verificationStatus: product.tenant.vendorProfile?.verificationStatus || null,
        },
        optionCount: product.variants.length, ratePlanCount: plans.length, updatedAt: product.updatedAt,
        distribution: this.distributionReadiness ? await this.distributionReadiness.evaluate(product.id) : null,
      };
    }));
    return { items, ...(statusCounts && { statusCounts }), pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
  }
  async globalLookup(query: string, canManageUsers = false, actor?: AuthUser) {
    const term = query?.trim();
    if (!term) return { items: [] };
    const staff = actor?.role === UserRole.ADMIN && actor.staffRole ? actor : null;
    const canReadVendor = !staff || hasPermission(staff, 'admin.vendor.directory') && staff.staffRole !== 'QC';
    const canReadBooking = !staff || hasPermission(staff, 'admin.booking.read');
    const entityTypes = staff ? [
      ...(canReadVendor ? [PublicEntity.VENDOR] : []),
      ...(hasPermission(staff, 'document.view') ? [PublicEntity.VENDOR_DOCUMENT] : []),
      ...(canReadBooking ? [PublicEntity.BOOKING] : []),
      ...(hasPermission(staff, 'admin.agent.directory') ? [PublicEntity.AGENT] : []),
      ...(hasPermission(staff, 'product.view') ? [PublicEntity.PRODUCT, PublicEntity.VARIANT, PublicEntity.RATE_PLAN] : []),
      ...(['SUPPLY', 'QC', 'REVENUE'].includes(staff.staffRole || '') ? [PublicEntity.MASTER_PRODUCT, PublicEntity.MASTER_OPTION, PublicEntity.SELECTION_RULE_SET] : []),
      ...(hasPermission(staff, 'commercial.internal.view') ? [PublicEntity.COMMERCIAL_RULE] : []),
      ...(hasPermission(staff, 'distribution.view') ? [PublicEntity.DISTRIBUTION_CHANNEL] : []),
      ...(hasPermission(staff, 'refund.view') ? [PublicEntity.REFUND] : []),
      ...(hasPermission(staff, 'agent.governance.view') ? [PublicEntity.WALLET_LEDGER] : []),
      ...(hasPermission(staff, 'payout.view') ? [PublicEntity.PAYOUT] : []),
      ...(hasPermission(staff, 'settlement.view') ? [PublicEntity.SETTLEMENT_BATCH, PublicEntity.COMMISSION_INVOICE] : []),
      ...(hasPermission(staff, 'audit.view') ? [PublicEntity.AUDIT_EVENT] : []),
      ...(['REVENUE', 'AGENT_MANAGER'].includes(staff.staffRole || '') ? [PublicEntity.PLATFORM_COUPON] : []),
    ] : undefined;
    const identifiers = await this.prisma.publicIdentifier.findMany({
      where: { publicCode: { contains: term, mode: 'insensitive' }, ...(entityTypes && { entityType: { in: entityTypes } }) },
      orderBy: { publicCode: 'asc' }, take: 25,
    });
    const items = await Promise.all(identifiers.map(async (identifier: any) => {
      const { entityType, entityId, publicCode } = identifier;
      let title = publicCode; let detail = entityType; let page: string | null = null;
      let productId: string | undefined;
      let bookingId: string | undefined;
      let walletAgency: string | undefined;
      switch (entityType) {
        case PublicEntity.VENDOR: {
          const row = await this.prisma.tenant.findUnique({ where: { id: entityId }, select: { name: true, vendorProfile: { select: { legalBusinessName: true, operatingCity: true } } } });
          if (!row) return null; title = row.vendorProfile?.legalBusinessName || row.name; detail = [publicCode, row.vendorProfile?.operatingCity].filter(Boolean).join(' · '); page = 'vendors'; break;
        }
        case PublicEntity.VENDOR_DOCUMENT: {
          const row = await this.prisma.vendorDocument.findUnique({ where: { id: entityId }, select: { type: true, currentStatus: true, tenant: { select: { name: true, vendorProfile: { select: { legalBusinessName: true } } } } } });
          if (!row) return null; title = `${row.tenant.vendorProfile?.legalBusinessName || row.tenant.name} · ${row.type.replaceAll('_', ' ')}`; detail = `${publicCode} · ${row.currentStatus.replaceAll('_', ' ')}`; page = 'vendors'; break;
        }
        case PublicEntity.AGENT: {
          const row = await this.prisma.tenant.findUnique({ where: { id: entityId }, select: { name: true, agentProfile: { select: { legalBusinessName: true } } } });
          if (!row) return null; title = row.agentProfile?.legalBusinessName || row.name; detail = publicCode; page = 'agents'; break;
        }
        case PublicEntity.PRODUCT: {
          const row = await this.prisma.product.findUnique({ where: { id: entityId }, select: { productCode: true, currentRevision: { select: { productName: true, cityName: true, stateName: true } } } });
          if (!row) return null; title = row.currentRevision?.productName || row.productCode; detail = [publicCode, row.productCode, row.currentRevision?.cityName, row.currentRevision?.stateName].filter(Boolean).join(' · '); page = 'products'; break;
        }
        case PublicEntity.VARIANT: {
          const row = await this.prisma.productVariant.findUnique({ where: { id: entityId }, select: { name: true, product: { select: { id: true, currentRevision: { select: { productName: true } } } } } });
          if (!row) return null; title = row.name || row.product.currentRevision?.productName || publicCode; detail = publicCode; page = 'products'; productId = row.product.id; break;
        }
        case PublicEntity.RATE_PLAN: {
          const row = await this.prisma.ratePlan.findUnique({ where: { id: entityId }, select: { name: true, variant: { select: { product: { select: { id: true, currentRevision: { select: { productName: true } } } } } } } });
          if (!row) return null; title = row.name || row.variant.product.currentRevision?.productName || publicCode; detail = publicCode; page = 'products'; productId = row.variant.product.id; break;
        }
        case PublicEntity.MASTER_PRODUCT: {
          const row = await this.prisma.experienceMaster.findUnique({ where: { id: entityId }, select: { canonicalName: true, cityName: true } });
          if (!row) return null; title = row.canonicalName; detail = [publicCode, row.cityName].filter(Boolean).join(' · '); page = 'matching'; break;
        }
        case PublicEntity.MASTER_OPTION: {
          const row = await this.prisma.experienceMasterOption.findUnique({ where: { id: entityId }, select: { name: true, experienceMaster: { select: { canonicalName: true } } } });
          if (!row) return null; title = row.name; detail = [publicCode, row.experienceMaster.canonicalName].filter(Boolean).join(' · '); page = 'matching'; break;
        }
        case PublicEntity.DISTRIBUTION_CHANNEL: {
          const row = await this.prisma.distributionChannel.findUnique({ where: { id: entityId }, select: { code: true, name: true, type: true, active: true } });
          if (!row) return null; title = row.name; detail = [publicCode, row.code, row.type, row.active ? 'Active' : 'Inactive'].join(' · '); page = 'distribution'; break;
        }
        case PublicEntity.BOOKING: {
          const row: any = await this.prisma.booking.findUnique({ where: { id: entityId }, select: { serviceDate: true, status: true, channel: true, product: { select: { currentRevision: { select: { productName: true } } } } } });
          if (!row) return null; title = row.product?.currentRevision?.productName || 'Booking'; detail = [publicCode, row.channel, row.status, new Date(row.serviceDate).toLocaleDateString('en-CA')].filter(Boolean).join(' · '); page = 'bookings'; break;
        }
        case PublicEntity.REFUND: {
          const row = await this.prisma.refund.findUnique({ where: { id: entityId }, select: { status: true, amount: true, currency: true, bookingId: true } });
          if (!row) return null; title = `Refund · ${Number(row.amount).toLocaleString()} ${row.currency}`; detail = `${publicCode} · ${row.status}`; page = 'refunds'; bookingId = row.bookingId; break;
        }
        case PublicEntity.WALLET_LEDGER: {
          const row = await this.prisma.agentWalletLedger.findUnique({ where: { id: entityId }, select: { entryType: true, amount: true, agentTenantId: true, agentTenant: { select: { name: true } } } });
          if (!row) return null; title = `${row.agentTenant.name} · ${row.entryType.replaceAll('_', ' ')}`; detail = `${publicCode} · ${Number(row.amount).toLocaleString()}`; page = 'settlements'; walletAgency = row.agentTenantId; break;
        }
        case PublicEntity.PAYOUT: {
          const row: any = await this.prisma.payout.findUnique({ where: { id: entityId }, select: { status: true, amount: true, currency: true } });
          if (!row) return null; title = `Vendor payout · ${Number(row.amount).toLocaleString()} ${row.currency}`; detail = `${publicCode} · ${row.status}`; page = 'settlements'; break;
        }
        case PublicEntity.SETTLEMENT_BATCH: {
          const row: any = await this.prisma.settlementBatch.findUnique({ where: { id: entityId }, select: { status: true, netPayable: true, currency: true } });
          if (!row) return null; title = `Payout batch · ${Number(row.netPayable).toLocaleString()} ${row.currency}`; detail = `${publicCode} · ${row.status}`; page = 'settlements'; break;
        }
        case PublicEntity.COMMERCIAL_RULE: {
          const row = await this.prisma.commercialRule.findUnique({ where: { id: entityId }, select: { name: true } });
          if (!row) return null; title = row.name; detail = publicCode; page = 'commercial'; break;
        }
        case PublicEntity.SELECTION_RULE_SET: {
          const row = await this.prisma.experienceSelectionRuleSet.findUnique({ where: { id: entityId }, select: { scope: true, status: true } });
          if (!row) return null; title = `${row.scope} supplier selection rules`; detail = `${publicCode} · ${row.status}`; page = 'matching'; break;
        }
        case PublicEntity.PROMOTION: {
          const row = await this.prisma.promotion.findUnique({ where: { id: entityId }, select: { name: true } });
          if (!row) return null; title = row.name; detail = publicCode; page = 'promotions'; break;
        }
        case PublicEntity.PLATFORM_COUPON: {
          const row = await this.prisma.platformCoupon.findUnique({ where: { id: entityId }, select: { code: true, name: true, status: true } });
          if (!row) return null; title = row.name; detail = `${publicCode} · ${row.code} · ${row.status}`; page = 'promotions'; break;
        }
        case PublicEntity.COMMISSION_INVOICE: {
          const row = await this.prisma.commissionInvoice.findUnique({ where: { id: entityId }, select: { invoiceNumber: true, vendorLegalName: true, status: true, totalAmount: true, currency: true } });
          if (!row) return null; title = `Commission invoice · ${row.vendorLegalName}`; detail = `${publicCode} · ${row.status} · ${Number(row.totalAmount).toLocaleString()} ${row.currency}`; page = 'settlements'; break;
        }
        case PublicEntity.APPROVAL: {
          const [type] = entityId.split(':'); title = `${type || 'Pending'} approval`; detail = publicCode; page = 'approvals'; break;
        }
        case PublicEntity.AUDIT_EVENT: {
          const row = await this.prisma.auditLog.findUnique({ where: { id: entityId }, select: { action: true, entityType: true, createdAt: true } });
          if (!row) return null; title = row.action; detail = `${publicCode} · ${row.entityType} · ${row.createdAt.toISOString()}`; page = 'audit'; break;
        }
        case PublicEntity.USER: {
          if (!canManageUsers) return null;
          const row = await this.prisma.user.findUnique({ where: { id: entityId }, select: { fullName: true, email: true, role: true } });
          if (!row) return null; title = row.fullName; detail = `${publicCode} · ${row.email} · ${row.role}`; page = 'users'; break;
        }
        default: return null;
      }
      return { id: entityId, entityType, publicCode, title, detail, page,
        ...(productId && { productId }), ...(bookingId && { bookingId }), ...(walletAgency && { walletAgency }) };
    }));
    const [vendorShortCodes, voucherVersions] = await Promise.all([
      canReadVendor ? this.prisma.vendorProfile.findMany({
        where: { voucherShortCode: { contains: term, mode: 'insensitive' } },
        select: { tenantId: true, voucherShortCode: true, legalBusinessName: true, operatingCity: true, tenant: { select: { name: true } } },
        take: 25,
      }) : [],
      canReadBooking ? this.prisma.voucherVersion.findMany({
        where: { voucherCode: { contains: term, mode: 'insensitive' } },
        select: { id: true, voucherCode: true, status: true, booking: { select: { id: true, bookingCode: true, customerName: true } } },
        take: 25,
      }) : [],
    ]);
    const extraItems = [
      ...vendorShortCodes.map((row: any) => ({
        id: row.tenantId,
        entityType: 'VENDOR_SHORT_CODE',
        publicCode: row.voucherShortCode,
        title: row.legalBusinessName || row.tenant.name,
        detail: [row.voucherShortCode, row.operatingCity].filter(Boolean).join(' · '),
        page: 'vendors',
      })),
      ...voucherVersions.map((row: any) => ({
        id: row.booking.id,
        entityType: 'VOUCHER',
        publicCode: row.voucherCode,
        title: row.booking.customerName || row.booking.bookingCode || 'Booking voucher',
        detail: `${row.voucherCode} · ${row.status.replaceAll('_', ' ')} · ${row.booking.bookingCode}`,
        page: 'bookings',
      })),
    ];
    const validItems = items.filter((item): item is NonNullable<typeof item> => item !== null);
    const resolved = [...validItems, ...extraItems];
    const unique = new Map<string, (typeof resolved)[number]>();
    for (const item of resolved) unique.set(`${item.entityType}:${item.id}`, item);
    return { items: [...unique.values()].slice(0, 25) };
  }
  async deactivateProduct(actor: AuthUser, productId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`);
      const product = await tx.product.findFirst({ where: { id: productId, tenant: { kind: TenantKind.VENDOR } }, select: { id: true, tenantId: true, status: true, currentRevisionId: true } });
      if (!product) throw new NotFoundException('Product not found');
      if (product.status !== ProductStatus.LIVE) throw new ConflictException(`Only LIVE products can be deactivated; current status is ${product.status}`);
      const updated = await tx.product.update({ where: { id: productId }, data: { status: ProductStatus.SUSPENDED } });
      await this.audit.write(tx, { actor, tenantId: product.tenantId, action: 'PRODUCT_DEACTIVATED', entityType: 'Product', entityId: productId, beforeState: { status: product.status, currentRevisionId: product.currentRevisionId }, afterState: { status: updated.status, currentRevisionId: updated.currentRevisionId } });
      await this.outbox.enqueue(tx, { tenantId: product.tenantId, eventType: 'PRODUCT_DEACTIVATED', aggregateType: 'Product', aggregateId: productId, payload: { previousStatus: product.status, status: updated.status } });
      return updated;
    });
  }
  async archiveProduct(actor: AuthUser, productId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`);
      const product = await tx.product.findFirst({ where: { id: productId, tenant: { kind: TenantKind.VENDOR } }, select: { id: true, tenantId: true, status: true, currentRevisionId: true } });
      if (!product) throw new NotFoundException('Product not found');
      if (product.status !== ProductStatus.LIVE) throw new ConflictException(`Only LIVE products can be archived; current status is ${product.status}`);
      const updated = await tx.product.update({ where: { id: productId }, data: { status: ProductStatus.ARCHIVED } });
      await this.audit.write(tx, { actor, tenantId: product.tenantId, action: 'PRODUCT_ARCHIVED', entityType: 'Product', entityId: productId, beforeState: { status: product.status, currentRevisionId: product.currentRevisionId }, afterState: { status: updated.status, currentRevisionId: updated.currentRevisionId } });
      await this.outbox.enqueue(tx, { tenantId: product.tenantId, eventType: 'PRODUCT_ARCHIVED', aggregateType: 'Product', aggregateId: productId, payload: { previousStatus: product.status, status: updated.status } });
      return updated;
    });
  }
  async vendor(tenantId: string) {
    const asOf = new Date();
    const vendor = await this.prisma.tenant.findFirst({ where: { id: tenantId, kind: TenantKind.VENDOR }, include: {
      ...documentsInclude, vendorProfile: { select: profileSelect },
      vendorCommercialChangeRequests: { where: { OR: [{ status: VendorCommercialChangeStatus.PENDING }, scheduledVendorCommercialWhere] },
        include: { createdBy: { select: { id: true, fullName: true, email: true } } }, orderBy: { createdAt: 'desc' } },
      users: { select: { id: true, email: true, fullName: true, active: true, role: true, organizationRole: true, mustChangePassword: true } },
      products: { where: { deletedAt: null }, include: { currentRevision: true, variants: {
        where: { status: { not: 'ARCHIVED' }, archivedAt: null }, include: { ratePlans: {
          where: { status: 'ACTIVE' }, include: { commercialVersions: {
            where: { status: 'ACTIVE', effectiveFrom: { lte: asOf }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: asOf } }] },
            orderBy: { versionNumber: 'desc' }, take: 1,
          } },
        } },
      } }, orderBy: { updatedAt: 'desc' } },
      _count: { select: { vendorBookings: true, payouts: true } },
    } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    const from = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const bookings = await this.prisma.booking.findMany({ where: { ...productionBookingWhere, vendorTenantId: tenantId, createdAt: { gte: from } }, select: { id: true, status: true, bookingMode: true, confirmedAt: true, amount: true, cancellation: { select: { initiator: true } } } });
    const versions = vendor.products.flatMap((product: any) => product.variants.flatMap((variant: any) => variant.ratePlans.flatMap((plan: any) => plan.commercialVersions || [])));
    const metrics = summarizeVendorMetrics(bookings);
    const ratePlanTerms = versions.length ? summarizeVendorCommercialTerms(versions, {
      supplierModel: vendor.vendorProfile?.defaultSupplierModel,
      supplierCommissionPercent: vendor.vendorProfile?.defaultSupplierCommissionPercent == null ? null : Number(vendor.vendorProfile.defaultSupplierCommissionPercent),
    }) : null;
    const due = vendor.vendorCommercialChangeRequests?.find(change => change.status === 'APPROVED' && change.effectiveAt && change.effectiveAt <= asOf);
    const defaultCommission = due ? due.proposedCommissionPercent : vendor.vendorProfile?.defaultSupplierCommissionPercent;
    const commercialTerms = {
      model: due ? due.proposedSupplierModel : vendor.vendorProfile?.defaultSupplierModel ?? null,
      commissionPercent: defaultCommission == null ? null : Number(defaultCommission),
      source: 'vendor onboarding defaults',
    };
    const vendorUsers = vendor.users || [];
    const [vendorPublicCode, productCodes, userCodes, documentCodes] = await Promise.all([
      publicIdentifier(this.prisma, PublicEntity.VENDOR, vendor.id),
      publicIdentifierMap(this.prisma, PublicEntity.PRODUCT, vendor.products.map((product: any) => product.id)),
      publicIdentifierMap(this.prisma, PublicEntity.USER, vendorUsers.map((user: any) => user.id)),
      publicIdentifierMap(this.prisma, PublicEntity.VENDOR_DOCUMENT, (vendor.vendorDocuments || []).map((document: any) => document.id)),
    ]);
    vendor.users = vendorUsers.map((user: any) => ({ ...user, publicCode: userCodes.get(user.id) || null }));
    vendor.vendorDocuments = (vendor.vendorDocuments || []).map((document: any) => ({ ...document, publicCode: documentCodes.get(document.id) || null }));
    const enriched = !this.distributionReadiness ? vendor.products.map((product: any) => ({ ...product, publicCode: productCodes.get(product.id) || null })) : await Promise.all(vendor.products.map(async (product: any) => ({ ...product, publicCode: productCodes.get(product.id) || null, distribution: await this.distributionReadiness!.evaluate(product.id) })));
    return {
      ...vendor,
      publicCode: vendorPublicCode,
      invitationPending: vendorUsers.some(user => user.role === 'VENDOR' && user.organizationRole === 'OWNER' && user.active && user.mustChangePassword),
      products: enriched,
      metrics,
      commercialTerms,
      ratePlanTerms,
    };
  }
  async vendorCommercialReview(actor: AuthUser, tenantId: string) {
    const profile = await this.prisma.vendorProfile.findFirst({
      where: { tenantId, tenant: { kind: TenantKind.VENDOR } },
      select: {
        defaultSupplierModel: true, defaultSupplierCommissionPercent: true, accountManagerId: true, accountManagerName: true,
        accountManager: { select: { fullName: true } },
        verificationStatus: true, tenant: { select: initialVendorReviewSelect },
      },
    });
    if (!profile) throw new NotFoundException('Vendor profile not found.');
    const canPropose = canProposeVendorCommercial(actor);
    const canAssignManager = canAssignSupplyManager(actor);
    const initialReview = isInitialVendorReview(profile.verificationStatus, profile.tenant);
    const [payout, change, managers, unapprovedCommission] = await Promise.all([
      this.prisma.vendorSettlementPolicy.findUnique({ where: { vendorTenantId: tenantId }, select: {
        cycleMode: true, weeklyDay: true, eligibilityTrigger: true, settlementDelayDays: true,
        active: true, reviewRequired: true, version: true,
      } }),
      this.prisma.vendorCommercialChangeRequest.findFirst({
        where: { tenantId, OR: [{ status: VendorCommercialChangeStatus.PENDING }, scheduledVendorCommercialWhere] },
        select: { ...pendingVendorCommercialSelect, id: true, status: true, effectiveAt: true },
      }),
      canAssignManager ? supplyManagerChoices(this.prisma) : [],
      initialReview && hasUnapprovedInitialCommission(this.prisma, tenantId, profile.defaultSupplierModel, profile.defaultSupplierCommissionPercent),
    ]);
    const pending = change?.status === VendorCommercialChangeStatus.PENDING ? change : null;
    const scheduled = change?.status === VendorCommercialChangeStatus.APPROVED ? change : null;
    const due = scheduled?.effectiveAt != null && scheduled.effectiveAt <= new Date();
    return {
      supplierModel: due ? scheduled.proposedSupplierModel : profile.defaultSupplierModel,
      commissionPercent: due ? scheduled.proposedCommissionPercent : profile.defaultSupplierCommissionPercent,
      managerId: profile.accountManagerId, managerName: profile.accountManager?.fullName || profile.accountManagerName,
      managers, payout, canPropose, canAssignManager, canEditPayout: hasPermission(actor, 'settlement.policy.manage'),
      initialCommissionReview: initialReview ? { limit: initialCommissionReviewLimit, unapprovedCommission } : null,
      canSchedule: profile.verificationStatus === VendorVerificationStatus.VERIFIED,
      scheduled: due ? null : scheduled,
      pending: pending && {
        ...pending, reviewer: vendorCommercialReviewNeedsSuperAdmin(profile.defaultSupplierCommissionPercent, pending, initialReview)
          ? 'SUPER_ADMIN' : 'REVENUE',
      },
    };
  }

  async setVendorAccountManager(actor: AuthUser, tenantId: string, input: VendorAccountManagerDto) {
    if (!canAssignSupplyManager(actor))
      throw new ForbiddenException('Only Supply can assign a vendor account manager.');
    return this.prisma.$transaction(async tx => {
      const profile = await tx.vendorProfile.findFirst({
        where: { tenantId, tenant: { kind: TenantKind.VENDOR } },
        select: { id: true, accountManagerName: true, accountManagerId: true },
      });
      if (!profile) throw new NotFoundException('Vendor profile not found.');
      const conflict = 'The Supply manager changed. Review the current assignment and try again.';
      if (profile.accountManagerId !== input.expectedManagerId) throw new ConflictException(conflict);
      const manager = input.managerId === null ? null : await tx.user.findFirst({
        where: { id: input.managerId, ...activeSupplyManager },
        select: { fullName: true },
      });
      if (input.managerId !== null && !manager) throw new BadRequestException('Select an active Supply manager.');
      const data = { accountManagerId: input.managerId, accountManagerName: manager?.fullName ?? null };
      if (profile.accountManagerId !== data.accountManagerId || profile.accountManagerName !== data.accountManagerName) {
        const saved = await tx.vendorProfile.updateMany({ where: {
          id: profile.id, accountManagerId: profile.accountManagerId, accountManagerName: profile.accountManagerName,
        }, data });
        if (saved.count !== 1) throw new ConflictException(conflict);
        await this.audit.write(tx, { actor, tenantId, action: 'VENDOR_ACCOUNT_MANAGER_UPDATED', entityType: 'VendorProfile',
          entityId: profile.id, beforeState: profile, afterState: data });
      }
      return data;
    });
  }

  async requestVendorCommercialChange(actor: AuthUser, tenantId: string, input: { supplierModel: string; commissionPercent?: number; reason: string; effectiveOn?: string }) {
    if (!canProposeVendorCommercial(actor))
      throw new ForbiddenException('Only Supply can propose a vendor commercial change.');
    const model = input.supplierModel as SupplierCommercialModel;
    const commissionPercent = model === SupplierCommercialModel.COMMISSIONABLE ? Number(input.commissionPercent) : null;
    if (model !== SupplierCommercialModel.NET_RATE && model !== SupplierCommercialModel.COMMISSIONABLE) throw new ConflictException('Only net-rate and commission-on-sell-price models are supported');
    if (model === SupplierCommercialModel.COMMISSIONABLE && (!Number.isFinite(commissionPercent) || commissionPercent! < 0 || commissionPercent! > 100)) throw new ConflictException('Commission must be between 0 and 100 percent');
    if (!input.reason?.trim()) throw new ConflictException('A reason is required for a commercial change request');
    const effectiveAt = vendorCommercialEffectiveAt(input.effectiveOn);
    const vendor = await this.prisma.tenant.findFirst({ where: { id: tenantId, kind: TenantKind.VENDOR }, select: { id: true } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    return this.prisma.$transaction(async (tx) => {
      await applyDueVendorCommercialChange(tx, tenantId, this.audit, this.outbox);
      const pending = await tx.vendorCommercialChangeRequest.findFirst({
        where: { tenantId, OR: [{ status: VendorCommercialChangeStatus.PENDING }, scheduledVendorCommercialWhere] },
        select: { status: true },
      });
      if (pending) throw new ConflictException(pending.status === VendorCommercialChangeStatus.PENDING
        ? 'A vendor commercial change is already awaiting review' : 'A vendor commercial change is already scheduled');
      const profile = await tx.vendorProfile.findUnique({ where: { tenantId }, select: {
        id: true, verificationStatus: true, defaultSupplierModel: true, defaultSupplierCommissionPercent: true,
        tenant: { select: initialVendorReviewSelect },
      } });
      if (effectiveAt && profile?.verificationStatus !== VendorVerificationStatus.VERIFIED) {
        throw new ConflictException('Approve the vendor before scheduling commercial terms.');
      }
      if (profile && isInitialVendorReview(profile.verificationStatus, profile.tenant) && !needsInitialCommissionReview(model, commissionPercent)) {
        await tx.vendorProfile.update({ where: { tenantId }, data: { defaultSupplierModel: model, defaultSupplierCommissionPercent: commissionPercent } });
        const action = 'VENDOR_ONBOARDING_COMMERCIAL_TERMS_SAVED';
        const terms = { supplierModel: model, commissionPercent };
        await this.audit.write(tx, { actor, tenantId, action, entityType: 'VendorProfile', entityId: profile.id, reason: input.reason.trim(),
          beforeState: { supplierModel: profile.defaultSupplierModel, commissionPercent: profile.defaultSupplierCommissionPercent },
          afterState: terms });
        await this.outbox.enqueue(tx, { tenantId, eventType: action, aggregateType: 'VendorProfile', aggregateId: profile.id, payload: terms });
        return { status: 'SAVED_FOR_ONBOARDING' as const, ...terms };
      }
      const request = await tx.vendorCommercialChangeRequest.create({ data: { tenantId, proposedSupplierModel: model, proposedCommissionPercent: commissionPercent, requestReason: input.reason.trim(), createdById: actor.sub, effectiveAt } });
      const terms = { supplierModel: model, commissionPercent, effectiveAt: effectiveAt?.toISOString() ?? null };
      await this.audit.write(tx, { actor, tenantId, action: 'VENDOR_COMMERCIAL_CHANGE_REQUESTED', entityType: 'VendorCommercialChangeRequest', entityId: request.id, reason: input.reason.trim(), afterState: terms });
      await this.outbox.enqueue(tx, { tenantId, eventType: 'VENDOR_COMMERCIAL_CHANGE_REQUESTED', aggregateType: 'VendorCommercialChangeRequest', aggregateId: request.id, payload: { ...terms, createdById: actor.sub } });
      return request;
    });
  }

  async reviewVendorCommercialChange(actor: AuthUser, tenantId: string, requestId: string, decision: 'APPROVED' | 'REJECTED', reason?: string) {
    if (decision === 'REJECTED' && !reason?.trim()) throw new ConflictException('A reason is required to reject a commercial change');
    return this.prisma.$transaction(async (tx) => {
      await lockVendorReview(tx, tenantId);
      const request = await tx.vendorCommercialChangeRequest.findFirst({ where: { id: requestId, tenantId, status: VendorCommercialChangeStatus.PENDING } });
      if (!request) throw new NotFoundException('Pending vendor commercial change not found');
      const profile = await tx.vendorProfile.findUniqueOrThrow({ where: { tenantId }, select: {
        defaultSupplierCommissionPercent: true, verificationStatus: true, tenant: { select: initialVendorReviewSelect },
      } });
      const initialReview = isInitialVendorReview(profile.verificationStatus, profile.tenant);
      requireApprovalReviewer(actor, 'VENDOR_COMMERCIAL', vendorCommercialReviewNeedsSuperAdmin(profile.defaultSupplierCommissionPercent, request, initialReview));
      if (request.createdById === actor.sub) throw new ConflictException('A different Admin must review this commercial change');
      const now = new Date();
      const appliesNow = decision === 'APPROVED' && (!request.effectiveAt || request.effectiveAt <= now);
      if (appliesNow) await tx.vendorProfile.update({ where: { tenantId }, data: { defaultSupplierModel: request.proposedSupplierModel, defaultSupplierCommissionPercent: request.proposedCommissionPercent } });
      const updated = await tx.vendorCommercialChangeRequest.update({ where: { id: requestId }, data: {
        status: decision, reviewedById: actor.sub, reviewedAt: now, reviewReason: reason?.trim() || null, appliedAt: appliesNow ? now : null,
      } });
      const event = `VENDOR_COMMERCIAL_CHANGE_${decision}`;
      const terms = { supplierModel: request.proposedSupplierModel, commissionPercent: request.proposedCommissionPercent?.toString() ?? null,
        effectiveAt: request.effectiveAt?.toISOString() ?? null, appliedAt: appliesNow ? now.toISOString() : null };
      await this.audit.write(tx, { actor, tenantId, action: event, entityType: 'VendorCommercialChangeRequest', entityId: requestId,
        reason: reason?.trim() || request.requestReason, beforeState: { status: request.status }, afterState: { status: updated.status, ...terms } });
      await this.outbox.enqueue(tx, { tenantId, eventType: event, aggregateType: 'VendorCommercialChangeRequest', aggregateId: requestId, payload: terms });
      return updated;
    });
  }

  @Cron('35 * * * * *', { name: 'scheduled-vendor-commercial-terms', waitForCompletion: true })
  async applyScheduledVendorCommercialChanges(now = new Date()) {
    const due = await this.prisma.vendorCommercialChangeRequest.findMany({
      where: dueVendorCommercialWhere(now), orderBy: { effectiveAt: 'asc' }, take: 100, select: { tenantId: true },
    });
    for (const { tenantId } of due) {
      try {
        await this.prisma.$transaction(tx => applyDueVendorCommercialChange(tx, tenantId, this.audit, this.outbox, now));
      } catch (error) {
        this.logger.error(`Unable to apply the scheduled commercial change for vendor ${tenantId}`, error instanceof Error ? error.stack : undefined);
      }
    }
  }

  async verification(actor: AuthUser, tenantId: string, status: VendorVerificationStatus, reason?: string, expectedStatus?: VendorVerificationStatus) {
    if (status !== VendorVerificationStatus.VERIFIED && status !== VendorVerificationStatus.SUSPENDED && status !== VendorVerificationStatus.PENDING) throw new ConflictException('Only PENDING, VERIFIED or SUSPENDED vendor verification actions are allowed');
    if (status === VendorVerificationStatus.SUSPENDED && (reason?.trim().length ?? 0) < 5) throw new ConflictException('Enter at least five characters for the suspension reason');
    await this.prisma.$transaction(async (tx) => {
      if (status === VendorVerificationStatus.VERIFIED) await lockVendorReview(tx, tenantId);
      const before = await tx.vendorProfile.findUnique({ where: { tenantId }, select: { id: true, verificationStatus: true } });
      if (!before) throw new NotFoundException('Vendor profile not found');
      if (status === VendorVerificationStatus.PENDING && before.verificationStatus !== VendorVerificationStatus.VERIFIED)
        throw new ConflictException('Only a verified vendor can be returned to pending verification');
      if (status === before.verificationStatus) return;
      if (expectedStatus && before.verificationStatus !== expectedStatus) throw new ConflictException('Vendor verification changed. Reload the vendor and try again.');
      if (status === VendorVerificationStatus.VERIFIED) await assertVendorOnboardingDocumentsApproved(tx, tenantId,
        before.verificationStatus === VendorVerificationStatus.SUSPENDED ? 'reactivate' : 'review');
      // Onboarding decisions update the application before the profile. Use the same order.
      const app = status === VendorVerificationStatus.PENDING ? await tx.vendorOnboardingApplication.findFirst({
        where: { tenantId, status: VendorOnboardingStatus.APPROVED }, select: { id: true, status: true },
      }) : null;
      const reviewReason = reason?.trim() || 'Admin requested reverification';
      const reopened = app ? await tx.vendorOnboardingApplication.updateMany({
        where: { id: app.id, status: app.status },
        data: { status: VendorOnboardingStatus.CHANGES_REQUESTED, reviewedAt: new Date(), reviewedById: actor.sub, reviewReason },
      }) : null;
      const changed = await tx.vendorProfile.updateMany({
        where: { id: before.id, verificationStatus: before.verificationStatus }, data: { verificationStatus: status },
      });
      if (changed.count !== 1) throw new ConflictException('Vendor verification changed. Reload the vendor and try again.');
      const action = status === VendorVerificationStatus.VERIFIED ? 'VENDOR_VERIFIED' : status === VendorVerificationStatus.SUSPENDED ? 'VENDOR_SUSPENDED' : 'VENDOR_UNVERIFIED';
      await this.audit.write(tx, { actor, tenantId, action, entityType: 'VendorProfile', entityId: before.id, reason, beforeState: before, afterState: { verificationStatus: status } });
      await this.outbox.enqueue(tx, { tenantId, eventType: action, aggregateType: 'VendorProfile', aggregateId: before.id, payload: { status, reason: reason?.trim() || null } });
      if (status === VendorVerificationStatus.VERIFIED || before.verificationStatus === VendorVerificationStatus.VERIFIED) {
        await refreshVendorProductFeeds(tx, this.outbox, tenantId);
      }
      if (app && reopened?.count) {
        await this.audit.write(tx, { actor, tenantId, action: 'VENDOR_ONBOARDING_CHANGES_REQUESTED', entityType: 'VendorOnboardingApplication', entityId: app.id, reason: reviewReason, beforeState: { status: app.status }, afterState: { status: VendorOnboardingStatus.CHANGES_REQUESTED } });
        await this.outbox.enqueue(tx, { tenantId, eventType: 'VENDOR_ONBOARDING_CHANGES_REQUESTED', aggregateType: 'VendorOnboardingApplication', aggregateId: app.id, payload: { status: VendorOnboardingStatus.CHANGES_REQUESTED, reason: reviewReason } });
      }
    }, { timeout: 30000 });
    return this.vendor(tenantId);
  }
  async document(actor: AuthUser, tenantId: string, versionId: string, status: DocumentReviewStatus, reason?: string) {
    if (!new Set<DocumentReviewStatus>([DocumentReviewStatus.VERIFIED, DocumentReviewStatus.REJECTED, DocumentReviewStatus.EXPIRED]).has(status)) throw new ConflictException('Invalid document review status');
    if (new Set<DocumentReviewStatus>([DocumentReviewStatus.REJECTED, DocumentReviewStatus.EXPIRED]).has(status) && !reason?.trim()) throw new ConflictException('A reason is required for a negative document decision');
    const requestCorrections = await this.prisma.$transaction(async (tx) => {
      const version = await tx.vendorDocumentVersion.findFirst({
        where: { id: versionId, vendorDocument: { tenantId } },
        include: { vendorDocument: { include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } } } },
      });
      if (!version) throw new NotFoundException('Document version not found');
      const latest = version.vendorDocument.versions[0];
      if (!latest || latest.id !== versionId || version.versionNumber !== latest.versionNumber) throw new ConflictException('Only the latest document version can be reviewed');
      if (version.status !== DocumentReviewStatus.PENDING) throw new ConflictException(`Document version is already ${version.status}`);
      const changed = await tx.vendorDocumentVersion.updateMany({ where: { id: versionId, status: DocumentReviewStatus.PENDING }, data: { status, rejectionReason: status === DocumentReviewStatus.REJECTED ? reason!.trim() : null, reviewedAt: new Date(), reviewedById: actor.sub } });
      if (changed.count !== 1) throw new ConflictException('Document version changed in another session; reload and retry');
      await tx.vendorDocument.update({ where: { id: version.vendorDocumentId }, data: { currentStatus: status } });
      const action = status === DocumentReviewStatus.VERIFIED ? 'VENDOR_DOCUMENT_VERIFIED' : status === DocumentReviewStatus.EXPIRED ? 'VENDOR_DOCUMENT_EXPIRED' : 'VENDOR_DOCUMENT_REJECTED';
      const eventType = status === DocumentReviewStatus.VERIFIED ? 'VENDOR_DOCUMENT_VERIFIED' : status === DocumentReviewStatus.EXPIRED ? 'VENDOR_DOCUMENT_EXPIRED' : 'VENDOR_DOCUMENT_REJECTED';
      await this.audit.write(tx, { actor, tenantId, action, entityType: 'VendorDocumentVersion', entityId: versionId, reason, beforeState: { status: version.status }, afterState: { status, versionNumber: version.versionNumber } });
      await this.outbox.enqueue(tx, { tenantId, eventType, aggregateType: 'VendorDocument', aggregateId: version.vendorDocumentId, payload: { versionId, versionNumber: version.versionNumber, status, reason: reason?.trim() || null } });
      if (status === DocumentReviewStatus.REJECTED) {
        const app = await tx.vendorOnboardingApplication.findFirst({ where: { tenantId, status: { in: [VendorOnboardingStatus.SUBMITTED, VendorOnboardingStatus.UNDER_REVIEW] } }, select: { id: true, status: true } });
        if (app) {
          await tx.vendorOnboardingApplication.update({ where: { id: app.id }, data: { status: VendorOnboardingStatus.CHANGES_REQUESTED, reviewedAt: new Date(), reviewedById: actor.sub, reviewReason: `${version.vendorDocument.type.replaceAll('_', ' ')} rejected: ${reason!.trim()}` } });
          await this.audit.write(tx, { actor, tenantId, action: 'VENDOR_ONBOARDING_CHANGES_REQUESTED', entityType: 'VendorOnboardingApplication', entityId: app.id, reason, beforeState: { status: app.status }, afterState: { status: VendorOnboardingStatus.CHANGES_REQUESTED } });
          await this.outbox.enqueue(tx, { tenantId, eventType: 'VENDOR_ONBOARDING_CHANGES_REQUESTED', aggregateType: 'VendorOnboardingApplication', aggregateId: app.id, payload: { status: VendorOnboardingStatus.CHANGES_REQUESTED, reason: `${version.vendorDocument.type.replaceAll('_', ' ')} rejected: ${reason!.trim()}` } });
          return true;
        }
      }
      return false;
    });
    if (requestCorrections) {
      try {
        await this.onboardingEmail?.notifyReview(tenantId, 'CHANGES_REQUESTED', VendorOnboardingStatus.CHANGES_REQUESTED, `${reason!.trim()} Please upload a corrected document and resubmit your onboarding.`);
      } catch (error) {
        // The document decision and correction request are already committed.
        // Do not report the review action as failed because SMTP is unavailable.
        console.error('Vendor document rejection notification failed', error instanceof Error ? error.message : error);
      }
    }
    return this.vendor(tenantId);
  }
}
