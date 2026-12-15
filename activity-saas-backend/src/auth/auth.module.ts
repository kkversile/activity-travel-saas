import { PortalSessionService } from './portal-session.service';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { StaffSignInService } from './staff-sign-in.service';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { ImpersonationService } from './impersonation.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: { expiresIn: '8h' },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, PortalSessionService, StaffSignInService, JwtAuthGuard, ImpersonationService],
  exports: [JwtModule, JwtAuthGuard, ImpersonationService],
})
export class AuthModule {}
