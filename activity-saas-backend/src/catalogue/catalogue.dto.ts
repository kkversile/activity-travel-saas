import { BookingMode, BookingQuestionType, CapacityUnit, ChargeType, EvidenceMatchMode, FulfilmentEvidenceKind, FulfilmentMode, MeetingModel, MediaKind, OperatingModel, PricingUnit, ProductRevisionStatus, ProductType, SupplierCommercialModel, TravellerType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { canonicalDuration, DURATION_UNITS, MONEY_AMOUNT_PATTERN, MONEY_AMOUNT_GUIDANCE } from '../common/product-import-contract';
import { ApiProperty, OmitType, PartialType } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsDefined, IsEnum, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUrl, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { vendorSlotLengths } from '../common/vendor-editor-rules';
import { productQcChecks } from './product-qc-checklist';

import { cloneReviewSections, type CloneReviewSection } from './product-clone-review';

const cloneText = /^(?=.*\S)[^\x00-\x1f\x7f]+$/;

export class CloneProductDto {
  @ApiProperty({ example: 'rev-munnar-7' })
  @IsString() @Matches(cloneText) @MaxLength(128)
  sourceRevisionId!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-16T08:30:00.000Z' })
  @IsDateString({ strict: true, strictSeparator: true })
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/)
  sourceUpdatedAt!: string;

  @ApiProperty({ example: 'Adventure Zip Line - Thekkady', minLength: 10, maxLength: 80 })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString() @Matches(/^[^\x00-\x1f\x7f]+$/) @MinLength(10) @MaxLength(80)
  productName!: string;

  @ApiProperty({ example: 'India' })
  @IsString() @Matches(cloneText) @MaxLength(100)
  countryName!: string;

  @ApiProperty({ example: 'Kerala' })
  @IsString() @Matches(cloneText) @MaxLength(100)
  stateName!: string;

  @ApiProperty({ example: 'Thekkady' })
  @IsString() @Matches(cloneText) @MaxLength(100)
  cityName!: string;
}

export class ConfirmCloneReviewDto {
  @IsIn(cloneReviewSections)
  section!: CloneReviewSection;

  @IsString() @Matches(cloneText) @MaxLength(128)
  revisionId!: string;

  @IsDateString({ strict: true, strictSeparator: true })
  revisionUpdatedAt!: string;
}

export class ProductFulfilmentPolicyDto {
  @IsOptional() @IsEnum(FulfilmentMode) mode?: FulfilmentMode;
  @IsOptional() @IsArray() @IsEnum(FulfilmentEvidenceKind, { each: true }) requiredEvidenceKinds?: FulfilmentEvidenceKind[];
  @IsOptional() @IsEnum(EvidenceMatchMode) evidenceMatchMode?: EvidenceMatchMode;
  @IsOptional() @IsBoolean() reviewRequired?: boolean;
  @IsOptional() @IsString() emergencyContactName?: string;
  @IsOptional() @IsString() emergencyContactPhone?: string;
  @IsOptional() @IsString() emergencyContactEmail?: string;
  @IsOptional() @IsString() operationsContactName?: string;
  @IsOptional() @IsString() operationsContactPhone?: string;
  @IsOptional() @IsString() operationsContactEmail?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) voucherNotes?: string[];
}

