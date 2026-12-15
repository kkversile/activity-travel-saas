import { PartnerVoucherService } from '../distribution/partner-voucher.service';
import { hasPermission } from '../common/permissions';
import { CategoryMappingDto, InviteAgencyDto, TaxonomyStatusDto } from './governance.dto';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { UpdatePlatformThemeDto } from './governance.dto';
import { ApiBody, ApiOkResponse, ApiQuery, ApiTags } from "@nestjs/swagger";
import { BookingMode, BookingRecordType, BookingStatus, UserRole } from "@prisma/client";
import { JwtAuthGuard, RecentLogin } from "../auth/jwt-auth.guard";
import { AuthUser } from "../common/auth.types";
import { CurrentUser } from "../common/current-user.decorator";
import { Roles } from "../common/roles.decorator";
import { RolesGuard } from "../common/roles.guard";
import { Permissions } from "../common/permissions.decorator";
import { PermissionsGuard } from "../common/permissions.guard";
import {
  AdminCreateProductDraftDto,
  AdminProductListQueryDto,
  ProductTestDataDto,
  ProductVisibilityQueryDto,
  AgentApplicationDecisionDto,
  AgentApplicationReviewDto,
  AgentSuspensionDto,
  CouponDecisionDto,
  CouponStatusDto,
  CommercialGuardrailConfigurationDto,
  AssignStaffRoleDto,
  CreateAdminDto,
  CreatePlatformCouponDto,
  CreateVendorDto,
  DocumentReviewDto,
  EligibilityInspectDto,
  InviteStaffDto,
  ResetAdminPasswordDto,
  UpdateAdminStatusDto,
  UpdateRegistrationOfferTypeDto,
  VendorAccountManagerDto,
  VendorCommercialChangeDto,
  VendorCommercialReviewDto,
  VendorNoteDto,
  VendorVerificationDto,
} from "./governance.dto";
import { EligibilityService } from "../eligibility/eligibility.service";
import { WorkQueueService } from './work-queue.service';
import { SupplyContactDto, CompanySettingsDto, NotificationDraftDto, NotificationTemplateDto, ReviewSlaDto } from './admin-platform-settings.dto';
import { AdminService } from "./admin.service";
import {
  BookingDecisionDto,
  BookingReassignDto,
  PartnerVoucherResendDto,
  BookingNoteDto,
  AdminBookingListQueryDto,
} from "../bookings/booking.dto";
import { BookingExpiryService } from "../bookings/booking-expiry.service";
import { adminBookingSources } from "../bookings/admin-booking-views";
import { BookingsService } from "../bookings/bookings.service";
import { ReconcileWeatherDto } from "../bookings/historical-weather";
import { CancellationService } from "../bookings/cancellation.service";
import {
  AdminCancellationListQueryDto,
  AdminRefundListQueryDto,
  DecideRefundReviewDto,
  FinancialResolutionDto,
  OperationalCancellationDto,
  RefundConfirmDto,
  RefundFailDto,
} from "../bookings/cancellation.dto";
import {
  CreateExperienceMasterDto,
  CreateExperienceMasterPairDto,
  DecideExperienceSuggestionDto,
  ExperiencePreviewQueryDto,
  ExperienceProductPairDto,
  ExperienceProductSearchDto,
  LinkExperienceProductDto,
  MapMasterOptionDto,
  PinExperienceProductDto,
  UpdateExperienceMasterDto,
  UpdateExperienceSelectionRulesDto,
} from "../experience-matching/experience-matching.dto";
import { ExperienceMatchingService } from "../experience-matching/experience-matching.service";
import { CatalogueService } from "../catalogue/catalogue.service";

