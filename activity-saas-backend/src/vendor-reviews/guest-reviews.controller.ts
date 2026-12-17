import { Body, Controller, DefaultValuePipe, Get, Header, Headers, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { GuestReviewsService, GuestSubmission, Moderation } from './guest-reviews.service';

@Controller('guest-reviews')
export class GuestReviewsController {
  constructor(private service: GuestReviewsService) {}

  @Get() @Header('Cache-Control', 'no-store')
  open(@Headers('x-review-token') token?: string) { return this.service.open(token); }

  @Post() @Header('Cache-Control', 'no-store')
  submit(@Headers('x-review-token') token: string | undefined, @Body() input: GuestSubmission) {
    return this.service.submit(token, input);
  }
}

@Controller('admin/guest-reviews')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class ReviewAdminController {
  constructor(private service: GuestReviewsService) {}

  @Get() @Permissions('product.edit', 'booking.view.admin')
  queue(@Query('filter') filter: string, @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number) {
    return this.service.queue(filter, offset);
  }

  @Post('link/:code') @Permissions('product.edit', 'booking.view.admin') @Header('Cache-Control', 'no-store')
  link(@CurrentUser() actor: AuthUser, @Param('code') code: string) {
    return this.service.adminLink(actor, code);
  }

  @Patch(':id') @Permissions('product.edit', 'booking.view.admin')
  moderate(@CurrentUser() actor: AuthUser, @Param('id') id: string, @Body() input: Moderation) {
    return this.service.moderate(actor, id, input);
  }
}