export class ProductRevisionDto {
  @IsString() productName!: string;
  @IsEnum(ProductType) type!: ProductType;
  @IsString() subType!: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsEnum(MeetingModel) meetingModel?: MeetingModel;
  @IsOptional() @IsString() meetingPoint?: string | null;
  @IsOptional() @IsObject() sourcePayload?: Record<string, unknown>;
  @IsString() description!: string;
  @IsOptional() @IsString() shortDescription?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) terms?: string[];
  @IsOptional() @IsArray() faqs?: Array<{ question: string; answer: string }>;
  @IsOptional() @IsArray() @IsString({ each: true }) highlights?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) channels?: string[];
  @IsOptional() @Type(() => Number) @IsInt() highlightedPriority?: number;
  @IsOptional() @IsBoolean() isHotelLinked?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) attachedHotelIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) howToRedeem?: string[];
  @IsOptional() @IsString() subCategory?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) persuasions?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) labels?: string[];
  @IsOptional() @Type(() => Number) @IsInt() rank?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5) starRating?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) safetyMeasures?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) importantInfo?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) thingsToCarry?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) additionalInfo?: string[];
  @IsOptional() @IsString() metaname?: string;
  @IsOptional() @IsString() cityCode?: string;
  @IsOptional() @Type(() => Number) @IsNumber() lat?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber() lon?: number | null;
  @IsOptional() @IsString() address?: string | null;
  @IsString() cityName!: string;
  @IsString() countryName!: string;
  @IsString() stateName!: string;
  @IsOptional() @IsString() durationValue?: string;
  @IsOptional() @Transform(({ value }) => canonicalDuration(value)) @IsIn([...DURATION_UNITS, '']) durationUnit?: string;
  @IsOptional() @IsString() guideIncluded?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) guideLanguages?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) included?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) notIncluded?: string[];
  @IsOptional() @IsString() endPoint?: string;
  @IsOptional() @IsString() thingsToKnow?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) accessibility?: string[];
  @IsOptional() @IsBoolean() followItinerary?: boolean;
  @IsOptional() @IsString() voucherCodeSource?: string;
  @IsOptional() @IsString() voucherAcceptedAs?: string;
  @IsOptional() @IsString() voucherInstructions?: string;
  @IsOptional() @IsString() cancellationPreset?: string;
  @IsOptional() @IsString() travellerDetails?: string;
  @IsOptional() @IsString() amendmentPolicy?: string;
  @IsOptional() @ValidateNested() @Type(() => ProductFulfilmentPolicyDto) fulfilmentPolicy?: ProductFulfilmentPolicyDto;
}

export class RevisionItineraryStopDto {
  @IsString() @Matches(/\S/) stopName!: string;
  @IsInt() @Min(1) @Max(2147483647) stayDurationMinutes!: number;
  @IsOptional() @IsString() stopType?: string;
  @IsOptional() @IsInt() @Min(0) @Max(2147483647) travelTimeToNextMinutes?: number;
  @IsOptional() @IsString() ticketPolicy?: string;
  @IsOptional() @IsString() replacementStop?: string;
}

export class UpdateProductRevisionDto extends PartialType(ProductRevisionDto) {
  @ValidateIf((_, value) => value !== undefined) @IsArray() @ValidateNested({ each: true }) @Type(() => RevisionItineraryStopDto)
  itineraryStops?: RevisionItineraryStopDto[];
  @IsOptional() @ValidateNested() @Type(() => ProductFulfilmentPolicyDto) fulfilmentPolicy?: ProductFulfilmentPolicyDto;
}

export class CreateProductDto {
  @IsString() productCode!: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{3}$/) currency?: string;
  @IsDefined() @ValidateNested() @Type(() => ProductRevisionDto) initialRevision!: ProductRevisionDto;
}

export class CreateProductDraftDto {
  @IsString() @MinLength(2) productName!: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{3}$/) currency?: string;
  @IsEnum(ProductType) type!: ProductType;
  @IsString() @MinLength(2) subType!: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() subCategory?: string;
  @IsOptional() @IsString() shortDescription?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) highlights?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) channels?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) terms?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) importantInfo?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) thingsToCarry?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) safetyMeasures?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) additionalInfo?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) howToRedeem?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) labels?: string[];
  @IsOptional() @IsString() metaname?: string;
  @IsOptional() @IsString() cityName?: string;
  @IsOptional() @IsString() stateName?: string;
  @IsOptional() @IsString() countryName?: string;
  @IsOptional() @IsString() address?: string;
  @IsOptional() @Type(() => Number) @IsNumber() lat?: number;
  @IsOptional() @Type(() => Number) @IsNumber() lon?: number;
  @IsOptional() @IsEnum(MeetingModel) meetingModel?: MeetingModel;
  @IsOptional() @IsString() meetingPoint?: string;
  @IsOptional() @IsString() durationValue?: string;
  @IsOptional() @Transform(({ value }) => canonicalDuration(value)) @IsIn([...DURATION_UNITS, '']) durationUnit?: string;
  @IsOptional() @IsString() guideIncluded?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) guideLanguages?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) included?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) notIncluded?: string[];
  @IsOptional() @IsString() endPoint?: string;
  @IsOptional() @IsString() thingsToKnow?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) accessibility?: string[];
  @IsOptional() @IsBoolean() followItinerary?: boolean;
  @IsOptional() @IsString() voucherCodeSource?: string;
  @IsOptional() @IsString() voucherAcceptedAs?: string;
  @IsOptional() @IsString() voucherInstructions?: string;
  @IsOptional() @IsString() cancellationPreset?: string;
  @IsOptional() @IsString() travellerDetails?: string;
  @IsOptional() @IsString() amendmentPolicy?: string;
  @IsOptional() @IsObject() sourcePayload?: Record<string, unknown>;
  /** Only the browser workbook/JSON importer sets these fields. */
  @IsOptional() @IsBoolean() importMode?: boolean;
  @IsOptional() @IsString() sourceImportKey?: string;
}