@Controller("admin")
@ApiTags("Administration")
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
export class AdminController {
  constructor(
    private readonly service: AdminService,
    private readonly workQueue: WorkQueueService,
    private readonly eligibility: EligibilityService,
    private readonly bookings: BookingsService,
    private readonly expiry: BookingExpiryService,
    private readonly cancellations: CancellationService,
    private readonly matching: ExperienceMatchingService,
    private readonly partnerVouchers: PartnerVoucherService,
    private readonly catalogue: CatalogueService,
  ) {}
  @Get("platform-admins") @Roles(UserRole.SUPER_ADMIN) platformAdmins() {
    return this.service.platformAdmins();
  }
  @Get("staff") @Roles(UserRole.SUPER_ADMIN) @Header("Cache-Control", "private, no-store")
  staffDirectory(@CurrentUser() user: AuthUser) {
    return this.service.staffDirectory(user);
  }
  @Post("staff/invitations") @Roles(UserRole.SUPER_ADMIN) @Header("Cache-Control", "private, no-store")
  inviteStaff(@CurrentUser() user: AuthUser, @Body() dto: InviteStaffDto) {
    return this.service.inviteStaff(user, dto);
  }
  @Patch("staff/:id/role") @Roles(UserRole.SUPER_ADMIN)
  assignStaffRole(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: AssignStaffRoleDto) {
    return this.service.assignStaffRole(user, id, dto.staffRole, dto.expectedStaffRole);
  }
  @Post("staff/:id/setup-code") @Roles(UserRole.SUPER_ADMIN) @Header("Cache-Control", "private, no-store")
  reissueStaffSetup(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.service.reissueStaffSetup(user, id);
  }
  @Get("impersonation/targets")
  @Roles(UserRole.SUPER_ADMIN)
  impersonationTargets() {
    return this.service.impersonationTargets();
  }
  @Post("platform-admins")
  @Roles(UserRole.SUPER_ADMIN)
  @ApiBody({
    schema: {
      type: "object",
      example: {
        fullName: "Operations Admin",
        email: "operations@voya.demo",
        password: "ChangeMe@123",
      },
    },
  })
  createAdmin(@CurrentUser() user: AuthUser, @Body() dto: CreateAdminDto) {
    return this.service.createAdmin(user, dto);
  }
  @Get("vendors/invitation-options") @Permissions("vendor.profile.edit")
  vendorInvitationOptions(@CurrentUser() user: AuthUser) {
    return this.service.vendorInvitationOptions(user);
  }
  @Post("vendors") @Permissions("vendor.profile.edit")
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiBody({
    schema: {
      type: "object",
      example: {
        vendorName: "Demo Adventures Pvt. Ltd.",
        ownerName: "Demo Owner",
        cityName: "Malvan",
        mobile: "+919422018833",
        supplierType: "DIRECT_OPERATOR",
        email: "vendor@example.com",
        commercialModel: "COMMISSIONABLE",
        commissionPercent: 18,
        accountManagerId: "00000000-0000-4000-8000-000000000111",
        offerTypeId: "adventure-water-sports",
      },
    },
  })
  createVendor(@CurrentUser() user: AuthUser, @Body() dto: CreateVendorDto) {
    return this.service.createVendor(user, dto);
  }
  @Get("vendors/:tenantId/invitation") @Permissions("vendor.profile.edit") @Header("Cache-Control", "private, no-store")
  vendorInvitation(@CurrentUser() user: AuthUser, @Param("tenantId", ParseUUIDPipe) tenantId: string) {
    return this.service.vendorInvitation(user, tenantId);
  }
  @Post("vendors/:tenantId/invitation/email") @Permissions("vendor.profile.edit")
  sendVendorInvitation(@CurrentUser() user: AuthUser, @Param("tenantId", ParseUUIDPipe) tenantId: string) {
    return this.service.sendVendorInvitation(user, tenantId);
  }
  @Patch("platform-admins/:id/status")
  @Roles(UserRole.SUPER_ADMIN)
  updateAdminStatus(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateAdminStatusDto,
  ) {
    return this.service.setAdminStatus(user, id, dto.active);
  }
  @RecentLogin()
  @Patch("platform-admins/:id/password")
  @Roles(UserRole.SUPER_ADMIN)
  resetAdminPassword(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: ResetAdminPasswordDto,
  ) {
    return this.service.resetAdminPassword(user, id, dto.password);
  }
  @RecentLogin()
  @Patch("users/:id/password")
  @Roles(UserRole.SUPER_ADMIN)
  resetManagedUserPassword(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: ResetAdminPasswordDto,
  ) {
    return this.service.resetManagedUserPassword(user, id, dto.password);
  }
  @Get("bookings")
  @ApiQuery({ name: "q", required: false, description: "Search booking/public codes, voucher codes, customer details, activity and vendor names." })
  @ApiQuery({ name: "channel", required: false, description: "Filter by channel code, such as VOYA_WEB, VOYA_AGENT or VOYA_API." })
  @ApiQuery({ name: "bookingSource", required: false, enum: adminBookingSources, description: "Filter by reporting source, including older channel aliases." })
  @ApiQuery({ name: "channelType", required: false, enum: ["INTERNAL_MARKETPLACE", "DIRECT", "OTA", "PARTNER_API"], description: "Filter by persisted distribution-channel type; PARTNER_API includes every partner-specific channel code." })
  @ApiQuery({ name: "status", required: false, enum: BookingStatus })
  @ApiQuery({ name: "statusGroup", required: false, enum: ["REJECTED"], description: "REJECTED combines vendor and manual rejections." })
  @ApiQuery({ name: "recordType", required: false, enum: BookingRecordType })
  @ApiQuery({ name: "bookingMode", required: false, enum: BookingMode })
  @ApiQuery({ name: "from", required: false, description: "Service date lower bound (YYYY-MM-DD)." })
  @ApiQuery({ name: "to", required: false, description: "Service date upper bound (YYYY-MM-DD)." })
  @ApiQuery({ name: "vendorTenantId", required: false })
  @ApiQuery({ name: "agentTenantId", required: false })
  @ApiQuery({ name: "page", required: false, type: Number, minimum: 1, default: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, minimum: 1, maximum: 100, default: 25 })
  @ApiOkResponse({ description: "A page of matching bookings and pagination metadata.", schema: { type: "object", required: ["items", "pagination"], properties: { items: { type: "array", items: { type: "object", additionalProperties: true } }, pagination: { type: "object", required: ["page", "limit", "total", "totalPages"], properties: { page: { type: "integer" }, limit: { type: "integer" }, total: { type: "integer" }, totalPages: { type: "integer" } } } } } })
  @Permissions("admin.booking.read") bookingsList(
    @Query() query: AdminBookingListQueryDto,
  ) {
    return this.bookings.adminList(query);
  }
  @Get("bookings/:id") @Permissions("admin.booking.read") bookingsDetail(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
  ) {
    return this.bookings.adminDetail(id, user);
  }
  @Post("bookings/:id/notes") @Permissions("booking.note.admin")
  addBookingNote(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: BookingNoteDto) {
    return this.bookings.addAdminNote(user, id, dto);
  }
  @Get("bookings/:id/partner-voucher")
  @Permissions("booking.manual.decide")
  partnerVoucher(@Param("id") id: string) { return this.partnerVouchers.preview(id); }

