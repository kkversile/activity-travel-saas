import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ImpersonationSessionStatus } from '@prisma/client';
import { demoStaffAllowed, StaffRequest } from './demo-staff';
import { isPlatformStaff } from './staff-totp';
import { JwtService } from '@nestjs/jwt';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<StaffRequest & { method?: string; originalUrl?: string; user?: AuthUser }>();
    const auth = request.headers.authorization;
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) throw new UnauthorizedException('Missing bearer token');
    try {
      const payload = await this.jwt.verifyAsync<AuthUser & { impersonatorStaffFactorVersion?: number }>(auth.slice(7));
      const current = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, email: true, fullName: true, role: true, tenantId: true, organizationRole: true, staffRole: true, active: true, mustChangePassword: true },
      });
      if (!current?.active || current.role !== payload.role || current.tenantId !== payload.tenantId) {
        throw new UnauthorizedException('Session is no longer valid');
      }
      if (isPlatformStaff(current.role)) {
        const factor = payload.staffFactorVersion && await this.prisma.staffAuthenticator.findUnique({ where: { userId: current.id }, select: { enabledAt: true } });
        const validFactor = factor && factor.enabledAt.getTime() === payload.staffFactorVersion;
        const validDemo = payload.demoStaff === true && demoStaffAllowed(current, request);
        if (payload.isImpersonating || (!validFactor && !validDemo)) {
          throw new UnauthorizedException('Sign in with your staff authenticator.');
        }
      }
      if (payload.isImpersonating) {
        if (!payload.impersonationSessionId || !payload.impersonatorId || payload.impersonatorId === payload.sub) throw new UnauthorizedException('Invalid impersonation session');
        const session = await this.prisma.impersonationSession.findUnique({ where: { id: payload.impersonationSessionId } });
        if (!session || session.status !== ImpersonationSessionStatus.ACTIVE || session.originalAdminId !== payload.impersonatorId || session.targetUserId !== current.id || session.expiresAt.getTime() <= Date.now()) throw new UnauthorizedException('Impersonation session is expired or revoked');
        const original = await this.prisma.user.findFirst({ where: { id: session.originalAdminId, role: 'SUPER_ADMIN', active: true }, select: { id: true, email: true, authenticator: { select: { enabledAt: true } } } });
        const validFactor = original?.authenticator && original.authenticator.enabledAt.getTime() === payload.impersonatorStaffFactorVersion;
        const validDemo = original && payload.demoStaff === true && demoStaffAllowed({ id: original.id, email: original.email, role: 'SUPER_ADMIN' }, request);
        if (!validFactor && !validDemo) throw new UnauthorizedException('The original Super Admin session is no longer active');
      }
      request.user = { sub: current.id, email: current.email, fullName: current.fullName, role: current.role, staffRole: current.staffRole, staffFactorVersion: payload.staffFactorVersion, demoStaff: payload.demoStaff, tenantId: current.tenantId, organizationRole: current.organizationRole, active: current.active, mustChangePassword: current.mustChangePassword, isImpersonating: Boolean(payload.isImpersonating), impersonationSessionId: payload.impersonationSessionId, impersonatorId: payload.impersonatorId, impersonatorEmail: payload.impersonatorEmail };
      if (payload.isImpersonating) {
        const method = (request.method || 'GET').toUpperCase();
        const path = (request.originalUrl || '').split('?')[0];
        const isSessionExit = method === 'POST' && path.endsWith('/auth/impersonation/end');
        if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !isSessionExit)
          throw new ForbiddenException('Impersonation sessions are read-only; end the session to resume Admin access');
      }
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException || error instanceof ForbiddenException) throw error;
      throw new UnauthorizedException('Invalid or expired token');
    }
  }
}
