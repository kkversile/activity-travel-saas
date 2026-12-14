import { CancellationFinancialState, CancellationInitiator, CancellationReasonCategory, RefundFunder, RefundReviewDecision } from '@prisma/client';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from 'class-validator';

const INR_DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

export class CancellationPreviewDto {
  @IsOptional() @IsString() reason?: string;
}

export class AgentCancellationDto {
  @IsString() expectedCancellationFingerprint!: string;
  @IsEnum(CancellationReasonCategory) reasonCategory!: CancellationReasonCategory;
  @IsString() reason!: string;
  @IsBoolean() acknowledged = false;
}

export class OperationalCancellationDto {
  @IsOptional() @IsBoolean() noShow?: boolean;
  @IsOptional() @IsInt() @Min(1) expectedBookingVersion?: number;
  @IsEnum(CancellationReasonCategory) reasonCategory!: CancellationReasonCategory;
  @IsString() reason!: string;
}

export class RefundConfirmDto {
  @IsString() externalReference!: string;
  @IsOptional() @IsString() note?: string;
  @IsOptional() @IsEnum(RefundFunder) funder?: RefundFunder;
}

export class RefundFailDto {
  @IsString() reason!: string;
}

export class DecideRefundReviewDto {
  @IsEnum(RefundReviewDecision) decision!: RefundReviewDecision;
  @IsInt() @Min(1) expectedVersion!: number;
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class FinancialResolutionDto {
  @IsString() @Matches(INR_DECIMAL, { message: 'cancellationCharge must be a non-negative decimal with at most 2 fractional digits' }) cancellationCharge!: string;
  @IsString() @Matches(INR_DECIMAL, { message: 'refundEntitlement must be a non-negative decimal with at most 2 fractional digits' }) refundEntitlement!: string;
  @IsString() reason!: string;
}

class BookingScopedQueryDto {
  @IsOptional() @IsUUID() bookingId?: string;
}

export class AdminRefundListQueryDto extends BookingScopedQueryDto {
  @IsOptional() @IsIn(['automatic-failures']) scope?: 'automatic-failures';
}

export class AdminCancellationListQueryDto extends BookingScopedQueryDto {
  @IsOptional() @IsEnum(CancellationFinancialState) financialState?: CancellationFinancialState;
  @IsOptional() @IsEnum(CancellationInitiator) initiator?: CancellationInitiator;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) createdFrom?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) createdTo?: string;
}
