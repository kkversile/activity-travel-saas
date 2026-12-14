import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Permissions } from '../common/permissions.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { VendorToolsService } from './vendor-tools.service';

import { VendorAgreementService } from './vendor-agreement.service';
import { SaveActivityLocationDto } from './saved-activity-location.dto';

@Controller('vendor')
@ApiTags('Vendor Partner Hub')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(UserRole.VENDOR)
export class VendorToolsController {
  constructor(private readonly service: VendorToolsService, private readonly agreement: VendorAgreementService) {}
  @Get('agreement') getAgreement(@CurrentUser() user: AuthUser) { return this.agreement.read(user); }
  @Get('agreement.pdf')
  async downloadAgreement(@CurrentUser() user: AuthUser, @Res() response: Response) {
    const document = await this.agreement.download(user);
    return response.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${document.filename}"`,
      'Cache-Control': 'private, no-store',
    }).send(document.body);
  }
  @Post('agreement/channel-request') @Permissions('vendor.profile.edit') requestChannelChange(@CurrentUser() user: AuthUser, @Body() body: { reason?: string }) { return this.agreement.requestChange(user, body?.reason); }
  @Get('activity-categories') @Roles(UserRole.VENDOR, UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions('product.view') listActivityCategories() { return this.service.listActivityCategories(); }
  @Get('locations/search') @Roles(UserRole.VENDOR, UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions('product.view')
  searchLocations(@CurrentUser() user: AuthUser, @Query('q') query: string, @Query('provider') provider?: string, @Query('vendorId') vendorId?: string) {
    return this.service.searchLocations(user, query, provider === 'openstreetmap', vendorId);
  }
  @Get('locations/saved') @Roles(UserRole.VENDOR, UserRole.ADMIN, UserRole.SUPER_ADMIN) @Permissions('product.view')
  searchSavedActivityLocations(@CurrentUser() user: AuthUser, @Query('q') query?: string, @Query('vendorId') vendorId?: string) {
    return this.service.searchSavedActivityLocations(user, query, vendorId);
  }
  @Post('locations/saved') @Roles(UserRole.VENDOR, UserRole.ADMIN, UserRole.SUPER_ADMIN) @HttpCode(200) @Permissions('product.edit')
  saveActivityLocation(@CurrentUser() user: AuthUser, @Body() body: SaveActivityLocationDto, @Query('vendorId') vendorId?: string) {
    return this.service.saveActivityLocation(user, body, vendorId);
  }
  @Post('locations/verify') @Permissions('product.edit') saveLocation(@CurrentUser() user: AuthUser, @Body() body: Record<string, unknown>, @Query('outletId') outletId?: string) { return this.service.saveLocation(user, body, outletId); }
  @Get('itinerary/:revisionId') @Permissions('product.view') listItinerary(@CurrentUser() user: AuthUser, @Param('revisionId') revisionId: string, @Query('outletId') outletId?: string) { return this.service.listItinerary(user, revisionId, outletId); }
  @Put('itinerary/:revisionId') @Permissions('product.edit') replaceItinerary(@CurrentUser() user: AuthUser, @Param('revisionId') revisionId: string, @Body() body: Record<string, unknown>, @Query('outletId') outletId?: string) { return this.service.replaceItinerary(user, revisionId, body, outletId); }
  @Get('team') @Permissions('vendor.team.manage') listTeam(@CurrentUser() user: AuthUser) { return this.service.listTeam(user); }
  @Patch('team/members/:id') @Permissions('vendor.team.manage') updateTeamMember(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.service.updateTeamMember(user, id, body); }
  @Post('team/invitations') @Permissions('vendor.team.manage') inviteTeamMember(@CurrentUser() user: AuthUser, @Body() body: Record<string, unknown>) { return this.service.inviteTeamMember(user, body); }
  @Patch('team/invitations/:id') @Permissions('vendor.team.manage') updateTeamInvitation(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.service.updateTeamInvitation(user, id, body); }
  @Get('booking-settings') @Permissions('vendor.profile.view')
  settings(@CurrentUser() user: AuthUser) { return this.service.bookingSettings(user); }
  @Patch('booking-settings') @Permissions('vendor.team.manage')
  saveSettings(@CurrentUser() user: AuthUser, @Body() body: Record<string,unknown>) { return this.service.saveBookingSettings(user,body); }
  @Get('notification-preferences') @Permissions('vendor.profile.view') getNotificationPreferences(@CurrentUser() user: AuthUser) { return this.service.getNotificationPreferences(user); }
  @Patch('notification-preferences') @Permissions('vendor.team.manage') updateNotificationPreferences(@CurrentUser() user: AuthUser, @Body() body: Record<string, unknown>) { return this.service.updateNotificationPreferences(user, body); }
  @Get('promotions/products') @Permissions('product.view')
  promotionProducts(@CurrentUser() user: AuthUser, @Query('outletId') outletId?: string) {
    return this.service.promotionProducts(user, outletId);
  }

  @Get('promotions/summary') @Permissions('product.view')
  promotionSummary(@CurrentUser() user: AuthUser, @Query('outletId') outletId?: string) {
    return this.service.promotionSummary(user, outletId);
  }

  @Get('promotions') @Permissions('product.view') listPromotions(@CurrentUser() user: AuthUser, @Query('outletId') outletId?: string) { return this.service.listPromotions(user, outletId); }
  @Post('promotions') @Permissions('product.edit') createPromotion(@CurrentUser() user: AuthUser, @Body() body: Record<string, unknown>, @Query('outletId') outletId?: string) { return this.service.createPromotion(user, body, outletId); }
  @Patch('promotions/:id') @Permissions('product.edit') updatePromotion(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: Record<string, unknown>, @Query('outletId') outletId?: string) { return this.service.updatePromotion(user, id, body, outletId); }
  @Get('report-capabilities') @Permissions('vendor.outlet.view') reportCapabilities(@CurrentUser() user: AuthUser) { return this.service.reportCapabilities(user); }
  @Get('reports') @Permissions('vendor.outlet.view') listReports(@CurrentUser() user: AuthUser, @Query('outletId') outletId?: string) { return this.service.listReports(user, outletId); }
  @Get('report-slots') @Permissions('manifest.view')
  reportSlots(@CurrentUser() user: AuthUser, @Query('outletId') outlet?: string) {
    return this.service.reportSlots(user, outlet);
  }
  @Post('report-schedules/:id/preview') @Permissions('vendor.team.manage')
  previewSchedule(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('outletId') outlet?: string) {
    return this.service.previewSchedule(user, id, outlet);
  }
  @Delete('report-schedules/:id') @Permissions('vendor.team.manage')
  removeSchedule(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('outletId') outlet?: string) {
    return this.service.removeSchedule(user, id, outlet);
  }
  @Get('report-schedules') @Permissions('vendor.outlet.view') listReportSchedules(@CurrentUser() user: AuthUser, @Query('outletId') outletId?: string) { return this.service.listReportSchedules(user, outletId); }
  @Post('report-schedules') @Permissions('vendor.team.manage') createReportSchedule(@CurrentUser() user: AuthUser, @Body() body: Record<string, unknown>, @Query('outletId') outletId?: string) { return this.service.createReportSchedule(user, { ...body, outletId: outletId || body.outletId }); }
  @Patch('report-schedules/:id') @Permissions('vendor.team.manage') updateReportSchedule(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: Record<string, unknown>, @Query('outletId') outletId?: string) { return this.service.updateReportSchedule(user, id, body, outletId); }
  @Post('reports') @HttpCode(HttpStatus.ACCEPTED) @Permissions('vendor.outlet.view') createReport(@CurrentUser() user: AuthUser, @Body() body: { type: string; from?: string; to?: string; format?: string; outletId?: string }, @Query('outletId') outletId?: string) { return this.service.enqueueReport(user, { ...body, outletId: outletId || body.outletId }); }
  @Get('reports/:id/download') @Permissions('vendor.outlet.view') async download(@CurrentUser() user: AuthUser, @Param('id') id: string, @Res() response: Response, @Query('outletId') outletId?: string) { const result = await this.service.downloadReport(user, id, outletId); response.setHeader('Content-Type', result.contentType); response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`); return response.send(result.body); }
}