  @Post("bookings/:id/partner-voucher")
  @Permissions("booking.manual.decide")
  resendPartnerVoucher(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: PartnerVoucherResendDto) {
    return this.partnerVouchers.publish(user, id, dto.requestId);
  }

  @Get("bookings/:id/vendor-contact")
  @Header("Cache-Control", "private, no-store")
  @Permissions("booking.manual.decide")
  bookingVendorContact(@Param("id") id: string) {
    return this.bookings.adminVendorContact(id);
  }

  @Get("bookings/:id/backup")
  @Permissions("booking.manual.decide")
  backupBooking(@Param("id") id: string) { return this.bookings.previewBackup(id); }

  @Post("bookings/:id/backup")
  @Permissions("booking.manual.decide")
  reassignBooking(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: BookingReassignDto) {
    return this.bookings.reassignBackup(user, id, dto);
  }

  @Post("bookings/:id/manual-confirm")
  @Permissions("booking.manual.decide")
  manualConfirm(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.bookings.manualConfirm(user, id);
  }
  @Post("bookings/:id/manual-reject")
  @Permissions("booking.manual.decide")
  manualReject(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: BookingDecisionDto,
  ) {
    return this.bookings.manualReject(user, id, dto);
  }
  @Post("bookings/:id/confirm")
  @Permissions("booking.manual.decide")
  confirmLegacyPath(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.bookings.manualConfirm(user, id);
  }
  @Post("bookings/:id/reject")
  @Permissions("booking.manual.decide")
  rejectLegacyPath(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: BookingDecisionDto,
  ) {
    return this.bookings.manualReject(user, id, dto);
  }
  @Post("bookings/expire-due") @Permissions("booking.expiry.run") expireDue(
    @CurrentUser() user: AuthUser,
  ) {
    return this.expiry.expireDue(new Date(), user);
  }
  @Post("bookings/:id/cancellation/preview")
  @Permissions("booking.cancel.admin")
  cancellationPreview(@Param("id") id: string) {
    return this.cancellations.adminPreview(id);
  }
  @Post("bookings/:id/cancellation")
  @Permissions("booking.cancel.admin")
  cancel(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: OperationalCancellationDto,
  ) {
    return this.cancellations.operationalCancel(user, id, dto, "ADMIN");
  }
  @Get("refunds") @Permissions("refund.view") refunds(@Query() query: AdminRefundListQueryDto = {}) {
    return this.cancellations.refunds(query.bookingId, query.scope);
  }
  @Get("refunds/historical-weather") @Roles(UserRole.SUPER_ADMIN) @Permissions("refund.manage")
  @Header("Cache-Control", "private, no-store")
  historicalWeather(@CurrentUser() user: AuthUser) {
    return this.cancellations.historicalWeather(user);
  }
  @Post("refunds/:id/reconcile-weather") @Roles(UserRole.SUPER_ADMIN) @Permissions("refund.manage")
  reconcileWeather(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: ReconcileWeatherDto) {
    return this.cancellations.reconcileWeather(user, id, dto);
  }
  @Get("refunds/:id/review") @Permissions("refund.view") refundReview(
    @CurrentUser() user: AuthUser, @Param("id") id: string,
  ) {
    return this.cancellations.refundReview(user, id);
  }
  @Post("refunds/:id/review") @Permissions("refund.manage") decideRefundReview(
    @CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: DecideRefundReviewDto,
  ) {
    return this.cancellations.decideRefundReview(user, id, dto);
  }
  @Get("cancellations") @Permissions("refund.view") cancellationQueue(
    @Query() query: AdminCancellationListQueryDto,
  ) {
    return this.cancellations.operationalCancellations(query);
  }
  @Post("refunds/:id/confirm") @Permissions("refund.manage") confirmRefund(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: RefundConfirmDto,
  ) {
    return this.cancellations.confirmRefund(user, id, dto);
  }
  @Post("refunds/:id/fail") @Permissions("refund.manage") failRefund(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: RefundFailDto,
  ) {
    return this.cancellations.failRefund(user, id, dto);
  }
  @Post("refunds/:id/retry") @Permissions("refund.manage") retryRefund(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
  ) {
    return this.cancellations.retryRefund(user, id);
  }
  @Post("cancellations/:id/resolve-financial")
  @Permissions("financial.cancellation.resolve")
  resolveFinancial(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: FinancialResolutionDto,
  ) {
    return this.cancellations.resolveFinancial(user, id, dto);
  }
  @Get("dashboard") @Permissions("admin.dashboard.view") async dashboard(
    @CurrentUser() user: AuthUser,
    @Query("period") period?: string,
  ) {
    const [overview, queue] = await Promise.all([this.service.dashboard(user, period), this.workQueue.summary(user)]);
    return { ...overview, queue, approvals: { total: queue.total } };
  }
  @Get("operational-alerts") @Permissions("admin.dashboard.view") @Header("Cache-Control", "private, no-store")
  operationalAlerts(@CurrentUser() user: AuthUser) {
    return this.service.operationalAlerts(user);
  }
  @Get("navigation-counts") @Permissions("admin.dashboard.view") @Header("Cache-Control", "private, no-store")
  navigationCounts(@CurrentUser() user: AuthUser) {
    return this.service.navigationCounts(user);
  }
  @Get("approvals") @Permissions("workQueue.view") approvals(
    @Query("type") type?: string,
    @CurrentUser() user?: AuthUser,
  ) {
    return user?.staffRole ? this.workQueue.list(user, type) : this.service.approvals(type, user?.sub);
  }
  @Get("audit-log") @Permissions("audit.view") @Header("Cache-Control", "private, no-store") auditLog(
    @Query("action") action?: string,
    @Query("entityType") entityType?: string,
    @Query("limit") limit?: string,
    @Query("people") people?: string,
    @Query("q") search?: string,
    @Query("category") category?: string,
    @Query("before") before?: string,
  ) {
    return this.service.auditLog({ action, category, entityType, limit, people, search, before });
  }
  @Get("settings/appearance")
  @Permissions("platform.settings.manage")
  appearance() { return this.service.appearance(); }
  @Patch("settings/appearance")
  @Permissions("platform.settings.manage")
  updateAppearance(@CurrentUser() user: AuthUser, @Body() dto: UpdatePlatformThemeDto) { return this.service.updateAppearance(user, dto.theme, dto); }

