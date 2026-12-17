import { Body, Controller, Headers, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { PermissionsGuard } from '../common/permissions.guard';
import { Permissions } from '../common/permissions.decorator';
import { RolesGuard } from '../common/roles.guard';
import { Roles } from '../common/roles.decorator';
import { ActivityAiCompleteImportDto, ActivityAiGenerateDto, ActivityAiLocationCandidateDto, ActivityAiPrepareImportDto, ActivityAiReviewDto, ActivityAiRewriteDto, ActivityAiSaveDraftDto, ActivityAiValidateDto } from './activity-ai.dto';
import { ListingDraftDto, IllustrationDto, AcceptIllustrationDto } from './listing-assistant.dto';
import { PhotoSearchDto, WebPhotoSearchDto, ImportPhotosDto } from './photo-selection.dto';
import { ActivityAiService } from './activity-ai.service';
@Controller('activity-ai') @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard) @Roles(UserRole.VENDOR) @Permissions('product.edit')
export class ActivityAiController {
  constructor(private readonly service: ActivityAiService) {}
  @Roles(UserRole.VENDOR, UserRole.ADMIN, UserRole.SUPER_ADMIN) @Post('listing-draft') @HttpCode(200)
  listing(@CurrentUser() user: AuthUser, @Body() dto: ListingDraftDto, @Query('vendorId') vendorId?: string) {
    return this.service.listingDraft(user, dto, vendorId);
  }
  @Post('illustrations') @HttpCode(200)
  illustrations(@CurrentUser() user: AuthUser, @Body() dto: IllustrationDto) {
    return this.service.illustrations(user, dto);
  }
  @Post('illustrations/accept')
  accept(@CurrentUser() user: AuthUser, @Body() dto: AcceptIllustrationDto) {
    return this.service.acceptIllustration(user, dto);
  }
  @Post('photos/search') @HttpCode(200)
  searchPhotos(@CurrentUser() user: AuthUser, @Body() dto: PhotoSearchDto) { return this.service.searchPhotos(user, dto); }
  @Post('photos/web-search') @HttpCode(200)
  webPhotos(@CurrentUser() user: AuthUser, @Body() dto: WebPhotoSearchDto) { return this.service.webPhotos(user, dto); }
  @Post('photos/import')
  importPhotos(@CurrentUser() user: AuthUser, @Body() dto: ImportPhotosDto) { return this.service.importPhotos(user, dto); }
  @Post('generate') generate(@CurrentUser() user: AuthUser, @Body() dto: ActivityAiGenerateDto) { return this.service.generate(user, dto); }
  @Roles(UserRole.VENDOR, UserRole.ADMIN, UserRole.SUPER_ADMIN) @Post('rewrite') rewrite(@CurrentUser() user: AuthUser, @Body() dto: ActivityAiRewriteDto, @Query('vendorId') vendorId?: string) { return this.service.rewrite(user, dto, vendorId); }
  @Roles(UserRole.VENDOR, UserRole.ADMIN, UserRole.SUPER_ADMIN) @Post('location-candidate') @HttpCode(200)
  locationCandidate(@CurrentUser() user: AuthUser, @Body() dto: ActivityAiLocationCandidateDto, @Query('vendorId') vendorId?: string) {
    return this.service.locationCandidate(user, dto, vendorId);
  }
  @Post('validate') validate(@CurrentUser() user: AuthUser, @Body() dto: ActivityAiValidateDto) { return this.service.validate(user, dto); }
  @Post('prepare-import') prepare(@CurrentUser() user: AuthUser, @Body() dto: ActivityAiPrepareImportDto) { return this.service.prepare(user, dto); }
  @Post('review') review(@CurrentUser() user: AuthUser, @Body() dto: ActivityAiReviewDto) { return this.service.review(user, dto); }
  @Post('save-draft') saveDraft(@CurrentUser() user: AuthUser, @Body() dto: ActivityAiSaveDraftDto, @Query('outletId') outletId?: string) { return this.service.saveDraft(user, dto, outletId); }
  @Post('complete-import') completeImport(@CurrentUser() user: AuthUser, @Headers('idempotency-key') idempotencyKey: string | undefined, @Body() dto: ActivityAiCompleteImportDto) { return this.service.completeImport(user, dto, idempotencyKey); }
}
