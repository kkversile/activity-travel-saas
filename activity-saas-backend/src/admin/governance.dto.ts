import 'reflect-metadata';
import { DocumentReviewStatus, ProductType, VendorVerificationStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEmail, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { CreateProductDraftDto } from '../catalogue/catalogue.dto';
import { STAFF_ROLES, StaffRole } from '../common/staff-roles';

export class UpdatePlatformThemeDto {
  @IsIn(['voya-midnight', 'revspine-warm', 'lagoon', 'canopy']) theme!: 'voya-midnight' | 'revspine-warm' | 'lagoon' | 'canopy';
  @IsOptional() @Matches(/^#[\da-fA-F]{6}$/) page?: string;
  @IsOptional() @Matches(/^#[\da-fA-F]{6}$/) surface?: string;
  @IsOptional() @Matches(/^#[\da-fA-F]{6}$/) raised?: string;
  @IsOptional() @Matches(/^#[\da-fA-F]{6}$/) primary?: string;
  @IsOptional() @Matches(/^#[\da-fA-F]{6}$/) accent?: string;
}

export class CategoryMappingDto {
  @IsString() @Matches(/^(?:[A-Z0-9][A-Z0-9_]{0,63})?$/) code!: string;
  @ValidateIf((_object, value) => value !== null) @IsString() @MaxLength(64) previousCode!: string | null;
}

export class TaxonomyStatusDto {
  @IsOptional() @IsUUID() subcategoryId?: string;
  @IsBoolean() active!: boolean;
  @IsString() @MinLength(5) @MaxLength(500) reason!: string;
}

export class VendorVerificationDto {
  @IsEnum(VendorVerificationStatus) status!: VendorVerificationStatus;
  @IsOptional() @IsEnum(VendorVerificationStatus) expectedStatus?: VendorVerificationStatus;
  @IsOptional() @IsString() @MinLength(5) reason?: string;
}
export class VendorNoteDto {
  @IsString() @MaxLength(2000) note!: string;
  @IsUUID() requestId!: string;
}
export class DocumentReviewDto { @IsEnum(DocumentReviewStatus) status!: DocumentReviewStatus; @IsOptional() @IsString() @MinLength(5) reason?: string; }
export class UpdateRegistrationOfferTypeDto { @IsOptional() @IsString() @MinLength(2) @MaxLength(80) label?: string; @IsOptional() @IsBoolean() status?: boolean; @IsOptional() @IsInt() @Min(0) sortOrder?: number; }

export class AgentSuspensionDto { @IsString() @MinLength(5) reason!: string; }

export class AgentApplicationReviewDto {
  @IsDateString() expectedUpdatedAt!: string;
  @IsBoolean() gstinVerified!: boolean;
  @IsBoolean() panMatches!: boolean;
  @IsBoolean() membershipVerified!: boolean;
  @IsBoolean() directorKycVerified!: boolean;
  @IsString() @MaxLength(160) evidenceReference!: string;
  @IsString() @MaxLength(500) reason!: string;
  @IsOptional() @IsString() @MaxLength(100) tier?: string;
  @IsOptional() @IsIn(['WALLET_ONLY', 'CREDIT_LINE']) payment?: 'WALLET_ONLY' | 'CREDIT_LINE';
}

export class AgentApplicationDecisionDto extends AgentApplicationReviewDto {
  @IsIn(['APPROVE', 'REQUEST_DOCUMENTS', 'REJECT']) decision!: 'APPROVE' | 'REQUEST_DOCUMENTS' | 'REJECT';
}

export class CreateAdminDto { @IsString() @MinLength(2) @MaxLength(120) fullName!: string; @IsEmail() @MaxLength(254) email!: string; @IsString() @MinLength(8) @MaxLength(128) password!: string; }
export class InviteStaffDto extends CreateAdminDto { @IsIn(STAFF_ROLES) staffRole!: StaffRole; }
export class AssignStaffRoleDto {
  @IsIn(STAFF_ROLES) staffRole!: StaffRole;
  @ValidateIf((_object, value) => value !== null) @IsString() @MaxLength(80) expectedStaffRole!: string | null;
}
export class CreateVendorDto {
  @IsString() @MinLength(2) @MaxLength(160) vendorName!: string;
  @IsString() @MinLength(2) @MaxLength(120) ownerName!: string;
  @IsString() @MinLength(2) @MaxLength(120) cityName!: string;
  @IsString() @MinLength(7) @MaxLength(32) mobile!: string;
  @IsIn(['DIRECT_OPERATOR', 'ATTRACTION_VENUE', 'AGGREGATOR_DMC', 'GOVERNMENT_BODY']) supplierType!: string;
  @IsEmail() @MaxLength(254) email!: string;
  @IsIn(['COMMISSIONABLE', 'NET_RATE']) commercialModel!: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) commissionPercent?: number;
  @IsOptional() @IsString() @MaxLength(120) accountManagerName?: string;
  @IsOptional() @IsUUID() accountManagerId?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) offerTypeId?: string;
}
export class VendorCommercialChangeDto {
  @IsIn(['NET_RATE', 'COMMISSIONABLE']) supplierModel!: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) commissionPercent?: number;
  @IsOptional() @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) effectiveOn?: string;
  @IsString() @MinLength(5) @MaxLength(500) reason!: string;
}
export class VendorCommercialReviewDto { @IsOptional() @IsString() @MinLength(5) @MaxLength(500) reason?: string; }
export class VendorAccountManagerDto {
  @ValidateIf((_object, value) => value !== null) @IsUUID() managerId!: string | null;
  @ValidateIf((_object, value) => value !== null) @IsUUID() expectedManagerId!: string | null;
}
export class CommercialGuardrailConfigurationDto {
  @Type(() => Number) @IsNumber() @Min(0) @Max(100) minimumNetMarginPercent!: number;
  @Type(() => Number) @IsNumber() @Min(0) @Max(20) websiteGatewayFeePercent!: number;
  @Type(() => Number) @IsInt() @Min(1) expectedVersion!: number;
}
export class AdminCreateProductDraftDto extends CreateProductDraftDto {
  @IsString() @MinLength(1) tenantId!: string;
  @IsOptional() @IsIn(['NONE', 'PLUS_ONE', 'PLUS_TWO']) rankingBoost?: string;
  @IsOptional() @IsIn(['USE_PRICING_RULES', 'CUSTOM_RULE']) marginOverride?: string;
  @IsOptional() @IsIn(['PUBLISH_DIRECTLY', 'SEND_TO_QC']) approvalMode?: string;
  @IsOptional() @IsString() internalNote?: string;
}
export class CreatePlatformCouponDto {
  @IsString() @MinLength(3) @MaxLength(40) code!: string;
  @IsString() @MinLength(2) @MaxLength(160) name!: string;
  @IsIn(['PERCENT', 'FIXED']) discountType!: string;
  @IsString() @MinLength(1) discountValue!: string;
  @IsOptional() @IsString() discountCap?: string;
  @IsOptional() @IsString() minimumOrder?: string;
  @IsOptional() @IsString() budgetAmount?: string;
  @IsOptional() @IsBoolean() firstBookingOnly?: boolean;
  @IsOptional() @IsDateString() startsAt?: string;
  @IsOptional() @IsDateString() endsAt?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2147483647) maxRedemptions?: number;
}
export class CouponDecisionDto { @IsOptional() @IsString() @MinLength(3) reason?: string; }
export class CouponStatusDto { @IsIn(['PAUSED', 'ACTIVE']) status!: string; }
export class ProductTestDataDto {
  @IsBoolean() isTestData!: boolean;
}

export class ProductVisibilityQueryDto {
  @IsOptional() @IsIn(['true', 'false']) hideTestData?: 'true' | 'false';
}

export const adminProductTabs = ['ALL', 'LIVE', 'IN_QC', 'NEEDS_CHANGES', 'PAUSED'] as const;
export type AdminProductTab = typeof adminProductTabs[number];

export class AdminProductListQueryDto extends ProductVisibilityQueryDto {
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() vendorId?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsIn(adminProductTabs) tab?: AdminProductTab;
  @IsOptional() @IsEnum(ProductType) type?: ProductType;
  @IsOptional() @IsString() @MaxLength(256) city?: string;
  @IsOptional() @IsString() @MaxLength(256) category?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}
export class ResetAdminPasswordDto { @IsString() @MinLength(8) @MaxLength(128) password!: string; }
export class UpdateAdminStatusDto { @IsBoolean() active!: boolean; }
export class EligibilityInspectDto {
  @IsString() agentTenantId!: string;
  @IsString() ratePlanId!: string;
  @IsString() sessionId!: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => EligibilityInspectTravellerDto) travellers!: EligibilityInspectTravellerDto[];
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) units?: number;
  @IsOptional() @IsDateString() now?: string;
}
export class EligibilityInspectTravellerDto { @IsString() travellerType!: string; @Type(() => Number) @IsInt() @Min(0) quantity!: number; }

export class InviteAgencyDto {
  @IsString() @MinLength(2) @MaxLength(160) agencyName!: string;
  @IsEmail() @MaxLength(254) email!: string;
}