export class UpdateProductCurrencyDto {
  @IsString() @Matches(/^[A-Za-z]{3}$/) currency!: string;
}

/**
 * The JSON import deliberately keeps row fields open-ended. The import
 * service validates the cross-sheet references and maps the row fields to the
 * canonical catalogue APIs, while this DTO still rejects unknown top-level
 * sections through the global ValidationPipe.
 */
const MONEY = MONEY_AMOUNT_PATTERN;

export class ImportProductJsonDto {
  @IsOptional() @IsArray() @IsString({ each: true }) README?: string[];
  @IsOptional() @IsArray() @IsObject({ each: true }) Basic_Info?: Array<Record<string, unknown>>;
  @IsOptional() @IsArray() @IsObject({ each: true }) Experience?: Array<Record<string, unknown>>;
  @IsOptional() @IsArray() @IsObject({ each: true }) Options?: Array<Record<string, unknown>>;
  @IsOptional() @IsArray() @IsObject({ each: true }) Rate_Plans?: Array<Record<string, unknown>>;
  @IsOptional() @IsArray() @IsObject({ each: true }) Availability?: Array<Record<string, unknown>>;
  @IsOptional() @IsArray() @IsObject({ each: true }) Media?: Array<Record<string, unknown>>;
  @IsOptional() @IsArray() @IsObject({ each: true }) Booking_Questions?: Array<Record<string, unknown>>;
  @IsOptional() @IsArray() @IsObject({ each: true }) Fulfilment?: Array<Record<string, unknown>>;
  @IsOptional() @IsArray() @IsObject({ each: true }) Ticket_Types?: Array<Record<string, unknown>>;
}

export class ImportProductBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => ImportProductJsonDto)
  products!: ImportProductJsonDto[];
}

export class VendorBulkRateUpdateRowDto {
  @IsString() productCode!: string;
  @IsString() optionCode!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) validFrom!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) @IsDateString({ strict: true }) validTo!: string;
  @IsOptional() @IsEnum(PricingUnit) pricingUnit?: PricingUnit;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsEnum(BookingMode) bookingMode?: BookingMode;
  @IsOptional() @IsEnum(SupplierCommercialModel) supplierModel?: SupplierCommercialModel;
  @IsOptional() @IsString() @Matches(MONEY, {message: MONEY_AMOUNT_GUIDANCE}) adultSellInr?: string;
  @IsOptional() @IsString() @Matches(MONEY, {message: MONEY_AMOUNT_GUIDANCE}) childSellInr?: string;
  @IsOptional() @IsString() @Matches(MONEY, {message: MONEY_AMOUNT_GUIDANCE}) seniorSellInr?: string;
  @IsOptional() @IsString() @Matches(MONEY, {message: MONEY_AMOUNT_GUIDANCE}) baseSellInr?: string;
  @IsOptional() @IsString() @Matches(MONEY, {message: MONEY_AMOUNT_GUIDANCE}) mrpInr?: string;
  @IsOptional() @IsString() @Matches(MONEY, {message: MONEY_AMOUNT_GUIDANCE}) supplierBaseAmount?: string;
}

export class VendorBulkRateUpdateDto {
  /** Reuse for response-loss retries; choose a new UUID for an intentional new submission. */
  @IsOptional() @IsUUID() submissionId?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => VendorBulkRateUpdateRowDto)
  rows!: VendorBulkRateUpdateRowDto[];
}

export class CreateProductRevisionDto {
  @IsOptional() @IsString() sourceRevisionId?: string;
}

export class BookingQuestionDto {
  @IsString() code!: string;
  @IsString() label!: string;
  @IsOptional() @IsString() helpText?: string;
  @IsEnum(BookingQuestionType) type!: BookingQuestionType;
  @IsOptional() @IsBoolean() required?: boolean;
  @IsOptional() @IsArray() options?: unknown[];
  @IsOptional() @IsBoolean() appliesPerTraveller?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) rank?: number;
}

export class UpdateBookingQuestionDto extends PartialType(BookingQuestionDto) {}

export class ProductQueryDto {
  @IsOptional() @IsString() outletId?: string;
  @IsOptional() @IsEnum(ProductRevisionStatus) revisionStatus?: ProductRevisionStatus;
  @IsOptional() @IsString() search?: string;
}

