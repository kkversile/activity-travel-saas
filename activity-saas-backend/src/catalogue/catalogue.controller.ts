import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBody, ApiConsumes, ApiHeader, ApiOkResponse, ApiResponse, ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { AvailabilityChange, VendorAvailabilityService } from './vendor-availability.service';
import { RatePlanCalendarService, SaveRatePlanCalendarDto, SaveSellingPeriodDto } from './rate-plan-calendar.service';
import { CatalogueService } from './catalogue.service';
import { PRODUCT_PHOTO_UPLOAD_MAX_BYTES } from '../common/product-photo';
import { ActivityPricesAvailabilityDto, ArchiveVariantDto, BookingQuestionDto, CloneProductDto, ConfirmCloneReviewDto, CreateProductDto, CreateProductDraftDto, CreateProductRevisionDto, ImportProductBatchDto, ImportProductJsonDto, ProductListingQueryDto, ProductMediaDto, ProductMediaUploadDto, ProductQcPublishDto, ProductQueryDto, RejectProductRevisionDto, UpdateBookingQuestionDto, UpdateProductCurrencyDto, UpdateProductMediaRankDto, UpdateProductRevisionDto, UpdateVariantDto, VariantDto, VendorBulkRateUpdateDto, VendorRatePricePreviewDto } from './catalogue.dto';
import { swaggerExamples } from '../common/swagger-examples';

