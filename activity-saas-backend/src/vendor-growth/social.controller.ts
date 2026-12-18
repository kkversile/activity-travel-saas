import { Body, Controller, Get, Header, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Query, Redirect, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SocialProvider, UserRole } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { SocialService } from './social.service';
import { SocialAutopilotService, type AutopilotSettings } from './social-autopilot.service';

class Selection {
  @Matches(/^[A-Za-z0-9_-]{43}$/) state!: string;
  @IsString() @MaxLength(200) externalId!: string;
}
class DraftInput {
  @IsString() @MinLength(1) @MaxLength(2200) caption!: string;
  @IsOptional() @IsUUID('4') mediaAssetId?: string;
}
class ScheduleInput {
  @IsDateString() scheduledAt!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(8) @IsUUID('4', { each: true }) connectionIds!: string[];
}
class AutopilotInput implements AutopilotSettings {
  @IsBoolean() enabled!: boolean;
  @IsBoolean() automatic!: boolean;
  @IsOptional() @IsBoolean() aiCaptions?: boolean;
  @IsIn([3, 5, 7]) frequency!: 3 | 5 | 7;
  @Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/) time!: string;
  @IsIn(['FRIENDLY', 'ADVENTUROUS', 'PREMIUM', 'SIMPLE']) tone!: AutopilotSettings['tone'];
  @IsArray() @ArrayMaxSize(30) @IsUUID('4', { each: true }) productIds!: string[];
  @IsArray() @ArrayMaxSize(8) @IsUUID('4', { each: true }) connectionIds!: string[];
}
class ApproveInput {
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(14) @IsUUID('4', { each: true }) ids?: string[];
}

@Controller('vendor/social')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.VENDOR)
export class VendorSocialController {
  constructor(private readonly social: SocialService, private readonly autopilot: SocialAutopilotService) {}
  @Get() overview(@CurrentUser() user: AuthUser) { return this.social.overview(user); }
  @Get('autopilot') autopilotSettings(@CurrentUser() user: AuthUser) { return this.autopilot.settings(user); }
  @Patch('autopilot') configureAutopilot(@CurrentUser() user: AuthUser, @Body() body: AutopilotInput) {
    return this.autopilot.save(user, body);
  }
  @Post('autopilot/generate') generate(@CurrentUser() user: AuthUser) { return this.autopilot.generate(user); }
  @Post('autopilot/approve') approve(@CurrentUser() user: AuthUser, @Body() body: ApproveInput) { return this.autopilot.approve(user, body.ids); }
  @Post('autopilot/posts/:id/regenerate')
  regenerate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.autopilot.regenerate(user, id); }
  @Post('oauth/:provider') start(@CurrentUser() user: AuthUser, @Param('provider', new ParseEnumPipe(SocialProvider)) provider: SocialProvider) {
    return this.social.start(user, provider);
  }
  @Get('oauth-selection') choices(@CurrentUser() user: AuthUser, @Query('state') state: string) { return this.social.choices(user, state || ''); }
  @Post('connections') connect(@CurrentUser() user: AuthUser, @Body() body: Selection) { return this.social.finish(user, body.state, body.externalId); }
  @Post('connections/:id/disconnect') disconnect(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.social.disconnect(user, id); }
  @Get('attachments/:id/content') @Header('Cache-Control', 'private, no-store')
  async attachment(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('postId', new ParseUUIDPipe({ version: '4', optional: true })) postId?: string) {
    const asset = await this.social.attachment(user, id, postId);
    return new StreamableFile(asset.data, { type: asset.mimeType });
  }
  @Post('attachments')
  @UseInterceptors(FileInterceptor('file', { limits: { files: 1, fileSize: 25 * 1024 * 1024 } }))
  upload(@CurrentUser() user: AuthUser, @UploadedFile() file?: { buffer: Buffer }) { return this.social.upload(user, file); }
  @Post('posts') create(@CurrentUser() user: AuthUser, @Body() body: DraftInput) { return this.social.save(user, body); }
  @Patch('posts/:id') draft(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: DraftInput) {
    return this.social.save(user, body, id);
  }
  @Post('posts/:id/schedule') schedule(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: ScheduleInput) {
    return this.social.schedule(user, id, body);
  }
  @Post('posts/:id/cancel') cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.social.cancel(user, id); }
}

@Controller('vendor/social')
export class SocialCallbackController {
  constructor(private readonly social: SocialService) {}
  @Get('oauth/:provider/callback') @Redirect(undefined, 303)
  async callback(@Param('provider', new ParseEnumPipe(SocialProvider)) provider: SocialProvider, @Query('state') state?: string, @Query('code') code?: string) {
    return { url: await this.social.callback(provider, state, code) };
  }
  @Get('media/:delivery/:id')
  @Header('Cache-Control', 'no-store')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  async image(@Param('delivery', ParseUUIDPipe) delivery: string, @Param('id', ParseUUIDPipe) id: string) {
    return new StreamableFile(await this.social.publishedMedia(delivery, id), { type: 'image/jpeg' });
  }
}
