import { Body, Controller, Get, Headers, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, RawBodyRequest, Req, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength } from 'class-validator';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BookingPreviewDto } from '../bookings/booking.dto';
import type { AuthUser } from '../common/auth.types';
import { CurrentUser } from '../common/current-user.decorator';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { WebsiteService, type SiteDraft } from './website.service';
import { WebsiteCheckoutService } from './website-checkout.service';
import { WebsiteManageService } from './website-manage.service';
import { ReportBookingIssue } from './support.controller';

class SiteInput implements SiteDraft {
  @IsString() @MaxLength(48) slug!: string;
  @IsIn(['Adventure', 'Classic', 'Minimal']) template!: SiteDraft['template'];
  @Matches(/^#[0-9a-fA-F]{6}$/) colour!: string;
  @IsString() @MaxLength(90) tagline!: string;
  @IsString() @MaxLength(1000) about!: string;
  @IsString() @MaxLength(60) title!: string;
  @IsString() @MaxLength(160) description!: string;
  @IsArray() @ArrayMaxSize(100) @IsUUID('4', { each: true }) productIds!: string[];
  @IsInt() @Min(0) version!: number;
}
class GatewayInput {
  @Matches(/^rzp_(test|live)_[0-9a-zA-Z]{4,80}$/) keyId!: string;
  @IsString() @MinLength(12) @MaxLength(180) secret!: string;
  @IsString() @MinLength(16) @MaxLength(180) webhookSecret!: string;
}
class WebsiteOrderInput extends BookingPreviewDto {
  @IsString() @MaxLength(100) customerName!: string;
  @IsEmail() @MaxLength(254) customerEmail!: string;
  @Matches(/^[0-9a-f]{64}$/) expectedContext!: string;
  @IsBoolean() acceptPolicy!: boolean;
  @IsUUID('4') attempt!: string;
}
class WebsiteCancellationInput {
  @Matches(/^[0-9a-f]{64}$/) expectedFingerprint!: string;
}
class WebsiteWeatherInput {
  @IsOptional() @IsUUID('4') replacementId?: string;
}
class PaymentProof {
  @Matches(/^pay_[a-zA-Z0-9]{4,80}$/) providerPaymentId!: string;
  @Matches(/^[0-9a-f]{64}$/) signature!: string;
}

@Controller('vendor/website')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.VENDOR)
export class VendorWebsiteController {
  constructor(private readonly service: WebsiteService) {}
  @Get() settings(@CurrentUser() user: AuthUser) { return this.service.settings(user); }
  @Patch() draft(@CurrentUser() user: AuthUser, @Body() { version, ...draft }: SiteInput) { return this.service.save(user, draft, version, false); }
  @Post('publish') publish(@CurrentUser() user: AuthUser, @Body() { version, ...draft }: SiteInput) { return this.service.save(user, draft, version, true); }
  @Post('unpublish') unpublish(@CurrentUser() user: AuthUser) { return this.service.unpublish(user); }
  @Post('gateway') connect(@CurrentUser() user: AuthUser, @Body() body: GatewayInput) { return this.service.connectGateway(user, body); }
  @Post('gateway/disconnect') disconnect(@CurrentUser() user: AuthUser) { return this.service.disconnectGateway(user); }
}

@Controller('storefront/manage-booking')
export class WebsiteManageController {
  constructor(private readonly manage: WebsiteManageService) {}

  @Get() @Header('Cache-Control', 'no-store')
  status(@Headers('x-booking-manage-token') token?: string) { return this.manage.status(token); }

  @Post('review-link') @Header('Cache-Control', 'no-store')
  reviewLink(@Headers('x-booking-manage-token') token?: string) { return this.manage.reviewLink(token); }

  @Post('support') @Header('Cache-Control', 'no-store')
  issue(@Headers('x-booking-manage-token') token: string | undefined, @Body() body: ReportBookingIssue) {
    return this.manage.reportIssue(token, body);
  }

  @Get('voucher') @Header('Cache-Control', 'no-store')
  voucher(@Headers('x-booking-manage-token') token?: string) { return this.manage.voucher(token); }