@Controller()
@ApiTags('Catalogue')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.VENDOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class CatalogueController {
  constructor(private readonly service: CatalogueService, private readonly calendar: RatePlanCalendarService,
    private readonly availability: VendorAvailabilityService) {}

  @Get('vendor/availability') @Roles(UserRole.VENDOR) @Permissions('product.view')
  availabilityProducts(@CurrentUser() user: AuthUser, @Query('outletId') outlet?: string) {
    return this.availability.list(user, outlet);
  }

  @Post('vendor/availability/preview') @Roles(UserRole.VENDOR) @Permissions('schedule.edit', 'rateplan.edit', 'booking.view.vendor')
  previewAvailability(@CurrentUser() user: AuthUser, @Body() input: AvailabilityChange, @Query('outletId') outlet?: string) {
    return this.availability.change(user, outlet, input, false);
  }

  @Post('vendor/availability/apply') @Roles(UserRole.VENDOR) @Permissions('schedule.edit', 'rateplan.edit', 'booking.view.vendor')
  applyAvailability(@CurrentUser() user: AuthUser, @Body() input: AvailabilityChange, @Query('outletId') outlet?: string) {
    return this.availability.change(user, outlet, input, true);
  }

  @Get('products/:id/rate-plans/:planId/calendar/:scheduleId') @Permissions('product.view')
  getCalendar(@CurrentUser() user: AuthUser, @Param('id') product: string, @Param('planId') plan: string, @Param('scheduleId') schedule: string, @Query('from') from: string, @Query('to') to: string) { return this.calendar.get(user, product, plan, schedule, from, to); }
  @Patch('products/:id/rate-plans/:planId/calendar/:scheduleId') @Permissions('schedule.edit', 'rateplan.edit')
  saveCalendar(@CurrentUser() user: AuthUser, @Param('id') product: string, @Param('planId') plan: string, @Param('scheduleId') schedule: string, @Body() dto: SaveRatePlanCalendarDto) { return this.calendar.save(user, product, plan, schedule, dto); }
  @Patch('products/:id/rate-plans/:planId/calendar/:scheduleId/selling-period') @Permissions('schedule.edit', 'rateplan.edit')
  saveSellingPeriod(@CurrentUser() user: AuthUser, @Param('id') product: string, @Param('planId') plan: string, @Param('scheduleId') schedule: string, @Body() dto: SaveSellingPeriodDto) { return this.calendar.setSellingPeriod(user, product, plan, schedule, dto); }
  @Get('products') @Permissions('product.view') list(@CurrentUser() user: AuthUser, @Query() query: ProductQueryDto) { return this.service.list(user, query); }
  @Get('products/listing') @Permissions('product.view') listing(@CurrentUser() user: AuthUser, @Query() query: ProductListingQueryDto) { return this.service.listing(user, query); }
  @Get('products/:id') @Permissions('product.view') get(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.service.get(user, id); }
  @Delete('products/:id') @Permissions('product.edit') deleteDraft(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.service.deleteDraft(user, id); }
  @Patch('products/:id/currency') @Permissions('product.edit') updateCurrency(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateProductCurrencyDto) { return this.service.updateCurrency(user, id, dto); }
  @Post('products/:id/deactivate') @Permissions('product.edit') deactivate(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.service.deactivate(user, id); }
  @Post('products/:id/archive') @Permissions('product.edit') archive(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.service.archive(user, id); }
  @Post('products/:id/reactivate') @Permissions('product.edit') reactivate(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.service.reactivate(user, id); }
  @Post('products') @ApiBody({ description: 'Creates a product and its first draft revision.', schema: { type: 'object', example: swaggerExamples.catalogue.createProduct } }) @Permissions('product.edit') create(@CurrentUser() user: AuthUser, @Body() dto: CreateProductDto, @Query('outletId') outletId?: string) { return this.service.create(user, dto, outletId); }
  @Post('products/drafts') @Permissions('product.edit') createDraft(@CurrentUser() user: AuthUser, @Body() dto: CreateProductDraftDto, @Query('outletId') outletId?: string) { return this.service.createDraft(user, dto, undefined, outletId); }
  @Post('products/:productId/clone')
  @Roles(UserRole.VENDOR)
  @Permissions('product.edit')
  @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Keep the same key when retrying the same clone.' })
  @ApiBody({ type: CloneProductDto })
  @ApiResponse({ status: 201, description: 'New draft created.' })
  @ApiResponse({ status: 200, description: 'Existing draft returned for a matching replay.' })
  @ApiResponse({ status: 202, description: 'Draft created with availability setup pending.' })
  @ApiResponse({ status: 409, description: 'Source changed, is ineligible, or the idempotency key was used with different input.' })
  async cloneProduct(
    @CurrentUser() user: AuthUser,
    @Param('productId') productId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: CloneProductDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.service.cloneProduct(user, productId, dto, key);
    response.status(result.draft.availabilityStatus === 'PENDING' ? 202 : result.replayed ? 200 : 201);
    return result.draft;
  }

  @Get('products/:productId/clone/source')
  @Roles(UserRole.VENDOR)
  @Permissions('product.edit')
  cloneSource(@CurrentUser() user: AuthUser, @Param('productId') id: string) {
    return this.service.cloneSource(user, id);
  }

  @Patch('products/:productId/clone/review')
  @Roles(UserRole.VENDOR)
  @Permissions('product.edit')
  confirmCloneReview(@CurrentUser() user: AuthUser, @Param('productId') id: string, @Body() dto: ConfirmCloneReviewDto) {
    return this.service.confirmCloneReview(user, id, dto);
  }

  @Post('products/:productId/clone/retry')
  @Roles(UserRole.VENDOR)
  @Permissions('product.edit')
  async retryProductClone(@CurrentUser() user: AuthUser, @Param('productId') id: string, @Res({ passthrough: true }) response: Response) {
    const result = await this.service.retryProductClone(user, id);
    response.status(result.availabilityStatus === 'PENDING' ? 202 : 200);
    return result;
  }

  @Post('products/import/json')
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'Optional stable key for safe retries. Reusing it with a different payload returns a conflict.' })
  @ApiBody({
    description: 'Creates a complete draft product from the downloaded VOYA JSON import sample. The import is not submitted for review. Required sections are Basic_Info, Experience, Options, Rate_Plans and Availability; the optional sections add media, booking questions and fulfilment details.',
    schema: {
      type: 'object',
      required: ['Basic_Info', 'Experience', 'Options', 'Rate_Plans', 'Availability'],
      properties: {
        README: { type: 'array', items: { type: 'string' } },
        Basic_Info: { type: 'array', items: { type: 'object', additionalProperties: true } },
        Experience: { type: 'array', items: { type: 'object', additionalProperties: true } },
        Options: { type: 'array', items: { type: 'object', additionalProperties: true } },
        Rate_Plans: { type: 'array', items: { type: 'object', additionalProperties: true } },
        Availability: { type: 'array', items: { type: 'object', additionalProperties: true } },
        Media: { type: 'array', items: { type: 'object', additionalProperties: true } },
        Booking_Questions: { type: 'array', items: { type: 'object', additionalProperties: true } },
        Fulfilment: { type: 'array', items: { type: 'object', additionalProperties: true } },
        Ticket_Types: { type: 'array', items: { type: 'object', additionalProperties: true } },
      },
      example: swaggerExamples.catalogue.productImportJson,
    },
  })
  @Permissions('product.edit')
  importJson(@CurrentUser() user: AuthUser, @Headers('idempotency-key') idempotencyKey: string | undefined, @Body() dto: ImportProductJsonDto, @Query('outletId') outletId?: string) { return this.service.importJson(user, dto, idempotencyKey, false, outletId); }
  @Post('products/import/batch')
  @ApiBody({ description: 'Creates multiple draft products after validating every product import in the batch. The payload is limited to 2,000 section rows and 200 products; existing products are rejected by this create-only endpoint.', schema: { type: 'object', required: ['products'], properties: { products: { type: 'array', maxItems: 200, items: { type: 'object', additionalProperties: true } } } } })
  @Permissions('product.edit')
  importBatch(@CurrentUser() user: AuthUser, @Body() dto: ImportProductBatchDto, @Query('outletId') outletId?: string) { return this.service.importBatch(user, dto, false, outletId); }
  @Post('products/import/batch/validate')
  @Permissions('product.edit')
  validateImportBatch(@CurrentUser() user: AuthUser, @Body() dto: ImportProductBatchDto, @Query('outletId') outletId?: string) { return this.service.importBatch(user, dto, true, outletId); }
  @Post('products/rates/import/batch/validate')
  @Permissions('product.edit')
  validateRateImportBatch(@CurrentUser() user: AuthUser, @Body() dto: VendorBulkRateUpdateDto) { return this.service.importRateBatch(user, dto, true); }
  @Post('products/rates/import/batch')
  @ApiBody({ description: 'Applies rate changes to existing vendor products by productCode and optionCode. Every row is preview-validated before any product is changed.', schema: { type: 'object', required: ['rows'], properties: { rows: { type: 'array', maxItems: 2000, items: { type: 'object', required: ['productCode', 'optionCode', 'validFrom', 'validTo'], properties: { productCode: { type: 'string' }, optionCode: { type: 'string' }, validFrom: { type: 'string', format: 'date' }, validTo: { type: 'string', format: 'date' }, adultSellInr: { type: 'string' }, childSellInr: { type: 'string' }, seniorSellInr: { type: 'string' }, mrpInr: { type: 'string' } } } } } } })
  @Permissions('product.edit')
  importRateBatch(@CurrentUser() user: AuthUser, @Body() dto: VendorBulkRateUpdateDto) { return this.service.importRateBatch(user, dto); }
  @Post('products/:productId/prices-availability/preview') @ApiBody({ description: 'Validates the simplified prices and availability editor without writing catalogue records.', schema: { type: 'object', example: { options: [{ variantId: 'OPTION_ID', pricingUnit: 'PER_PERSON', effectiveFrom: '2026-10-26', effectiveTo: '2027-10-26', travellerPrices: [{ travellerType: 'ADULT', amount: '1200' }], availability: { operatingModel: 'MULTIPLE_SLOTS', timezone: 'Asia/Kolkata', operatingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'], capacityUnit: 'PERSON', defaultCapacity: 12, slots: [{ slotCode: '10:00', startTime: '10:00', endTime: '12:00' }] } }] } } }) @Permissions('product.view') previewActivityPricesAvailability(@CurrentUser() user: AuthUser, @Param('productId') id: string, @Body() dto: ActivityPricesAvailabilityDto) { return this.service.previewActivityPricesAvailability(user, id, dto); }
  @Post('products/:productId/vendor-rate-preview') @Roles(UserRole.VENDOR) @Permissions('product.edit', 'rateplan.edit')
  vendorRatePricePreview(@CurrentUser() user: AuthUser, @Param('productId') productId: string, @Body() dto: VendorRatePricePreviewDto) {
    return this.service.vendorRatePricePreview(user, productId, dto);
  }
  @Get('products/:productId/revisions/:revisionId/guest-preview') @Permissions('product.view')
  guestPreview(@CurrentUser() user: AuthUser, @Param('productId') productId: string, @Param('revisionId') revisionId: string,
    @Query('choice') choice?: string, @Query('month') month?: string, @Query('basket') basket?: string) {
    return this.service.guestPreview(user, productId, revisionId, choice, month, basket);
  }

  @Get('products/:productId/revisions/:revisionId/plan-comparison') @Permissions('product.view')
  comparePlans(@CurrentUser() user: AuthUser, @Param('productId') productId: string, @Param('revisionId') revisionId: string) {
    return this.service.guestPreview(user, productId, revisionId, undefined, undefined, undefined, true);
  }

  @Get('products/:productId/revisions/:revisionId/listing-prices') @Permissions('product.view')
  listingPrices(@CurrentUser() user: AuthUser, @Param('productId') productId: string, @Param('revisionId') revisionId: string) {
    return this.service.listingPreviewPrice(user, productId, revisionId);
  }
  @Get('products/:productId/prices-availability') @Permissions('product.view') activityPricesAvailability(@CurrentUser() user: AuthUser, @Param('productId') id: string) { return this.service.activityPricesAvailability(user, id); }
  @Post('products/:productId/prices-availability/apply') @ApiHeader({ name: 'Idempotency-Key', required: true, description: 'Stable key for safe retries of the same prices and availability save.' }) @ApiBody({ description: 'Atomically saves prices and optional availability using the canonical rate-plan, commercial-version, schedule, slot, and mapping records. Existing special contracts are not modified.', schema: { type: 'object', example: { options: [{ variantId: 'OPTION_ID', pricingUnit: 'PER_PERSON', supplierModel: 'NET_RATE', bookingMode: 'INSTANT', effectiveFrom: '2026-10-26', effectiveTo: '2027-10-26', expectedVersion: 1, pricingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'], travellerPrices: [{ travellerType: 'ADULT', amount: '1200' }, { travellerType: 'CHILD', amount: '800' }], availability: { updateCapacity: false, scheduleCode: 'ACTIVITY-STANDARD', name: 'Standard operating hours', operatingModel: 'MULTIPLE_SLOTS', timezone: 'Asia/Kolkata', operatingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI'], capacityUnit: 'PERSON', defaultCapacity: 12, slots: [{ slotCode: '10:00', startTime: '10:00', endTime: '12:00' }] } }] } } }) @Permissions('product.edit') applyActivityPricesAvailability(@CurrentUser() user: AuthUser, @Param('productId') id: string, @Headers('idempotency-key') idempotencyKey: string, @Body() dto: ActivityPricesAvailabilityDto) { return this.service.applyActivityPricesAvailability(user, id, dto, idempotencyKey); }
  @Get('products/:productId/readiness') @Permissions('product.view') readiness(@CurrentUser() user: AuthUser, @Param('productId') id: string) { return this.service.readiness(user, id); }
  @Post('products/:productId/revisions') @ApiBody({ description: 'Clone a published, rejected, or superseded revision. Replace the source ID with a revision ID from GET /api/products/:id.', schema: { type: 'object', example: swaggerExamples.catalogue.createRevision } }) @Permissions('product.edit') revision(@CurrentUser() user: AuthUser, @Param('productId') id: string, @Body() dto: CreateProductRevisionDto) { return this.service.createRevision(user, id, dto); }
  @Patch('product-revisions/:id') @ApiBody({ schema: { type: 'object', example: swaggerExamples.catalogue.updateRevision } }) @Permissions('product.edit') updateRevision(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateProductRevisionDto) { return this.service.updateRevision(user, id, dto); }
  @Post('product-revisions/:id/submit') @Permissions('product.edit') submit(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body('confirmed') confirmed?: unknown) { return this.service.submitRevision(user, id, confirmed === true); }
  @Post('product-revisions/:id/withdraw') @Permissions('product.edit') withdraw(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.service.withdrawRevision(user, id); }
  @Get('product-revisions/:revisionId/booking-questions') @Permissions('product.view') bookingQuestions(@CurrentUser() user: AuthUser, @Param('revisionId') id: string) { return this.service.listBookingQuestions(user, id); }
  @Post('product-revisions/:revisionId/booking-questions/defaults') @Permissions('product.edit') seedBookingQuestionDefaults(@CurrentUser() user: AuthUser, @Param('revisionId') id: string) { return this.service.seedBookingQuestionDefaults(user, id); }
  @Post('product-revisions/:revisionId/booking-questions') @ApiBody({ schema: { type: 'object', example: { code: 'lead_phone', label: 'Lead traveller phone', type: 'TEXT', required: true, appliesPerTraveller: false, rank: 1 } } }) @Permissions('product.edit') createBookingQuestion(@CurrentUser() user: AuthUser, @Param('revisionId') id: string, @Body() dto: BookingQuestionDto) { return this.service.createBookingQuestion(user, id, dto); }
  @Patch('booking-questions/:id') @Permissions('product.edit') updateBookingQuestion(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateBookingQuestionDto) { return this.service.updateBookingQuestion(user, id, dto); }
  @Delete('booking-questions/:id') @Permissions('product.edit') archiveBookingQuestion(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.service.archiveBookingQuestion(user, id); }
  @Post('product-revisions/:revisionId/media') @ApiBody({ schema: { type: 'object', example: swaggerExamples.catalogue.media } }) @Permissions('product.edit') addMedia(@CurrentUser() user: AuthUser, @Param('revisionId') id: string, @Body() dto: ProductMediaDto) { return this.service.addMedia(user, id, dto); }
  @Post('product-revisions/:revisionId/media/upload') @ApiConsumes('multipart/form-data') @ApiBody({ schema: { type: 'object', required: ['file', 'kind'], properties: { file: { type: 'string', format: 'binary' }, kind: { type: 'string', enum: ['IMAGE', 'VIDEO'], example: 'IMAGE' }, description: { type: 'string', example: 'Sunrise viewpoint at Top Station' }, seoTitle: { type: 'string', example: 'Sunrise Trek to Top Station in Munnar' }, seoDescription: { type: 'string', example: 'Guided sunrise trek and viewpoint description.' }, rank: { type: 'integer', example: 1 } } } }) @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 30 * 1024 * 1024 } })) @Permissions('product.edit') uploadMedia(@CurrentUser() user: AuthUser, @Param('revisionId') id: string, @UploadedFile() file: any, @Body() dto: ProductMediaUploadDto) { return this.service.uploadMedia(user, id, file, dto); }
  @Post('product-revisions/:revisionId/rate-proof/upload') @ApiConsumes('multipart/form-data') @ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } }) @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } })) @Permissions('product.edit') uploadRateProof(@CurrentUser() user: AuthUser, @Param('revisionId') id: string, @UploadedFile() file: any) { return this.service.uploadRateProof(user, id, file); }
  @Delete('product-revisions/:revisionId/media/:mediaId') @Permissions('product.edit') archiveMedia(@CurrentUser() user: AuthUser, @Param('revisionId') id: string, @Param('mediaId') mediaId: string) { return this.service.archiveMedia(user, id, mediaId); }
  @Patch('product-revisions/:revisionId/media/:mediaId') @Permissions('product.edit') rankMedia(@CurrentUser() user: AuthUser, @Param('revisionId') id: string, @Param('mediaId') mediaId: string, @Body() dto: UpdateProductMediaRankDto) { return this.service.rankMedia(user, id, mediaId, dto); }
  @Get('products/:productId/variants') @Permissions('product.view') variants(@CurrentUser() user: AuthUser, @Param('productId') id: string) { return this.service.variants(user, id); }
  @Get('variants/:id/blueprint') @Permissions('product.view') variantBlueprint(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.service.getVariantBlueprint(user, id); }
  @Put('variants/:id/blueprint') @Permissions('product.edit') replaceVariantBlueprint(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.service.replaceVariantBlueprint(user, id, body); }
  @Post('products/:productId/variants')
  @ApiBody({ schema: { type: 'object', example: swaggerExamples.catalogue.variant } })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'A UUID for retrying a copied option in the specified draft revision.' })
  @Permissions('product.edit')
  createVariant(@CurrentUser() user: AuthUser, @Param('productId') id: string, @Body() dto: VariantDto,
    @Query('draftRevisionId') draftRevisionId?: string, @Headers('idempotency-key') copyKey?: string) {
    return this.service.createVariant(user, id, dto, draftRevisionId, copyKey);
  }
  @Patch('variants/:id') @ApiBody({ schema: { type: 'object', example: swaggerExamples.catalogue.updateVariant } }) @Permissions('product.edit') updateVariant(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateVariantDto) { return this.service.updateVariant(user, id, dto); }
  @Post('variants/:id/archive') @ApiBody({ schema: { type: 'object', example: swaggerExamples.catalogue.archiveVariant } }) @Permissions('product.edit') archiveVariant(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ArchiveVariantDto) { return this.service.archiveVariant(user, id, dto); }
  @Get('admin/product-revisions/review') @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN) @Permissions('product.view') reviewQueue() { return this.service.listReview(); }
  @Get('admin/products/:id/detail')
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  @Permissions('product.view')
  @ApiOkResponse({
    description: 'Read-only vendor product detail for Admin. Internal UUIDs remain action keys; publicCode is the stable product identifier.',
    schema: {
      type: 'object',
      required: ['productId', 'publicCode', 'id', 'product'],
      properties: {
        productId: { type: 'string', description: 'Product database UUID.' },
        publicCode: { type: 'string', nullable: true, example: 'TA-GA-0318' },
        id: { type: 'string', description: 'Selected product revision UUID.' },
        versionNumber: { type: 'integer' },
        status: { type: 'string' },
        productName: { type: 'string' },
        product: { type: 'object', additionalProperties: true },
      },
    },
  })
  adminDetail(@Param('id') id: string) { return this.service.adminDetail(id); }
  @Get('admin/product-revisions/:revisionId/itinerary') @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN) @Permissions('product.view') adminItinerary(@Param('revisionId') revisionId: string) { return this.service.adminItinerary(revisionId); }
  @Put('admin/product-revisions/:revisionId/itinerary') @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN) @Permissions('product.edit') replaceAdminItinerary(@CurrentUser() user: AuthUser, @Param('revisionId') revisionId: string, @Body() body: Record<string, unknown>) { return this.service.replaceAdminItinerary(user, revisionId, body); }
  @Put('admin/product-revisions/:revisionId/location') @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN) @Permissions('product.edit') saveAdminLocation(@CurrentUser() user: AuthUser, @Param('revisionId') revisionId: string, @Body() body: Record<string, unknown>) { return this.service.saveAdminLocation(user, revisionId, body); }
  @Post('admin/product-revisions/:id/publish') @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN) @Permissions('product.publish') publish(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ProductQcPublishDto) { return this.service.review(user, id, 'publish', dto); }
  @Post('admin/product-revisions/:id/reject') @ApiBody({ schema: { type: 'object', example: swaggerExamples.catalogue.rejectRevision } }) @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN) @Permissions('product.publish') reject(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: RejectProductRevisionDto) { return this.service.review(user, id, 'reject', dto); }
}
