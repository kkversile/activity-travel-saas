import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { BookingRescheduleService } from './booking-reschedule.service';

class RescheduleDateDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date!: string;
}

class RescheduleRequestDto {
  @IsUUID() sessionId!: string;
  @IsUUID() requestKey!: string;
  @IsString() @MaxLength(2000) reason!: string;
}

class RescheduleDecisionDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsString() @MaxLength(2000) note!: string;
  @IsOptional() @IsBoolean() vendorConfirmed?: boolean;
}

class AmendBookingDto extends RescheduleRequestDto {
  @IsOptional() @IsInt() @Min(0) settledLateFee?: number;
  @IsInt() @Min(1) bookingVersion!: number;
  @Matches(/^[a-f0-9]{64}$/) departureFingerprint!: string;
  @IsBoolean() vendorConfirmed!: boolean;
}

@Controller('agent/bookings/:id/reschedule')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.TRAVEL_AGENT)
export class AgentBookingRescheduleController {
  constructor(private readonly service: BookingRescheduleService) {}

  @Get('options') @Permissions('booking.create')
  options(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query() query: RescheduleDateDto) {
    return this.service.options(user, id, query.date);
  }

  @Post() @Permissions('booking.create')
  request(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() input: RescheduleRequestDto) {
    return this.service.request(user, id, input);
  }

  @Post(':requestId/withdraw') @Permissions('booking.create')
  withdraw(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('requestId') requestId: string) {
    return this.service.decide(user, id, requestId, 'WITHDRAWN', 'Withdrawn by the booking agency.');
  }
}

@Controller('admin/bookings/:id/reschedule')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AdminBookingRescheduleController {
  constructor(private readonly service: BookingRescheduleService) {}

  @Get('options') @Permissions('booking.manual.decide')
  options(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query() query: RescheduleDateDto) {
    return this.service.adminOptions(user, id, query.date);
  }

  @Post('amend') @Permissions('booking.manual.decide')
  amend(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() input: AmendBookingDto) {
    return this.service.amend(user, id, input);
  }

  @Post(':requestId/decision') @Permissions('booking.manual.decide')
  decide(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('requestId') requestId: string, @Body() input: RescheduleDecisionDto) {
    return this.service.decide(user, id, requestId, input.decision, input.note, input.vendorConfirmed);
  }
}
