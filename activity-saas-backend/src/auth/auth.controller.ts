import { PortalSessionService } from './portal-session.service';
import { IsString, MaxLength } from 'class-validator';
import { SetMetadata, Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../common/auth.types';
import type { StaffRequest } from './demo-staff';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { LoginDto, StaffEnrollmentDto, StaffVerificationDto, RequestVendorLoginCodeDto, VerifyVendorLoginDto, VerifyVendorLoginLinkDto } from './login.dto';
import { ChangePasswordDto, RegisterDto, RequestVendorEmailCodeDto, SetVendorPasswordDto, VerifyVendorEmailCodeDto } from './register.dto';
import { swaggerExamples } from '../common/swagger-examples';
import { Roles } from '../common/roles.decorator';
import { RolesGuard } from '../common/roles.guard';
import { ImpersonationService } from './impersonation.service';
import { StartImpersonationDto, StartPartnerSupportDto } from './impersonation.dto';
import { PartnerSupportRoute } from './partner-support-access';

class VerifyPasswordDto {
  @IsString() @MaxLength(512) password!: string;
}

@Controller('auth')
@ApiTags('Authentication')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly impersonation: ImpersonationService,
    private readonly sessions: PortalSessionService) {}

  @Post('refresh')
  refresh(@Req() request: StaffRequest) { return this.sessions.refresh(request); }

  @Post('logout')
  logout(@Req() request: StaffRequest) { return this.sessions.logout(request); }

  @Get('sessions')
  @SetMetadata('voya.checkIn', true)
  @UseGuards(JwtAuthGuard)
  devices(@CurrentUser() user: AuthUser) { return this.sessions.list(user); }

  @Post('sessions/:id/revoke')
  @SetMetadata('voya.checkIn', true)
  @UseGuards(JwtAuthGuard)
  revoke(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.sessions.revokeOther(user, id); }

  @Post('verify-password')
  @UseGuards(JwtAuthGuard)
  verifyPassword(@CurrentUser() user: AuthUser, @Body() dto: VerifyPasswordDto) {
    return this.sessions.verify(user, dto.password);
  }

  @Get('appearance')
  appearance() { return this.auth.appearance(); }

  @Get('vendor-registration-offer-types')
  registrationOfferTypes() {
    return this.auth.registrationOfferTypes();
  }

  @Post('login')
  @ApiBody({ description: 'Demo credentials are loaded from deployment configuration. Replace with a registered user when needed.', schema: { type: 'object', example: swaggerExamples.auth.login } })
  login(@Body() dto: LoginDto, @Req() request: StaffRequest) {
    return this.auth.login(dto, request);
  }

  @Post('staff/enroll')
  enrollStaff(@Body() dto: StaffEnrollmentDto) { return this.auth.enrollStaff(dto.challengeId, dto.setupCode); }

  @Post('staff/verify')
  verifyStaff(@Body() dto: StaffVerificationDto, @Req() request: StaffRequest) { return this.auth.verifyStaff(dto.challengeId, dto.code, request); }

  @Post('vendor/login/request')
  requestVendorLoginCode(@Body() dto: RequestVendorLoginCodeDto) {
    return this.auth.requestVendorLoginCode(dto.email);
  }

  @Post('vendor/login/verify')
  verifyVendorLogin(@Body() dto: VerifyVendorLoginDto, @Req() request: StaffRequest) {
    return this.auth.verifyVendorLoginCode(dto.challengeId, dto.code, dto.deviceToken, request);
  }

  @Post('vendor/login/verify-link')
  verifyVendorLoginLink(@Body() dto: VerifyVendorLoginLinkDto, @Req() request: StaffRequest) {
    return this.auth.verifyVendorLoginLink(dto.token, dto.deviceToken, request);
  }

  @Post('register')
  @ApiBody({ schema: { type: 'object', example: swaggerExamples.auth.register } })
  register(@Body() dto: RegisterDto, @Req() request: StaffRequest) {
    return this.auth.register(dto, request);
  }

  @Get('vendor/team-invitations/:token')
  previewVendorTeamInvitation(@Param('token') token: string) {
    return this.auth.previewVendorTeamInvitation(token);
  }

  @Post('vendor/email/request')
  requestVendorEmailCode(@Body() dto: RequestVendorEmailCodeDto) {
    return this.auth.requestVendorEmailCode(dto.email);
  }

  @Post('vendor/email/verify')
  verifyVendorEmailCode(@Body() dto: VerifyVendorEmailCodeDto) {
    return this.auth.verifyVendorEmailCode(dto.email, dto.code);
  }

  @Post('vendor/password')
  setVendorPassword(@Body() dto: SetVendorPasswordDto, @Req() request: StaffRequest) {
    return this.auth.setVendorPassword(dto, request);
  }

  @SetMetadata('voya.checkIn', true)
  @Get('me')
  @PartnerSupportRoute()
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  @SetMetadata('voya.checkIn', true)
  @Patch('password')
  @UseGuards(JwtAuthGuard)
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user, dto);
  }

  @Post('impersonation/start')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  startImpersonation(@CurrentUser() user: AuthUser, @Body() dto: StartImpersonationDto) {
    return this.impersonation.start(user, dto.targetUserId, dto.reason);
  }

  @Post('impersonation/partner')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
  startPartnerSupport(@CurrentUser() user: AuthUser, @Body() dto: StartPartnerSupportDto) {
    return this.impersonation.startPartner(user, dto.tenantId, dto.reason);
  }

  @Get('impersonation/overview')
  @PartnerSupportRoute()
  @UseGuards(JwtAuthGuard)
  partnerSupportOverview(@CurrentUser() user: AuthUser) {
    return this.impersonation.partnerOverview(user);
  }

  @SetMetadata('voya.checkIn', true)
  @Post('impersonation/end')
  @PartnerSupportRoute()
  @UseGuards(JwtAuthGuard)
  endImpersonation(@CurrentUser() user: AuthUser) {
    return this.impersonation.end(user);
  }

  @Get('impersonation/history')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  impersonationHistory(@CurrentUser() user: AuthUser) {
    return this.impersonation.history(user);
  }
}