  @Get('cancellation') @Header('Cache-Control', 'no-store')
  preview(@Headers('x-booking-manage-token') token?: string) { return this.manage.cancellation(token); }

  @Post('cancellation') @Header('Cache-Control', 'no-store') @HttpCode(200)
  cancel(@Headers('x-booking-manage-token') token: string | undefined, @Body() body: WebsiteCancellationInput) {
    return this.manage.cancellation(token, body.expectedFingerprint);
  }

  @Get('weather/:offer') @Header('Cache-Control', 'no-store')
  choices(@Param('offer', ParseUUIDPipe) offer: string, @Headers('x-booking-manage-token') token?: string) {
    return this.manage.weatherChoices(token, offer);
  }

  @Post('weather/:offer') @Header('Cache-Control', 'no-store') @HttpCode(200)
  weather(@Param('offer', ParseUUIDPipe) offer: string, @Headers('x-booking-manage-token') token: string | undefined,
    @Body() body: WebsiteWeatherInput) {
    return this.manage.resolveWeather(token, offer, body.replacementId);
  }
}

@Controller('storefront')
export class PublicWebsiteController {
  constructor(private readonly sites: WebsiteService, private readonly checkout: WebsiteCheckoutService) {}
  @Get('sites/:slug') site(@Param('slug') slug: string) { return this.sites.publicSite(slug); }
  @Get('sites/:slug/products/:id/departures') departures(@Param('slug') slug: string, @Param('id', ParseUUIDPipe) id: string, @Query('date') day: string) {
    return this.sites.departures(slug, id, day);
  }
  @Post('sites/:slug/products/:id/quote') @HttpCode(200)
  quote(@Param('slug') slug: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: BookingPreviewDto) {
    return this.checkout.quote(slug, id, body);
  }
  @Post('sites/:slug/products/:id/checkout') @Header('Cache-Control', 'no-store')
  order(@Param('slug') slug: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: WebsiteOrderInput) {
    return this.checkout.create(slug, id, body);
  }
  @Get('checkout/:id') @Header('Cache-Control', 'no-store') status(@Param('id', ParseUUIDPipe) id: string, @Headers('x-checkout-token') token?: string) {
    return this.checkout.status(id, token);
  }
  @Post('checkout/:id/verify') @Header('Cache-Control', 'no-store') @HttpCode(200)
  verify(@Param('id', ParseUUIDPipe) id: string, @Headers('x-checkout-token') token: string | undefined, @Body() body: PaymentProof) {
    return this.checkout.verify(id, token, body);
  }
  @Get('checkout/:id/cancellation') @Header('Cache-Control', 'no-store')
  cancellationPreview(@Param('id', ParseUUIDPipe) id: string, @Headers('x-checkout-token') token?: string) {
    return this.checkout.cancellation(id, token);
  }
  @Post('checkout/:id/cancellation') @Header('Cache-Control', 'no-store') @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string, @Headers('x-checkout-token') token: string | undefined,
    @Body() body: WebsiteCancellationInput) {
    return this.checkout.cancellation(id, token, body.expectedFingerprint);
  }
  @Get('checkout/:id/weather/:offer') @Header('Cache-Control', 'no-store')
  weatherChoices(@Param('id', ParseUUIDPipe) id: string, @Param('offer', ParseUUIDPipe) offer: string, @Headers('x-checkout-token') token?: string) {
    return this.checkout.weatherChoices(id, token, offer);
  }
  @Post('checkout/:id/weather/:offer') @Header('Cache-Control', 'no-store') @HttpCode(200)
  resolveWeather(@Param('id', ParseUUIDPipe) id: string, @Param('offer', ParseUUIDPipe) offer: string,
    @Headers('x-checkout-token') token: string | undefined, @Body() body: WebsiteWeatherInput) {
    return this.checkout.resolveWeather(id, token, offer, body.replacementId);
  }
  @Post('razorpay/:id/webhook') @HttpCode(200)
  webhook(@Param('id', ParseUUIDPipe) id: string, @Headers('x-razorpay-signature') signature: string | undefined, @Req() request: RawBodyRequest<Request>) {
    return this.checkout.webhook(id, signature, request.rawBody);
  }
}
