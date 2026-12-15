import { Body, Controller, Get, Header, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { PlatformCouponRedemptionsService } from './platform-coupon-redemptions.service';

class RedemptionPageDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10000) page?: number;
}

class ReportCouponRedemptionDto {
  @IsUUID('4') requestId!: string;
  @IsString() @MaxLength(80) bookingReference!: string;
  @IsString() @MaxLength(160) sourceReference!: string;
  @IsString() @MaxLength(13) amount!: string;
  @IsBoolean() alreadyCounted!: boolean;
}

class ReviewCouponRedemptionDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

@Controller('admin/platform-coupons/:couponId/redemptions')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
@Permissions('platform.coupon.view')
export class PlatformCouponRedemptionsController {
  constructor(private readonly service: PlatformCouponRedemptionsService) {}

  @Get() @Header('Cache-Control', 'private, no-store')
  list(@Param('couponId', ParseUUIDPipe) couponId: string, @Query() query: RedemptionPageDto) {
    return this.service.list(couponId, query.page ?? 1);
  }

  @Get(':id') @Header('Cache-Control', 'private, no-store')
  details(@CurrentUser() actor: AuthUser, @Param('couponId', ParseUUIDPipe) couponId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.details(actor, couponId, id);
  }

  @Post()
  submit(@CurrentUser() actor: AuthUser, @Param('couponId', ParseUUIDPipe) couponId: string, @Body() body: ReportCouponRedemptionDto) {
    return this.service.report(actor, couponId, body);
  }

  @Post(':id/review') @Roles(UserRole.SUPER_ADMIN)
  review(@CurrentUser() actor: AuthUser, @Param('couponId', ParseUUIDPipe) couponId: string,
    @Param('id', ParseUUIDPipe) id: string, @Body() body: ReviewCouponRedemptionDto) {
    return this.service.review(actor, couponId, id, body.decision, body.reason);
  }
}