export type ListingStatusFilter = 'LIVE' | 'REVIEW' | 'DRAFT' | 'SUSPENDED' | 'ARCHIVED';

export class ProductListingQueryDto {
  @IsOptional() @IsString() outletId?: string;
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsEnum(['LIVE', 'REVIEW', 'DRAFT', 'SUSPENDED', 'ARCHIVED'] as const) status?: ListingStatusFilter;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}

export class ProductMediaDto {
  @IsEnum(MediaKind) kind!: MediaKind;
  @IsOptional() @IsUrl() externalUrl?: string;
  @IsOptional() @IsString() fileAssetId?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() seoTitle?: string;
  @IsOptional() @IsString() seoDescription?: string;
  @IsOptional() @IsString() sourceType?: string;
  @IsOptional() @IsUrl() sourceUrl?: string;
  @IsOptional() @IsString() rightsStatus?: string;
  @IsOptional() @IsString() rightsNote?: string;
  @IsOptional() @IsString() providerPlaceId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) rank?: number;
}

export class ProductMediaUploadDto {
  @IsOptional() @IsUUID('4') uploadId?: string;
  @IsEnum(MediaKind) kind!: MediaKind;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsString() seoTitle?: string;
  @IsOptional() @IsString() seoDescription?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) rank?: number;
}

export class UpdateProductMediaRankDto {
  @Type(() => Number) @IsInt() @Min(1) rank!: number;
}

export class VariantDto {
  @IsString() variantCode!: string;
  @IsString() name!: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) durationMinutes?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) minPax?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) maxPax?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) cutOffMinutes?: number;
  @IsOptional() @IsString() privateShared?: string;
  @IsOptional() @IsString() vehicleType?: string;
  @IsOptional() @IsBoolean() pickupIncluded?: boolean;
  @IsOptional() @IsString() pickupType?: string;
  @IsOptional() @IsString() pickupInput?: string;
  @IsOptional() @IsString() pickupTimings?: string;
  @IsOptional() @IsBoolean() dropoffIncluded?: boolean;
  @IsOptional() @IsString() dropoffTimings?: string;
  @IsOptional() @IsBoolean() mealIncluded?: boolean;
  @IsOptional() @IsString() mealType?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) menu?: string[];
  @IsOptional() @IsString() mealVariety?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) pointsOfInterest?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) inclusions?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) exclusions?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) suitableFor?: string[];
  @IsOptional() @IsObject() sourcePayload?: Record<string, unknown>;
}

export class UpdateVariantDto extends PartialType(OmitType(VariantDto, ['variantCode'] as const)) {
  @IsDefined() @Type(() => Number) @IsInt() @Min(1) expectedVersion!: number;
}

export class ArchiveVariantDto {
  @IsDefined() @Type(() => Number) @IsInt() @Min(1) expectedVersion!: number;
}

export class ProductQcPublishDto {
  @IsOptional() @IsArray() @ArrayMaxSize(productQcChecks.length) @IsString({ each: true }) checklist?: string[];
  @IsOptional() @IsString() @MaxLength(1000) rateParityNote?: string;
}
export class ProductQcDecisionDto extends ProductQcPublishDto {
  @IsIn(['publish', 'request-changes', 'reject']) decision!: 'publish' | 'request-changes' | 'reject';
  @IsOptional() @IsString() reason?: string;
}
export class RejectProductRevisionDto { @IsString() @MinLength(5) reason!: string; }

export class ActivityTravellerPriceDto {
  @IsEnum(TravellerType) travellerType!: TravellerType;
  @IsString() @Matches(MONEY) amount!: string;
}

export class ActivityAvailabilitySlotDto {
  @IsString() slotCode!: string;
  @IsOptional() @IsString() label?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100000) defaultCapacity?: number | null;
  @IsString() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) startTime!: string;
  @IsOptional() @IsString() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) endTime?: string;
}

