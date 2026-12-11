import { Body, Controller, Get, Header, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Query, Redirect, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { SocialProvider, UserRole } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import type { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { SocialService } from './social.service';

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

@Controller('vendor/social')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.VENDOR)
export class VendorSocialController {
  constructor(private readonly social: SocialService) {}
  @Get() overview(@CurrentUser() user: AuthUser) { return this.social.overview(user); }
  @Post('oauth/:provider') start(@CurrentUser() user: AuthUser, @Param('provider', new ParseEnumPipe(SocialProvider)) provider: SocialProvider) {
    return this.social.start(user, provider);
  }
  @Get('oauth-selection') choices(@CurrentUser() user: AuthUser, @Query('state') state: string) { return this.social.choices(user, state || ''); }
  @Post('connections') connect(@CurrentUser() user: AuthUser, @Body() body: Selection) { return this.social.finish(user, body.state, body.externalId); }
  @Post('connections/:id/disconnect') disconnect(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.social.disconnect(user, id); }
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