  @Get("settings/visitor-pricing")
  @Permissions("platform.settings.manage")
  visitorPricingSettings() {
    return this.service.visitorPricingSettings();
  }
  @Patch("settings/visitor-pricing")
  @Permissions("platform.settings.manage")
  updateVisitorPricingSettings(
    @CurrentUser() user: AuthUser,
    @Body()
    dto: { showEligibilityBasis?: boolean; showVerificationRequired?: boolean },
  ) {
    return this.service.updateVisitorPricingSettings(user, dto);
  }
  @Get("settings/vendor-verification")
  @Permissions("platform.settings.manage")
  vendorVerificationSettings() {
    return this.service.vendorVerificationSettings();
  }
  @Patch("settings/vendor-verification")
  @Permissions("platform.settings.manage")
  updateVendorVerificationSettings(@CurrentUser() user: AuthUser, @Body() dto: { emailVerificationEnabled?: boolean; mobileVerificationEnabled?: boolean }) {
    return this.service.updateVendorVerificationSettings(user, dto);
  }
  @Get("settings/commercial-guardrails")
  @Permissions("platform.settings.manage")
  commercialGuardrails() {
    return this.service.commercialGuardrails();
  }
  @Patch("settings/commercial-guardrails")
  @Permissions("platform.settings.manage")
  submitCommercialGuardrails(@CurrentUser() user: AuthUser, @Body() dto: CommercialGuardrailConfigurationDto) {
    return this.service.submitCommercialGuardrails(user, dto);
  }
  @Post("settings/commercial-guardrails/approve")
  @Roles(UserRole.SUPER_ADMIN)
  @Permissions("platform.settings.manage")
  approveCommercialGuardrails(@CurrentUser() user: AuthUser) {
    return this.service.approveCommercialGuardrails(user);
  }
  @Get("settings/activity-content")
  @Permissions("platform.settings.manage")
  activityContentSettings() {
    return this.service.activityContentSettings();
  }
  @Get("activity-content-settings")
  @Permissions("product.view")
  activityContentSettingsForProductWizard() {
    return this.service.activityContentSettings();
  }
  @Patch("settings/activity-content")
  @Permissions("platform.settings.manage")
  updateActivityContentSettings(
    @CurrentUser() user: AuthUser,
    @Body()
    dto: {
      terms?: string[];
      howToRedeem?: string[];
      bookingQuestions?: Array<{
        code: string;
        label: string;
        type: string;
        required?: boolean;
      }>;
    },
  ) {
    return this.service.updateActivityContentSettings(user, dto as any);
  }
  @Patch("catalogue/categories/:id/mmt-mapping")
  @Permissions("distribution.mapping.manage")
  updateCategoryMapping(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: CategoryMappingDto) {
    return this.service.updateCategoryMapping(user, id, dto);
  }

  @Get("catalogue/usage")
  @Permissions("product.view")
  catalogueUsage() {
    return this.service.catalogueUsage();
  }

  @Get("catalogue/taxonomy")
  @Permissions("product.view")
  catalogueTaxonomy() {
    return this.service.catalogueTaxonomy();
  }

  @Get("catalogue/taxonomy/:id/usage")
  @Permissions("product.view")
  taxonomyRetirementUsage(@Param("id", ParseUUIDPipe) id: string,
    @Query("subcategoryId", new ParseUUIDPipe({ optional: true })) subcategoryId?: string) {
    return this.service.taxonomyRetirementUsage(id, subcategoryId);
  }

  @Patch("catalogue/taxonomy/:id/status")
  @Permissions("platform.settings.manage")
  updateTaxonomyStatus(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() input: TaxonomyStatusDto) {
    return this.service.updateTaxonomyStatus(user, id, input);
  }

  @Get("registration-offer-types")
  @Permissions("registration.offer-types.manage")
  registrationOfferTypes() {
    return this.service.registrationOfferTypes();
  }
  @Patch("registration-offer-types/:id")
  @Permissions("registration.offer-types.manage")
  updateRegistrationOfferType(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: UpdateRegistrationOfferTypeDto) {
    return this.service.updateRegistrationOfferType(user, id, dto);
  }
  @Get("settings/overview")
  @Permissions("platform.settings.manage")
  configurationOverview() {
    return this.service.configurationOverview();
  }
  @Get("settings/supply-contacts") @Permissions("platform.settings.manage")
  supplyContacts() { return this.service.supplyContacts(); }

  @Patch("settings/supply-contacts") @Permissions("platform.settings.manage")
  saveSupplyContact(@CurrentUser() actor: AuthUser, @Body() dto: SupplyContactDto) {
    return this.service.saveSupplyContact(actor, dto);
  }