export class ActivitySlotPatternDto {
  @IsString() from!: string;
  @IsString() to!: string;
  @IsInt() @Min(5) @Max(240) interval!: number;
}
class ScheduleBreakDto {
  @IsString() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) from!: string;
  @IsString() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) to!: string;
}
class SlotGenerationDto {
  @IsIn(vendorSlotLengths) interval!: number;
  @IsArray() @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => ScheduleBreakDto) breaks!: ScheduleBreakDto[];
}
export class ActivityAvailabilityDto {
  @IsOptional() @IsObject() @ValidateNested() @Type(() => SlotGenerationDto) slotGeneration?: SlotGenerationDto;
  @IsOptional() @ValidateNested() @Type(() => ActivitySlotPatternDto) slotPattern?: ActivitySlotPatternDto;
  @IsOptional() @IsBoolean() durationFromOption?: boolean;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) operatingStart?: string;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) operatingEnd?: string;
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) dateLevelCutoffTime?: string;
  @IsOptional() @IsString() scheduleCode?: string;
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsEnum(OperatingModel) operatingModel?: OperatingModel;
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsDateString() effectiveFrom?: string;
  @IsOptional() @IsDateString() effectiveTo?: string;
  @IsOptional() @IsArray() @IsString({ each: true }) operatingDays?: string[];
  @IsOptional() @IsEnum(CapacityUnit) capacityUnit?: CapacityUnit;
  /** PERSON/BOOKING uses one shared inventory pool per session; UNIT uses resource capacity. */
  @IsOptional() @IsIn(['SESSION_SHARED', 'RESOURCE_POOL']) capacityScope?: 'SESSION_SHARED' | 'RESOURCE_POOL';
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) defaultCapacity?: number;
  @IsOptional() @IsBoolean() updateCapacity?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) slotCodes?: string[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ActivityAvailabilitySlotDto) slots?: ActivityAvailabilitySlotDto[];
}

export class ActivityCancellationRuleDto {
  @Type(() => Number) @IsInt() @Min(0) minDaysBefore!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) maxDaysBefore?: number;
  @IsString() @Matches(MONEY) chargeValue!: string;
  @IsEnum(ChargeType) chargeType!: ChargeType;
}

export class ActivityVisitorPriceDto {
  @IsOptional() @IsObject() categoryMrp?: Partial<Record<import('../common/visitor-rates').VisitorBand, string>>;
  @IsEnum(TravellerType) travellerType!: TravellerType;
  @IsString() @Matches(MONEY) indian!: string;
  @IsString() @Matches(MONEY) foreign!: string;
  @IsOptional() @IsString() @Matches(MONEY) saarc?: string;
}

export const visitorEligibilityBases = ['NATIONALITY', 'RESIDENCY'] as const;
export const visitorVerificationModes = ['NONE', 'DOCUMENT_AT_BOOKING', 'CHECK_IN', 'BOTH'] as const;
export type VisitorEligibilityBasis = typeof visitorEligibilityBases[number];
export type VisitorVerificationMode = typeof visitorVerificationModes[number];

export class ActivityCommissionBoostDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(40) percent!: number;
  @IsOptional() @IsDateString({ strict: true }) from?: string;
  @IsOptional() @IsDateString({ strict: true }) to?: string;
  @IsOptional() @IsArray() @IsIn(['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], { each: true }) weekdays?: string[];
}

class VendorPricePreviewRow {
  @IsEnum(TravellerType) ticket!: TravellerType;
  @IsIn(['indian', 'foreign', 'saarc']) band!: 'indian' | 'foreign' | 'saarc';
  @IsString() @Matches(MONEY) amount!: string;
  @IsOptional() @IsString() @Matches(MONEY) mrp?: string;
}

export class VendorRatePricePreviewDto {
  @IsOptional() @IsString() @MaxLength(128) variantId?: string;
  @IsOptional() @IsString() @MaxLength(128) ratePlanId?: string;
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) serviceDate!: string;
  @IsEnum(PricingUnit) pricingUnit!: PricingUnit;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(40) commissionPercent?: number;
  @IsOptional() @IsIn(['NET_RATE', 'COMMISSIONABLE']) expectedSupplierModel?: SupplierCommercialModel;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(18)
  @ValidateNested({ each: true }) @Type(() => VendorPricePreviewRow)
  rows!: VendorPricePreviewRow[];
}

