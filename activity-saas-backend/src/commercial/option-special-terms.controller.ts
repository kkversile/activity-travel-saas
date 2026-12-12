import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { OptionSpecialTermsDecisionDto, OptionSpecialTermsRequestDto, OptionSpecialTermsService } from './option-special-terms.service';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class OptionSpecialTermsController {
  constructor(private readonly terms: OptionSpecialTermsService) {}

  @Get('vendor/special-terms/decisions')
  @Roles(UserRole.VENDOR)
  @Permissions('commercial.vendor.view')
  decisions(@CurrentUser() user: AuthUser, @Query('outletId') outletId?: string) {
    return this.terms.vendorDecisions(user, outletId);
  }

  @Get('products/:productId/special-terms')
  @Roles(UserRole.VENDOR)
  @Permissions('commercial.vendor.view')
  list(@CurrentUser() user: AuthUser, @Param('productId') productId: string, @Query('outletId') outletId?: string) {
    return this.terms.vendorList(user, productId, outletId);
  }

  @Post('products/:productId/special-terms')
  @Roles(UserRole.VENDOR)
  @Permissions('commercial.vendor.edit')
  submit(@CurrentUser() user: AuthUser, @Param('productId') productId: string, @Body() dto: OptionSpecialTermsRequestDto, @Query('outletId') outletId?: string) {
    return this.terms.submit(user, productId, dto, outletId);
  }

  @Post('products/:productId/special-terms/:id/withdraw')
  @Roles(UserRole.VENDOR)
  @Permissions('commercial.vendor.edit')
  withdraw(@CurrentUser() user: AuthUser, @Param('productId') productId: string, @Param('id') id: string, @Query('outletId') outletId?: string) {
    return this.terms.withdraw(user, productId, id, outletId);
  }

  @Get('admin/special-terms')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('commercial.internal.view')
  queue() { return this.terms.adminList(); }

  @Post('admin/special-terms/:id/decision')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('commercial.internal.edit')
  decide(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: OptionSpecialTermsDecisionDto) {
    return this.terms.decide(user, id, dto);
  }
}
