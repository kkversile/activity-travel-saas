import { Body, Controller, Get, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { SupportPriority, UserRole, VendorSupportStatus } from '@prisma/client';
import { IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { SupportService, supportTopics, type SupportTopic } from './support.service';

class OpenSupportTicket {
  @IsIn(supportTopics) topic!: SupportTopic;
  @IsString() @MinLength(3) @MaxLength(120) subject!: string;
  @IsString() @MinLength(3) @MaxLength(4000) body!: string;
  @IsOptional() @IsString() @MaxLength(45) bookingCode?: string;
}
class SupportReply {
  @IsString() @MinLength(1) @MaxLength(4000) body!: string;
}
export class ReportBookingIssue {
  @IsString() @MinLength(3) @MaxLength(120) subject!: string;
  @IsString() @MinLength(3) @MaxLength(4000) body!: string;
}
class LogGuestDispute extends ReportBookingIssue {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(45) bookingCode?: string;
  @IsOptional() @IsUUID() bookingId?: string;
}
class StaffSupportUpdate {
  @IsOptional() @IsDateString({ strict: true }) expectedUpdatedAt?: string;
  @IsOptional() @IsString() @MaxLength(4000) body?: string;
  @IsOptional() @IsIn(Object.values(VendorSupportStatus)) status?: VendorSupportStatus;
  @IsOptional() @IsIn(Object.values(SupportPriority)) priority?: SupportPriority;
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @IsBoolean() recordFirstResponse?: boolean;
}

@Controller('vendor/support/tickets')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.VENDOR)
export class VendorSupportController {
  constructor(private readonly service: SupportService) {}
  @Get('help') help(@CurrentUser() user: AuthUser) { return this.service.vendorHelp(user); }
  @Get() list(@CurrentUser() user: AuthUser, @Query('status', new ParseEnumPipe(VendorSupportStatus, { optional: true })) status?: VendorSupportStatus, @Query('before') before?: string, @Query('beforeId') beforeId?: string) {
    return this.service.list(user, false, status, before, beforeId);
  }
  @Post() create(@CurrentUser() user: AuthUser, @Body() body: OpenSupportTicket) { return this.service.create(user, body); }
  @Get(':id') detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.service.detail(user, false, id); }
  @Post(':id/replies') reply(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: SupportReply) { return this.service.update(user, false, id, body); }
}

@Controller('agent/support/tickets')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.TRAVEL_AGENT)
export class AgentSupportController {
  constructor(private readonly service: SupportService) {}
  @Get() list(@CurrentUser() user: AuthUser, @Query('status', new ParseEnumPipe(VendorSupportStatus, { optional: true })) status?: VendorSupportStatus, @Query('before') before?: string, @Query('beforeId') beforeId?: string) {
    return this.service.list(user, false, status, before, beforeId);
  }
  @Post() create(@CurrentUser() user: AuthUser, @Body() body: OpenSupportTicket) { return this.service.create(user, body); }
  @Get(':id') detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.service.detail(user, false, id); }
  @Post(':id/replies') reply(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: SupportReply) { return this.service.update(user, false, id, body); }
}

@Controller('admin/support/tickets')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class AdminSupportController {
  constructor(private readonly service: SupportService) {}
  @Get() list(@CurrentUser() user: AuthUser,
    @Query('status', new ParseEnumPipe(VendorSupportStatus, { optional: true })) status?: VendorSupportStatus,
    @Query('before') before?: string, @Query('beforeId') beforeId?: string,
    @Query('bookingId', new ParseUUIDPipe({ optional: true })) bookingId?: string, @Query('q') search?: string,
    @Query('firstResponse') firstResponse?: string) {
    return this.service.list(user, true, status, before, beforeId, bookingId, search, firstResponse === 'overdue');
  }
  @Get('summary') summary(@CurrentUser() user: AuthUser) { return this.service.summary(user); }
  @Post('disputes') dispute(@CurrentUser() user: AuthUser, @Body() body: LogGuestDispute) { return this.service.logDispute(user, body); }
  @Get(':id') detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.service.detail(user, true, id); }
  @Patch(':id') update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: StaffSupportUpdate) { return this.service.update(user, true, id, body); }
}