  @Get("settings/platform-controls") @Permissions("platform.settings.manage")
  platformControls() {
    return this.service.platformControls();
  }
  @Patch("settings/platform-controls/review-slas") @Permissions("platform.settings.manage")
  saveReviewSlas(@CurrentUser() actor: AuthUser, @Body() dto: ReviewSlaDto) {
    return this.service.savePlatformSla(actor, dto);
  }
  @Patch("settings/platform-controls/company") @Permissions("platform.settings.manage")
  saveCompanySettings(@CurrentUser() actor: AuthUser, @Body() dto: CompanySettingsDto) {
    return this.service.savePlatformCompany(actor, dto);
  }
  @Get("settings/notification-templates") @Permissions("platform.settings.manage")
  notificationTemplates() {
    return this.service.notificationTemplates();
  }
  @Post("settings/notification-templates/:event/preview") @Permissions("platform.settings.manage")
  previewNotificationTemplate(@Param("event") event: string, @Body() dto: NotificationDraftDto) {
    return this.service.previewNotificationTemplate(event, dto);
  }
  @Patch("settings/notification-templates/:event") @Permissions("platform.settings.manage")
  saveNotificationTemplate(@CurrentUser() actor: AuthUser, @Param("event") event: string, @Body() dto: NotificationTemplateDto) {
    return this.service.saveNotificationTemplate(actor, event, dto);
  }
  @Get("vendors") @Permissions("admin.vendor.directory") vendors() {
    return this.service.vendors();
  }
  @Get("vendor-verification-summary") @Permissions("admin.vendor.verification.view")
  @Header("Cache-Control", "private, no-store")
  vendorVerificationSummary() {
    return this.service.vendorVerificationSummary();
  }
  @Patch("products/:id/test-data") @Permissions("distribution.mapping.manage")
  markProductTestData(@CurrentUser() actor: AuthUser, @Param("id") id: string, @Body() dto: ProductTestDataDto) {
    return this.service.markProductTestData(actor, id, dto.isTestData);
  }

  @Get("products/filter-options") @Permissions("product.view") productFilterOptions(@Query() query: ProductVisibilityQueryDto) {
    return this.service.productFilterOptions(query.hideTestData === 'true');
  }
  @Get("products") @Permissions("product.view") products(
    @Query() query: AdminProductListQueryDto, @CurrentUser() user: AuthUser,
  ) {
    return this.service.products(query, hasPermission(user, 'distribution.view'),
      hasPermission(user, 'commercial.quote.internal'), hasPermission(user, 'commercial.internal.view'));
  }
  @Get("lookup") @Permissions("admin.dashboard.view") lookup(@Query("q") query: string, @CurrentUser() user: AuthUser) {
    return this.service.globalLookup(query, user.role === UserRole.SUPER_ADMIN, user);
  }
  @Get("product-vendors") @Permissions("product.edit")
  productVendors(@Query("vendorId") vendorId?: string) {
    return this.service.productVendors(vendorId);
  }

