import { Body, Controller, Get, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole, VendorSupportStatus } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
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
class StaffSupportUpdate {
  @IsOptional() @IsString() @MaxLength(4000) body?: string;
  @IsOptional() @IsIn(Object.values(VendorSupportStatus)) status?: VendorSupportStatus;
}

@Controller('vendor/support/tickets')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.VENDOR)
export class VendorSupportController {
  constructor(private readonly service: SupportService) {}
  @Get() list(@CurrentUser() user: AuthUser, @Query('status', new ParseEnumPipe(VendorSupportStatus, { optional: true })) status?: VendorSupportStatus, @Query('before') before?: string) {
    return this.service.list(user, false, status, before);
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
  @Get() list(@CurrentUser() user: AuthUser, @Query('status', new ParseEnumPipe(VendorSupportStatus, { optional: true })) status?: VendorSupportStatus, @Query('before') before?: string) {
    return this.service.list(user, true, status, before);
  }
  @Get(':id') detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.service.detail(user, true, id); }
  @Patch(':id') update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: StaffSupportUpdate) { return this.service.update(user, true, id, body); }
}
