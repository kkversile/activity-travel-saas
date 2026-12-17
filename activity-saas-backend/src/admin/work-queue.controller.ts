import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Body, Controller, Get, Header, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { CatalogueService } from '../catalogue/catalogue.service';
import { ProductQcDecisionDto } from '../catalogue/catalogue.dto';
import { AssignWorkDto, FlagCommissionBoostDto, StaffRoleDto, WorkQueueService } from './work-queue.service';

class WorkQueueDecisionDto {
  @IsIn(['approve', 'reject']) decision!: 'approve' | 'reject';
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) matchVersion?: string;
}

class ChannelRequestOutcomeDto {
  @IsIn(['CHANGED', 'DECLINED']) outcome!: 'CHANGED' | 'DECLINED';
  @IsString() @MaxLength(1000) reply!: string;
}

@Controller('admin/work-queue')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
@Permissions('workQueue.view')
export class WorkQueueController {
  constructor(private readonly queue: WorkQueueService, private readonly catalogue: CatalogueService) {}
  @Get() list(@CurrentUser() user: AuthUser, @Query('type') type?: string) { return this.queue.list(user, type); }
  @Get('summary') summary(@CurrentUser() user: AuthUser) { return this.queue.summary(user); }
  @Get('alerts') @Header('Cache-Control', 'private, no-store') alerts(@CurrentUser() user: AuthUser) { return this.queue.alerts(user); }
  @Patch('alerts/read') readAll(@CurrentUser() user: AuthUser) { return this.queue.readAlerts(user); }
  @Patch('alerts/:id/read') readAlert(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.queue.readAlerts(user, id); }
  @Get('staff') staff() { return this.queue.staff(); }
  @Patch('staff/:id') @Roles(UserRole.SUPER_ADMIN) setRole(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: StaffRoleDto) { return this.queue.setStaffRole(user, id, dto); }
  @Get('product/:id') @Permissions('product.publish') productReview(@Param('id') id: string) { return this.queue.productReview(id); }
  @Post('product/:id/decision') @Permissions('product.publish') decide(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ProductQcDecisionDto) { return this.catalogue.review(user, id, dto.decision, dto); }
  @Get('vendor-commercial/:id/review') vendorCommercialReview(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.queue.vendorCommercialReview(user, id);
  }
  @Get('platform-coupon/:id/review') @Header('Cache-Control', 'private, no-store')
  platformCouponReview(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.queue.platformCouponReview(user, id);
  }
  @Post(':type/:id/decision') decideApproval(@CurrentUser() user: AuthUser, @Param('type') type: string, @Param('id') id: string, @Body() dto: WorkQueueDecisionDto) { return this.queue.decideRoutedApproval(user, type, id, dto.decision, dto.reason, dto.matchVersion); }
  @Post(':type/:id/claim') claim(@CurrentUser() user: AuthUser, @Param('type') type: string, @Param('id') id: string) {
    return this.queue.claim(user, type, id);
  }
  @Patch(':type/:id/assignment') assign(@CurrentUser() user: AuthUser, @Param('type') type: string, @Param('id') id: string, @Body() dto: AssignWorkDto) {
    return this.queue.assign(user, type, id, dto.assigneeId, dto.expectedAssigneeId);
  }
  @Post('vendor-channel-request/:id/acknowledge') acknowledgeChannel(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.queue.acknowledgeChannelRequest(user, id); }
  @Post('vendor-channel-request/:id/outcome') resolveChannel(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ChannelRequestOutcomeDto) {
    return this.queue.acknowledgeChannelRequest(user, id, dto);
  }
  @Post('commission-boost/:id/acknowledge') acknowledge(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.queue.acknowledgeBoost(user, id); }
  @Get('commission-boost/:id/history') boostHistory(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.queue.commissionBoostHistory(user, id);
  }
  @Post('commission-boost/:id/flag') flagBoost(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: FlagCommissionBoostDto) {
    return this.queue.flagCommissionBoost(user, id, dto);
  }
}
