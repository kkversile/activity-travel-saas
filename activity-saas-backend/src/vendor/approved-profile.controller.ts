import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard, RecentLogin } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { ApprovedProfileService, BusinessDto, ContactsDto, ProfileReviewDto } from './approved-profile.service';

@Controller('vendor/approved-profile')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.VENDOR)
export class ApprovedProfileController {
  constructor(private readonly service: ApprovedProfileService) {}

  @Get()
  @Permissions('vendor.profile.view')
  read(@CurrentUser() user: AuthUser, @Query('outletId') outletId?: string) { return this.service.read(user, outletId); }

  @Patch('contacts')
  @Permissions('vendor.profile.edit')
  contacts(@CurrentUser() user: AuthUser, @Body() input: ContactsDto) {
    return this.service.save(user, 'contacts', input);
  }

  @RecentLogin()
  @Post('business')
  @Permissions('vendor.profile.edit')
  business(@CurrentUser() user: AuthUser, @Body() input: BusinessDto) {
    return this.service.save(user, 'business', input);
  }
}

@Controller('admin/vendors/:tenantId/profile-changes')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Permissions('vendor.profile.edit', 'document.review')
export class ProfileReviewController {
  constructor(private readonly service: ApprovedProfileService) {}

  @Get()
  read(@Param('tenantId') tenantId: string) { return this.service.pending(tenantId); }

  @Post(':id/review')
  review(@CurrentUser() actor: AuthUser, @Param('tenantId') tenantId: string, @Param('id') id: string, @Body() input: ProfileReviewDto) {
    return this.service.review(actor, tenantId, id, input);
  }
}
