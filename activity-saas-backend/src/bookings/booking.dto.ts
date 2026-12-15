import { vendorQueues, type VendorQueue } from './vendor-booking-queues';
import { adminBookingSources, adminBookingViews, type AdminBookingSource, type AdminBookingView } from './admin-booking-views';
import { BookingMode, BookingRecordType, BookingStatus, DistributionChannelType, TravellerType } from '@prisma/client';
import { AddOnSelectionsDto } from '../common/add-on-selections.dto';
import { pickupOptions, type PickupOption } from '../common/pickup-options';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEmail, IsEnum, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, Max, Min, IsNumber, MaxLength, ValidateNested } from 'class-validator';

export class BookingTravellerDetailDto {
  @IsOptional() @IsBoolean() reviewWhatsApp?: boolean;
  @IsEnum(TravellerType) travellerType!: TravellerType;
  @Type(() => Number) @IsInt() @Min(1) quantity = 1;
  @IsOptional() @IsString() fullName?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(130) age?: number;
  @IsOptional() @IsNumber() @Min(0.1) @Max(500) weightKg?: number;
  @IsOptional() @IsNumber() @Min(1) @Max(300) heightCm?: number;
  @IsOptional() @IsBoolean() canSwim?: boolean;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() phone?: string;
  @IsOptional() @IsBoolean() isLead?: boolean;
  @IsOptional() @IsObject() answers?: Record<string, unknown>;
}

export class BookingPreviewDto extends AddOnSelectionsDto {
  @IsString() ratePlanId!: string;
  @IsOptional() @IsString() sessionId?: string;
  @IsOptional() @IsBoolean() openDated?: boolean;
  @IsOptional() @IsBoolean() guestRestrictionsAcknowledged?: boolean;
  @IsOptional() @IsString() experienceMasterId?: string;
  @IsOptional() @IsUUID('4') searchAttemptId?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => BookingTravellerDetailDto) travellers!: BookingTravellerDetailDto[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) units?: number;
  @IsOptional() @IsString() sourceQuoteFingerprint?: string;
  @IsOptional() @IsString() sourceFinalAmount?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => BookingTravellerDetailDto) travellerDetails?: BookingTravellerDetailDto[];
  @IsOptional() @IsObject() pickupDetails?: Record<string, unknown>;
  @IsOptional() @IsIn(pickupOptions) pickupOption?: PickupOption;
  @IsOptional() @IsObject() bookingAnswers?: Record<string, unknown>;
  @IsOptional() @IsIn(['INDIAN', 'FOREIGN', 'SAARC']) visitorCategory?: 'INDIAN' | 'FOREIGN' | 'SAARC';
  @IsOptional() @IsBoolean() visitorEligibilityVerified?: boolean;
}

export class BookingCreateDto extends BookingPreviewDto {
  @IsString() expectedQuoteFingerprint!: string;
  @IsString() expectedCancellationPolicyFingerprint!: string;
  @IsString() expectedContextFingerprint!: string;
  @IsBoolean() priceChangeAcknowledged = false;
  @IsBoolean() cancellationPolicyAcknowledged = false;
  @IsString() customerName!: string;
  @IsOptional() @IsEmail() customerEmail?: string;
}

export class BookingListQueryDto {
  @IsOptional() @IsIn([...vendorQueues]) queue?: VendorQueue;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsIn([...adminBookingViews]) view?: AdminBookingView;
  @IsOptional() @IsIn(['1']) counts?: string;
  @IsOptional() @IsIn(['1']) filterOptions?: string;
  @IsOptional() @IsUUID() outletId?: string;
  @IsOptional() @IsEnum(BookingStatus) status?: BookingStatus;
  @IsOptional() @IsIn(['REJECTED']) statusGroup?: 'REJECTED';
  @IsOptional() @IsEnum(BookingRecordType) recordType?: BookingRecordType;
  @IsOptional() @IsEnum(BookingMode) bookingMode?: BookingMode;
  @IsOptional() @IsString() vendorTenantId?: string;
  @IsOptional() @IsString() agentTenantId?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) to?: string;
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsString() channel?: string;
  @IsOptional() @IsEnum(DistributionChannelType) channelType?: DistributionChannelType;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class AdminBookingListQueryDto extends BookingListQueryDto {
  @IsOptional() @IsIn(['1']) confirmationDueSoon?: string;
  @IsOptional() @IsIn(adminBookingSources) bookingSource?: AdminBookingSource;
}

export class BookingNoteDto {
  @IsString() @MaxLength(2000) note!: string;
  @IsUUID() requestId!: string;
}

export class PartnerVoucherResendDto {
  @IsUUID() requestId!: string;
}

export class BookingReassignDto {
  @IsString() @MaxLength(2000) reason!: string;
  @IsString() @MaxLength(128) ratePlanId!: string;
  @IsString() @MaxLength(128) sessionId!: string;
  @IsInt() @Min(1) expectedVersion!: number;
}

export class BookingDecisionDto {
  @IsString() reason!: string;
}
