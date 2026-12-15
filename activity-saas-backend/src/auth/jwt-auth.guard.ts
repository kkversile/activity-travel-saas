import { SetMetadata, CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ImpersonationSessionStatus, OrganizationRole, UserRole } from '@prisma/client';
import { demoStaffAllowed, StaffRequest } from './demo-staff';
import { isPlatformStaff } from './staff-totp';
import { JwtService } from '@nestjs/jwt';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { canStartPartnerSupport, PARTNER_SUPPORT_ROUTE } from './partner-support-access';

export const RecentLogin = () => SetMetadata('voya.recentLogin', true);
const staffActivityIntervalMs = 5 * 60_000;

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly logger = new Logger(JwtAuthGuard.name);

  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}

  private async recordStaffActivity(staff: { id: string; lastActiveAt: Date | null }) {
    const now = new Date();
    const cutoff = new Date(now.getTime() - staffActivityIntervalMs);
    if (staff.lastActiveAt && staff.lastActiveAt > cutoff) return;
    try {
      await this.prisma.$executeRaw`UPDATE "User"
        SET "lastActiveAt" = ${now}
        WHERE id = ${staff.id} AND active AND role IN ('ADMIN', 'SUPER_ADMIN')
          AND ("lastActiveAt" IS NULL OR "lastActiveAt" <= ${cutoff})`;
    } catch {
      this.logger.warn('Could not update staff activity.');
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<StaffRequest & { method?: string; originalUrl?: string; user?: AuthUser }>();
    const challenge = (message: string) => {
      request.res?.setHeader('X-Voya-Auth', 'renew');
      return new UnauthorizedException(message);
    };
    const auth = request.headers.authorization;
    if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) throw challenge('Missing bearer token');
    const payload = await this.jwt.verifyAsync<AuthUser & { impersonatorStaffFactorVersion?: number }>(auth.slice(7))
      .catch(() => { throw challenge('Invalid or expired token'); });
    if (!payload.sid) throw challenge('Sign in again to start a secure session.');
    const session = await this.prisma.portalSession.findFirst({
      where: { id: payload.sid, userId: payload.isImpersonating ? payload.impersonatorId || '' : payload.sub,
        revokedAt: null, expiresAt: { gt: new Date() } },
      select: { verifiedAt: true },
    });
    if (!session) throw challenge('Session ended. Sign in again.');
    if (context.getHandler && Reflect.getMetadata('voya.recentLogin', context.getHandler()) &&
        session.verifiedAt.getTime() < Date.now() - 15 * 60000) {
      request.res?.setHeader('X-Voya-Auth', 'verify');
      throw new ForbiddenException({ code: 'RECENT_LOGIN_REQUIRED', message: 'Confirm your password to continue.' });
    }
    const current = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, fullName: true, role: true, tenantId: true, organizationRole: true, staffRole: true,
        active: true, mustChangePassword: true, lastActiveAt: true },
    });
    if (!current?.active || current.role !== payload.role || current.tenantId !== payload.tenantId) {
      throw challenge('Session is no longer valid');
    }
    // Restrict the entire surface, including vendor routes without permission decorators.
    if (current.organizationRole === 'CHECK_IN' && !Reflect.getMetadata('voya.checkIn', context.getHandler())) {
      throw new ForbiddenException('This account is limited to today’s guest list and voucher check-in.');
    }
    let activeStaff: { id: string; lastActiveAt: Date | null } | undefined;
    if (isPlatformStaff(current.role)) {
      const factor = payload.staffFactorVersion && await this.prisma.staffAuthenticator.findUnique({ where: { userId: current.id }, select: { enabledAt: true } });
      const validFactor = factor && factor.enabledAt.getTime() === payload.staffFactorVersion;
      const validDemo = payload.demoStaff === true && demoStaffAllowed(current, request);
      if (payload.isImpersonating || (!validFactor && !validDemo)) {
        throw challenge('Sign in with your staff authenticator.');
      }
      activeStaff = current;
    }
    let supportSession: Partial<AuthUser> = {};
    if (payload.isImpersonating) {
      if (!payload.impersonationSessionId || !payload.impersonatorId || payload.impersonatorId === payload.sub) throw challenge('Invalid impersonation session');
      const session = await this.prisma.impersonationSession.findUnique({ where: { id: payload.impersonationSessionId } });
      if (!session || session.status !== ImpersonationSessionStatus.ACTIVE || session.originalAdminId !== payload.impersonatorId || session.targetUserId !== current.id || session.expiresAt.getTime() <= Date.now()) throw challenge('Impersonation session is expired or revoked');
      const preview = payload.partnerSupportPreview === true;
      const original = await this.prisma.user.findFirst({
        where: { id: session.originalAdminId, role: preview ? UserRole.ADMIN : UserRole.SUPER_ADMIN, active: true },
        select: { id: true, email: true, role: true, staffRole: true, lastActiveAt: true, authenticator: { select: { enabledAt: true } } },
      });
      const validFactor = original?.authenticator && original.authenticator.enabledAt.getTime() === payload.impersonatorStaffFactorVersion;
      const validDemo = original && payload.demoStaff === true && demoStaffAllowed(original, request);
      if (!original || (!validFactor && !validDemo) || !canStartPartnerSupport(original, current.role)) {
        throw challenge('The original Admin can no longer access this partner session');
      }
      const method = (request.method || 'GET').toUpperCase();
      const path = (request.originalUrl || '').split('?')[0];
      const isSessionExit = method === 'POST' && path.endsWith('/auth/impersonation/end');
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !isSessionExit)
        throw new ForbiddenException('Impersonation sessions are read-only; end the session to resume Admin access');
      if (preview && Reflect.getMetadata(PARTNER_SUPPORT_ROUTE, context.getHandler()) !== true) {
        throw new ForbiddenException('This action is outside the partner support view');
      }
      activeStaff = original;
      supportSession = {
        isImpersonating: true, partnerSupportPreview: preview, impersonationSessionId: session.id,
        impersonationExpiresAt: session.expiresAt.toISOString(),
        impersonatorId: original.id, impersonatorEmail: original.email,
        impersonatorRole: original.role, impersonatorStaffRole: original.staffRole,
        mustChangePassword: false,
        ...(preview ? { email: '', fullName: undefined, organizationRole: OrganizationRole.VIEWER } : {}),
      };
    }
    request.user = { sid: payload.sid, sub: current.id, email: current.email, fullName: current.fullName, role: current.role,
      staffRole: current.staffRole, staffFactorVersion: payload.staffFactorVersion, demoStaff: payload.demoStaff,
      tenantId: current.tenantId, organizationRole: current.organizationRole, active: current.active,
      mustChangePassword: current.mustChangePassword, isImpersonating: false, ...supportSession,
    };
    if (activeStaff) await this.recordStaffActivity(activeStaff);
    return true;
  }
}