  @Post("products") @Permissions("product.edit") createProductOnBehalf(
    @CurrentUser() user: AuthUser,
    @Body() dto: AdminCreateProductDraftDto,
  ) {
    if (
      dto.approvalMode === "PUBLISH_DIRECTLY" &&
      user.role !== UserRole.SUPER_ADMIN
    )
      throw new ForbiddenException(
        "Only super admins can publish an activity directly",
      );
    const {
      tenantId,
      channels,
      rankingBoost,
      marginOverride,
      approvalMode,
      internalNote,
      ...draft
    } = dto;
    const adminMetadata = {
      channels: channels || [],
      rankingBoost: rankingBoost || "NONE",
      marginOverride: marginOverride || "USE_PRICING_RULES",
      approvalMode: approvalMode || "SEND_TO_QC",
      internalNote: internalNote?.trim() || null,
    };
    return this.catalogue.createDraftAsAdmin(user, tenantId, {
      ...draft,
      channels: channels || [],
      sourcePayload: { ...(draft.sourcePayload || {}), admin: adminMetadata },
    });
  }
  @Get("promotions") @Permissions("product.view") promotions() {
    return this.service.promotions();
  }
  @Post("promotions") @Permissions("product.edit") createPromotion(
    @CurrentUser() user: AuthUser,
    @Body() dto: Record<string, unknown>,
  ) {
    return this.service.createPromotion(user, dto);
  }
  @Patch("promotions/:id") @Permissions("product.edit") updatePromotion(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: Record<string, unknown>,
  ) {
    return this.service.updatePromotion(user, id, dto);
  }
  @Get("platform-coupons") @Permissions("platform.coupon.view") @Header("Cache-Control", "private, no-store")
  platformCoupons() {
    return this.service.platformCoupons();
  }
  @Post("platform-coupons") @Permissions("workQueue.view") createPlatformCoupon(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePlatformCouponDto,
  ) {
    return this.service.createPlatformCoupon(user, dto);
  }
  @Post("platform-coupons/:id/approve")
  @Permissions("product.publish")
  approvePlatformCoupon(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
  ) {
    return this.service.decidePlatformCoupon(user, id, "APPROVE");
  }
  @Post("platform-coupons/:id/reject")
  @Permissions("product.publish")
  rejectPlatformCoupon(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: CouponDecisionDto,
  ) {
    return this.service.decidePlatformCoupon(user, id, "REJECT", dto.reason);
  }
  @Patch("platform-coupons/:id/status")
  @Permissions("product.edit")
  setPlatformCouponStatus(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: CouponStatusDto,
  ) {
    return this.service.setPlatformCouponStatus(
      user,
      id,
      dto.status as "ACTIVE" | "PAUSED",
    );
  }
  @Get("experience-matching/products")
  @Permissions("product.view")
  matchingProducts(@Query() query: ExperienceProductSearchDto) {
    return this.matching.products(query);
  }
  @Get("experience-matching/pair-comparison")
  @Permissions("product.view")
  compareMatchingProducts(@Query() query: ExperienceProductPairDto) {
    return this.matching.comparePair(query);
  }
  @Get("experience-matching/suggestions")
  @Permissions("product.view")
  matchingSuggestions() {
    return this.matching.suggestions();
  }
  @Get("mapping-suggestions")
  @Permissions("product.view")
  documentedMappingSuggestions() {
    return this.matching.suggestions();
  }
  @Post("mapping-suggestions/:id/decide")
  @Permissions("product.publish")
  decideMappingSuggestion(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: DecideExperienceSuggestionDto) {
    return this.matching.decideSuggestion(user, id, dto);
  }
  @Get("experience-matching/masters")
  @Permissions("product.view")
  matchingMasters() {
    return this.matching.masters();
  }
  @Get("experience-matching/insights")
  @Permissions("product.view")
  matchingInsights() {
    return this.matching.insights();
  }
  @Get("experience-matching/selection-rules")
  @Permissions("product.view")
  matchingSelectionRules(@Query("scope") scope?: string) {
    return this.matching.selectionRules(scope || "GLOBAL");
  }
  @Patch("experience-matching/selection-rules")
  @Permissions("selection.rules.propose")
  updateMatchingSelectionRules(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateExperienceSelectionRulesDto,
  ) {
    return this.matching.updateSelectionRules(user, dto);
  }
  @Put("selection-rules/:scope")
  @Permissions("selection.rules.propose")
  updateDocumentedSelectionRules(@CurrentUser() user: AuthUser, @Param("scope") scope: string, @Body() dto: UpdateExperienceSelectionRulesDto) {
    return this.matching.updateSelectionRules(user, { ...dto, scope });
  }
  @Post("experience-matching/selection-rules/approve")
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions("product.publish")
  approveMatchingSelectionRules(
    @CurrentUser() user: AuthUser,
    @Body("scope") scope?: string,
  ) {
    return this.matching.approveSelectionRules(user, scope || "GLOBAL");
  }
  @Get("experience-matching/masters/:id/preview")
  @Permissions("product.view")
  matchingPreview(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Query() query: ExperiencePreviewQueryDto,
  ) {
    return this.matching.preview(id, query, { includeVendorCost: hasPermission(user, 'commercial.internal.view') });
  }
  @Get("master-options/:id/ranking")
  @Permissions("product.view")
  documentedMasterRanking(@CurrentUser() user: AuthUser, @Param("id") id: string, @Query() query: ExperiencePreviewQueryDto) {
    return this.matching.preview(id, query, { includeVendorCost: hasPermission(user, 'commercial.internal.view') });
  }
  @Get("experience-matching/masters/:id")
  @Permissions("product.view")
  matchingDetail(@Param("id") id: string) {
    return this.matching.detail(id);
  }
  @Post("experience-matching/masters")
  @Permissions("product.publish")
  createMatchingMaster(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateExperienceMasterDto,
  ) {
    return this.matching.createMaster(user, dto);
  }
  @Post("experience-matching/masters/pair")
  @Permissions("product.publish")
  createMatchingMasterPair(@CurrentUser() user: AuthUser, @Body() dto: CreateExperienceMasterPairDto) {
    return this.matching.createMasterPair(user, dto);
  }
  @Patch("experience-matching/masters/:id")
  @Permissions("product.publish")
  updateMatchingMaster(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: UpdateExperienceMasterDto,
  ) {
    return this.matching.update(user, id, dto);
  }
  @Post("experience-matching/masters/:id/products")
  @Permissions("product.publish")
  linkMatchingProduct(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Body() dto: LinkExperienceProductDto,
  ) {
    return this.matching.link(user, id, dto);
  }
  @Delete("experience-matching/masters/:id/products/:productId")
  @Permissions("product.publish")
  unlinkMatchingProduct(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
    @Param("productId") productId: string,
  ) {
    return this.matching.unlink(user, id, productId);
  }
  @Post("experience-matching/masters/:id/pin")
  @Permissions("product.publish")
  pinMatchingProduct(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: PinExperienceProductDto) {
    return this.matching.pinProduct(user, id, dto);
  }
  @Post("master-options/:id/pin")
  @Permissions("product.publish")
  pinMasterOption(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: PinExperienceProductDto) {
    return this.matching.pinProduct(user, id, dto);
  }
  @Post("master-options/:id/map")
  @Permissions("product.publish")
  mapMasterOption(@CurrentUser() user: AuthUser, @Param("id") id: string, @Body() dto: MapMasterOptionDto) {
    return this.matching.mapMasterOption(user, id, dto);
  }
  @Post("experience-matching/suggestions/:id/reject")
  @Permissions("product.publish")
  rejectMatchingSuggestion(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
  ) {
    return this.matching.rejectSuggestion(user, id);
  }
  @Post("products/:id/deactivate")
  @Permissions("product.publish")
  deactivateProduct(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.service.deactivateProduct(user, id);
  }
  @Post("products/:id/archive") @Permissions("product.publish") archiveProduct(
    @CurrentUser() user: AuthUser,
    @Param("id") id: string,
  ) {
    return this.service.archiveProduct(user, id);
  }
  @Get("agents") @Permissions("admin.agent.directory") agents(@CurrentUser() user: AuthUser) {
    return this.service.agents(hasPermission(user, 'agent.governance.view'), hasPermission(user, 'agent.credit.statement.manage'));
  }
  @Post("agents/invitations") @Permissions("agent.governance.edit")
  inviteAgency(@CurrentUser() user: AuthUser, @Body() dto: InviteAgencyDto) {
    return this.service.inviteAgency(user, dto);
  }
  @Get("agents/:id/activity") @Permissions("admin.agent.directory")
  agentActivity(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.service.agentActivity(user, id);
  }
  @Get("agents/tiers") @Permissions("admin.agent.directory") agentTiers() {
    return this.service.agentTiers();
  }
  @Patch("agents/tiers") @Permissions("agent.governance.edit") updateAgentTiers(
    @CurrentUser() user: AuthUser,
    @Body() dto: { tiers: unknown[]; reason: string; baseUpdatedAt?: string | null },
  ) {
    return this.service.updateAgentTiers(user, dto.tiers, dto.reason, dto.baseUpdatedAt);
  }
  @Post("agent-tier-change-requests/:requestId/approve") @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions("agent.tiers.review") approveAgentTiers(
    @CurrentUser() user: AuthUser, @Param("requestId") requestId: string, @Body("reason") reason?: string,
  ) {
    return this.service.approveAgentTiers(user, requestId, reason);
  }
  @Post("agent-tier-change-requests/:requestId/reject") @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions("agent.tiers.review") rejectAgentTiers(@CurrentUser() user: AuthUser, @Param("requestId") requestId: string, @Body() dto: { reason: string }) {
    return this.service.rejectAgentTiers(user, requestId, dto.reason);
  }
  @Patch("agents/:tenantId/commercials")
  @Permissions("agent.governance.edit")
  updateAgentCommercials(
    @CurrentUser() user: AuthUser,
    @Param("tenantId") tenantId: string,
    @Body()
    dto: {
      tier?: string;
      commissionPercent?: number;
      creditLimit?: number;
      creditDays?: number;
      markupAllowedPercent?: number;
      reason: string;
    },
  ) {
    return this.service.updateAgentCommercials(user, tenantId, dto);
  }
  @Get("agent-commercial-change-requests/:requestId/review") @Permissions("agent.governance.view") agentCommercialReview(@CurrentUser() user: AuthUser, @Param("requestId") requestId: string) {
    return this.service.agentCommercialReview(user, requestId);
  }
  @Post("agent-commercial-change-requests/:requestId/approve") @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions("agent.commercial.review") approveAgentCommercialChange(@CurrentUser() user: AuthUser, @Param("requestId") requestId: string) {
    return this.service.approveAgentCommercialChange(user, requestId);
  }
  @Post("agent-commercial-change-requests/:requestId/reject") @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions("agent.commercial.review") rejectAgentCommercialChange(@CurrentUser() user: AuthUser, @Param("requestId") requestId: string, @Body() dto: { reason: string }) {
    return this.service.rejectAgentCommercialChange(user, requestId, dto.reason);
  }
  @Post("agents/:tenantId/wallet/credit")
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions("agent.governance.edit")
  creditAgentWallet(
    @CurrentUser() user: AuthUser,
    @Param("tenantId") tenantId: string,
    @Body() dto: { amount: number; reason: string; reference?: string; paymentMethod?: string },
  ) {
    return this.service.creditAgentWallet(
      user,
      tenantId,
      dto.amount,
      dto.reason,
      dto.reference,
      dto.paymentMethod,
    );
  }
  @Post("agent-wallet-credit-requests/:requestId/approve") @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions("agent.governance.edit") approveAgentWalletCredit(@CurrentUser() user: AuthUser, @Param("requestId") requestId: string) {
    return this.service.approveAgentWalletCredit(user, requestId);
  }
  @Post("agent-wallet-credit-requests/:requestId/reject") @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions("agent.governance.edit") rejectAgentWalletCredit(@CurrentUser() user: AuthUser, @Param("requestId") requestId: string, @Body() dto: { reason: string }) {
    return this.service.rejectAgentWalletCredit(user, requestId, dto.reason);
  }
  @Get("agent-wallet-ledger")
  @Permissions("agent.governance.view")
  agentWalletLedger(@Query("agentTenantId") agentTenantId?: string, @Query("entryId") entryId?: string) {
    return this.service.agentWalletLedger(agentTenantId, entryId);
  }
  @Get("agents/:tenantId/application-review")
  @Permissions("agent.governance.view")
  agentApplicationReview(@CurrentUser() user: AuthUser, @Param("tenantId") tenantId: string) {
    return this.service.agentApplicationReview(user, tenantId);
  }
  @Post("agents/:tenantId/application-review")
  @Permissions("agent.governance.edit")
  decideAgentApplication(@CurrentUser() user: AuthUser, @Param("tenantId") tenantId: string, @Body() dto: AgentApplicationDecisionDto) {
    return this.service.decideAgentApplication(user, tenantId, dto.decision, dto);
  }
  @Post("agents/:tenantId/approve")
  @Permissions("agent.governance.edit")
  approveAgent(
    @CurrentUser() user: AuthUser,
    @Param("tenantId") tenantId: string,
    @Body() dto: AgentApplicationReviewDto,
  ) {
    return this.service.decideAgentApplication(user, tenantId, 'APPROVE', dto);
  }
  @Post("agents/:tenantId/suspend")
  @Permissions("agent.governance.edit")
  suspendAgent(
    @CurrentUser() user: AuthUser,
    @Param("tenantId") tenantId: string,
    @Body() dto: AgentSuspensionDto,
  ) {
    return this.service.suspendAgent(user, tenantId, dto.reason);
  }
  @Post("rate-plans/:ratePlanId/agent-channel")
  @Permissions("marketplace.channel.manage")
  setAgentChannel(
    @CurrentUser() user: AuthUser,
    @Param("ratePlanId") ratePlanId: string,
    @Body() dto: { enabled: boolean },
  ) {
    return this.service.setRatePlanChannel(user, ratePlanId, dto.enabled);
  }
  @Post("eligibility/inspect") @Permissions("eligibility.inspect") inspect(
    @Body() dto: EligibilityInspectDto,
  ) {
    return this.eligibility.evaluate({
      agentTenantId: dto.agentTenantId,
      ratePlanId: dto.ratePlanId,
      sessionId: dto.sessionId,
      travellers: dto.travellers as any,
      units: dto.units,
      now: dto.now ? new Date(dto.now) : undefined,
      channelCode: "VOYA_AGENT",
    });
  }
  @Get("vendors/:tenantId/overview") @Permissions("admin.vendor.directory") @Header("Cache-Control", "private, no-store")
  vendorOverview(@CurrentUser() user: AuthUser, @Param("tenantId") tenantId: string) {
    return this.service.vendorOverview(user, tenantId);
  }
  @Get("vendors/:tenantId/notes") @Permissions("vendor.note.admin") @Header("Cache-Control", "private, no-store")
  vendorStaffNotes(@Param("tenantId", ParseUUIDPipe) tenantId: string,
    @Query("before", new ParseUUIDPipe({ optional: true })) before?: string) {
    return this.service.vendorStaffNotes(tenantId, before);
  }
  @Post("vendors/:tenantId/notes") @Permissions("vendor.note.admin")
  addVendorStaffNote(@CurrentUser() user: AuthUser, @Param("tenantId", ParseUUIDPipe) tenantId: string, @Body() dto: VendorNoteDto) {
    return this.service.addVendorStaffNote(user, tenantId, dto);
  }
  @Get("vendors/:tenantId")
  @Permissions("vendor.profile.view", "document.view")
  vendor(@Param("tenantId") tenantId: string) {
    return this.service.vendor(tenantId);
  }
  @Patch("vendors/:tenantId/commercials")
  @Permissions("workQueue.view")
  requestVendorCommercialChange(@CurrentUser() user: AuthUser, @Param("tenantId") tenantId: string, @Body() dto: VendorCommercialChangeDto) {
    return this.service.requestVendorCommercialChange(user, tenantId, dto);
  }
  @Get("vendors/:tenantId/commercial-review")
  @Permissions("vendor.profile.view", "document.view")
  vendorCommercialReview(@CurrentUser() user: AuthUser, @Param("tenantId") tenantId: string) {
    return this.service.vendorCommercialReview(user, tenantId);
  }
  @Patch("vendors/:tenantId/account-manager")
  @Permissions("vendor.profile.edit")
  setVendorAccountManager(@CurrentUser() user: AuthUser, @Param("tenantId") tenantId: string, @Body() dto: VendorAccountManagerDto) {
    return this.service.setVendorAccountManager(user, tenantId, dto);
  }
  @Post("vendors/:tenantId/commercials/:requestId/approve")
  @Permissions("commercial.internal.edit")
  approveVendorCommercialChange(@CurrentUser() user: AuthUser, @Param("tenantId") tenantId: string, @Param("requestId") requestId: string, @Body() dto: VendorCommercialReviewDto) {
    return this.service.reviewVendorCommercialChange(user, tenantId, requestId, "APPROVED", dto.reason);
  }
  @Post("vendors/:tenantId/commercials/:requestId/reject")
  @Permissions("commercial.internal.edit")
  rejectVendorCommercialChange(@CurrentUser() user: AuthUser, @Param("tenantId") tenantId: string, @Param("requestId") requestId: string, @Body() dto: VendorCommercialReviewDto) {
    return this.service.reviewVendorCommercialChange(user, tenantId, requestId, "REJECTED", dto.reason);
  }
  @Patch("vendors/:tenantId/verification")
  @ApiBody({
    schema: {
      type: "object",
      example: {
        status: "VERIFIED",
        reason: "Business details and documents verified.",
      },
    },
  })
  @Permissions("document.review")
  verification(
    @CurrentUser() user: AuthUser,
    @Param("tenantId") tenantId: string,
    @Body() dto: VendorVerificationDto,
  ) {
    return this.service.verification(user, tenantId, dto.status, dto.reason, dto.expectedStatus);
  }
  @Patch("vendors/:tenantId/documents/versions/:versionId")
  @ApiBody({
    schema: {
      type: "object",
      example: {
        status: "VERIFIED",
        reason: "Document reviewed and accepted.",
      },
    },
  })
  @Permissions("document.review")
  document(
    @CurrentUser() user: AuthUser,
    @Param("tenantId") tenantId: string,
    @Param("versionId") versionId: string,
    @Body() dto: DocumentReviewDto,
  ) {
    return this.service.document(
      user,
      tenantId,
      versionId,
      dto.status,
      dto.reason,
    );
  }
}