export class ActivityPriceOptionDto {
  @IsOptional() @IsBoolean() editorV2?: boolean;
  @IsOptional() @IsObject() ticketMrp?: Record<string, string>;
  @IsOptional() @ValidateNested() @Type(() => ActivityCommissionBoostDto) commissionBoost?: ActivityCommissionBoostDto | null;
  @IsOptional() @IsObject() amendmentTerms?: import('../common/amendment-terms').AmendmentTerms;
  @IsOptional() @IsObject() refundPolicy?: import('../common/activity-refund-policy').ActivityRefundPolicy;
  @IsOptional() @IsBoolean() agreementPricing?: boolean;
  @IsOptional() @IsIn(['NET_RATE', 'COMMISSIONABLE']) expectedSupplierModel?: SupplierCommercialModel;
  @IsString() variantId!: string;
  /** Explicit existing offer; ownership and contract protection are checked server-side. */
  @IsOptional() @IsString() ratePlanId?: string;
  /** PATCH merges only supplied fields against each existing date segment. */
  @IsOptional() @IsIn(['PATCH']) updateMode?: 'PATCH';
  @ValidateIf(option => option.updateMode !== 'PATCH' || option.pricingUnit !== undefined) @IsEnum(PricingUnit) pricingUnit!: PricingUnit;
  @IsOptional() @IsArray() @IsEnum(TravellerType, { each: true }) removeTravellerTypes?: TravellerType[];
  @IsOptional() @IsArray() @IsEnum(TravellerType, { each: true }) removeVisitorTypes?: TravellerType[];
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsEnum(SupplierCommercialModel) supplierModel?: SupplierCommercialModel;
  @IsOptional() @IsEnum(BookingMode) bookingMode?: BookingMode;
  @IsOptional() @IsDateString() effectiveFrom?: string;
  @IsOptional() @IsDateString() effectiveTo?: string;
  /** IANA timezone used when resolving weekday/date-slot pricing. */
  @IsOptional() @IsString() timezone?: string;
  @IsOptional() @IsString() @Matches(MONEY) supplierBaseAmount?: string;
  @IsOptional() @IsString() @Matches(MONEY) supplierCommissionPercent?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) minPax?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) maxPax?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) maxPassengersPerResource?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) cutOffMinutes?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) expectedVersion?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) confirmationSlaMinutes?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) pricingDays?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) pricingSlotCodes?: string[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ActivityTravellerPriceDto) travellerPrices?: ActivityTravellerPriceDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ActivityVisitorPriceDto) visitorPrices?: ActivityVisitorPriceDto[];
  @IsOptional() @IsIn(visitorEligibilityBases) visitorEligibilityBasis?: VisitorEligibilityBasis;
  @IsOptional() @IsIn(visitorVerificationModes) visitorVerificationMode?: VisitorVerificationMode;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ActivityCancellationRuleDto) cancellationRules?: ActivityCancellationRuleDto[];
  /** Prototype commercial fields retained in the version source payload. */
  @IsOptional() @IsIn(['YES', 'NO']) mrpMode?: 'YES' | 'NO';
  /** Published MRP / gate price used to ensure every sell price stays within the supplier's public price. */
  @IsOptional() @IsString() @Matches(MONEY) mrpAmount?: string;
  @IsOptional() @IsString() mrpProof?: string;
  @IsOptional() @IsArray() @IsObject({ each: true }) ratePeriods?: Array<Record<string, unknown>>;
  @IsOptional() @IsIn(['SLOT', 'DATE', 'OPEN']) availabilityBookingType?: 'SLOT' | 'DATE' | 'OPEN';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) openDatedValidityDays?: number;
  @IsOptional() @IsArray() @IsDateString({}, { each: true }) availabilityBlackouts?: string[];
  @IsOptional() @IsObject() availabilityBlackoutReasons?: Record<string, string>;
  @IsOptional() @IsString() blackoutScheduleId?: string;
  @IsOptional() @IsInt() @Min(1) expectedBlackoutScheduleVersion?: number;
  /** Calendar status by ISO date, persisted with the version so the builder can restore Open/Low/Sold out/Blackout. */
  @IsOptional() @IsObject() availabilityStates?: Record<string, 'OPEN' | 'LOW' | 'SOLD_OUT' | 'BLACKOUT'>;
  @IsOptional() @ValidateNested() @Type(() => ActivityAvailabilityDto) availability?: ActivityAvailabilityDto;
}

export class OpenDatedLimitsDto {
  @IsUUID() revisionId!: string;
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(1) @Max(2147483647) dailyTicketSalesLimit?: number;
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(1) @Max(2147483647) dailyVisitorLimit?: number;
}

export class ActivityPricesAvailabilityDto {
  @IsOptional() @IsBoolean() hasDifferentialVisitorPricing?: boolean;
  @ValidateIf((_, value) => value !== undefined) @IsObject() @ValidateNested() @Type(() => OpenDatedLimitsDto)
  openDatedLimits?: OpenDatedLimitsDto;
  @IsArray() @ValidateNested({ each: true }) @Type(() => ActivityPriceOptionDto) options!: ActivityPriceOptionDto[];
}
