import { AgentCommercialModel, BookingMode, CommercialRuleKind, CommercialScopeType, CommercialStackingMode, PricingUnit, SupplierCommercialModel, TaxMode, TravellerType, VoyaRevenueModel } from '@prisma/client';
import { PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';

const DECIMAL = /^\d+(\.\d{1,4})?$/;
export class TravellerPriceDto { @IsEnum(TravellerType) travellerType!: TravellerType; @IsString() @Matches(DECIMAL) amount!: string; }
export class CreateCommercialVersionDto {
  @IsDateString() effectiveFrom!: string; @IsOptional() @IsDateString() effectiveTo?: string; @IsOptional() @IsEnum(SupplierCommercialModel) supplierModel?: SupplierCommercialModel; @IsOptional() @IsString() currency?: string; @IsOptional() @IsEnum(PricingUnit) pricingUnit?: PricingUnit; @IsOptional() @IsString() @Matches(DECIMAL) supplierBaseAmount?: string; @IsOptional() @IsString() @Matches(DECIMAL) supplierCommissionPercent?: string; @IsOptional() @IsEnum(BookingMode) bookingMode?: BookingMode; @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(525600) confirmationSlaMinutes?: number; @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => TravellerPriceDto) travellerPrices?: TravellerPriceDto[]; @IsOptional() @IsObject() sourcePayload?: Record<string, unknown>;
}
export class UpdateCommercialVersionDto extends PartialType(CreateCommercialVersionDto) {}
export class CommercialCategoryCityDto {
  @IsString() @Matches(/\S/) @MaxLength(120) category!: string;
  @IsString() @Matches(/\S/) @MaxLength(120) cityName!: string;
  @IsString() @Matches(/\S/) @MaxLength(120) stateName!: string;
  @IsString() @Matches(/\S/) @MaxLength(120) countryName!: string;
}
export class CreateCommercialRuleDto {
  @IsString() code!: string;
  @IsString() name!: string;
  @IsEnum(CommercialRuleKind) kind!: CommercialRuleKind;
  @IsEnum(CommercialScopeType) scopeType!: CommercialScopeType;
  @IsOptional() @IsString() vendorTenantId?: string;
  @IsOptional() @IsString() productId?: string;
  @IsOptional() @IsString() variantId?: string;
  @IsOptional() @IsString() ratePlanId?: string;
  @IsOptional() @IsString() agentGroupId?: string;
  @IsOptional() @IsString() agentTenantId?: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => CommercialCategoryCityDto) categoryCity?: CommercialCategoryCityDto;
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(120) agentTier?: string;
  @IsOptional() @IsString() distributionChannelId?: string;
}
export class CreateCommercialRuleVersionDto {
  @IsDateString() effectiveFrom!: string;
  @IsOptional() @IsDateString() effectiveTo?: string;
  @Type(() => Number) @IsInt() priority = 0;
  @IsOptional() @IsEnum(CommercialStackingMode) stackingMode?: CommercialStackingMode;
  @IsObject() config!: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(1000) proposalReason?: string;
}
export class CreateCommercialRuleWithVersionDto { @ValidateNested() @Type(() => CreateCommercialRuleDto) rule!: CreateCommercialRuleDto; @ValidateNested() @Type(() => CreateCommercialRuleVersionDto) version!: CreateCommercialRuleVersionDto; }
export class CreateAgentGroupDto { @IsString() code!: string; @IsString() name!: string; }
export class AgentGroupMemberDto { @IsString() agentTenantId!: string; }
export class QuoteTravellerDto { @IsEnum(TravellerType) travellerType!: TravellerType; @Type(() => Number) @IsInt() @Min(0) quantity!: number; }
export class CalculatorOptionsDto { @IsOptional() @IsString() @MaxLength(200) q?: string; }
export class PriceCalculatorOptionsDto extends CalculatorOptionsDto {
  @IsOptional() @IsString() @MaxLength(120) ratePlanId?: string;
}
export class CommercialRuleScopeOptionsDto extends CalculatorOptionsDto {
  @IsEnum(CommercialScopeType) scope!: CommercialScopeType;
}
export class QuoteDto { @IsString() ratePlanId!: string; @IsDateString() serviceDate!: string; @Type(() => Number) @IsInt() @Min(1) units = 1; @IsArray() @ValidateNested({ each: true }) @Type(() => QuoteTravellerDto) travellers!: QuoteTravellerDto[]; @IsOptional() @IsString() slotCode?: string; @IsOptional() @IsIn(['INDIAN', 'FOREIGN', 'SAARC']) visitorCategory?: 'INDIAN' | 'FOREIGN' | 'SAARC'; @IsOptional() @IsBoolean() visitorEligibilityVerified?: boolean; @IsOptional() @IsString() agentTenantId?: string; @IsOptional() @IsString() channel?: string; }
export class AdminPricePreviewDto extends QuoteDto {
  @IsOptional() @IsString() @Matches(/\S/) @MaxLength(120) previewAgentTier?: string;
  @IsOptional() @IsString() @MaxLength(100) commissionBoostVersionId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1_000_000) expectedBookings?: number;
  @IsOptional() @IsString() @MaxLength(120) previewSessionId?: string;
  @IsOptional() @IsBoolean() openDated?: boolean;
  @IsOptional() @IsBoolean() beforeAgencyTerms?: boolean;
}
export class VendorPromotionPreviewDto {
  @IsString() ratePlanId!: string;
  @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}$/) serviceDate!: string;
  @IsIn(['FIXED', 'PERCENT']) discountType!: 'FIXED' | 'PERCENT';
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(999999999) value!: number;
  @IsBoolean() stackWithPlatform!: boolean;
  @IsEnum(TravellerType) travellerType!: TravellerType;
  @IsInt() @Min(1) @Max(99) partySize!: number;
}
export type VoyaRevenueRuleConfig = { model: VoyaRevenueModel; fixedAmount?: string; percent?: string };
export type ChannelMarkupRuleConfig = { percent: string };
export type AgentCommercialRuleConfig = { model: AgentCommercialModel; markupAmount?: string; commissionPercent?: string; price?: string };
export type TaxRuleConfig = { mode: TaxMode; rate: string; taxableBase: 'AGENT_PRE_TAX' | 'SUPPLIER_BASIS' | 'VENDOR_PAYABLE' | 'EXPLICIT_BASE'; explicitBase?: string; accountableParty: 'VENDOR' | 'VOYA' | 'AGENT' | 'NONE'; roundingPolicy: 'HALF_UP' | 'HALF_EVEN' | 'DOWN' | 'UP' };
export type PromotionRuleConfig = { discountType: 'FIXED' | 'PERCENT'; value: string; funder: 'SUPPLIER' | 'VOYA' | 'AGENT' | 'SHARED'; applicationStage: 'PRE_TAX' | 'POST_TAX'; funding?: { vendorPercent: string; voyaPercent: string; agentPercent: string } };
export type FocRuleConfig = { enabled: boolean; qualifyingQuantity: number; freeQuantity: number; appliesTo: TravellerType; funder: 'SUPPLIER' | 'VOYA' | 'AGENT' | 'SHARED' };
export type AgentEligibilityRuleConfig = { decision: 'ALLOW' | 'DENY' };
export type CommercialRuleConfig = VoyaRevenueRuleConfig | ChannelMarkupRuleConfig | AgentCommercialRuleConfig | TaxRuleConfig | PromotionRuleConfig | FocRuleConfig | AgentEligibilityRuleConfig;
