import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ImpersonationSessionStatus, OrganizationRole, Prisma, TenantKind, UserRole } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { canStartPartnerSupport } from './partner-support-access';

const SESSION_TTL_SECONDS = 15 * 60;
const partnerUser = {
  id: true, email: true, fullName: true, role: true, tenantId: true, organizationRole: true, active: true,
} satisfies Prisma.UserSelect;
type PartnerUser = Prisma.UserGetPayload<{ select: typeof partnerUser }>;

@Injectable()
export class ImpersonationService {
  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService, private readonly audit: AuditService) {}

  async start(actor: AuthUser, targetUserId: string, reason?: string) {
    if (actor.role !== UserRole.SUPER_ADMIN) throw new ForbiddenException('Only a Super Admin can impersonate users');
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId }, select: partnerUser,
    });
    if (!target) throw new NotFoundException('Target user was not found');
    return this.createSession(actor, target, reason?.trim() || 'Support session started by Super Admin');
  }

  async startPartner(actor: AuthUser, tenantId: string, reason: string) {
    if (actor.isImpersonating ||
        ![UserRole.VENDOR, UserRole.TRAVEL_AGENT].some(role => canStartPartnerSupport(actor, role))) {
      throw new ForbiddenException('Your role cannot start partner support sessions');
    }
    const normalizedReason = reason.trim();
    if (normalizedReason.length < 3 || normalizedReason.length > 500) {
      throw new BadRequestException('Enter a support reason of 3 to 500 characters');
    }
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { kind: true } });
    if (!tenant || tenant.kind === TenantKind.PLATFORM) throw new NotFoundException('Partner workspace was not found');
    const role = tenant.kind === TenantKind.VENDOR ? UserRole.VENDOR : UserRole.TRAVEL_AGENT;
    if (!canStartPartnerSupport(actor, role)) throw new ForbiddenException('Your role cannot start support for this partner');
    const target = await this.prisma.user.findFirst({
      where: { tenantId, role, active: true },
      orderBy: [{ organizationRole: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: partnerUser,
    });
    if (!target) throw new NotFoundException('No active account was found in this partner workspace');
    return this.createSession(actor, target, normalizedReason);
  }

  private async createSession(actor: AuthUser, target: PartnerUser, reason: string) {
    if (actor.isImpersonating || actor.sub === target.id) throw new ForbiddenException('A support session must start from an Admin account');
    if (!target.active) throw new ForbiddenException('The target user is inactive');
    if (!canStartPartnerSupport(actor, target.role) || !target.tenantId) {
      throw new ForbiddenException('Your role cannot open this partner workspace');
    }

    const preview = actor.role !== UserRole.SUPER_ADMIN;
    const sessionUser = preview ? { ...target, email: '', fullName: undefined, organizationRole: OrganizationRole.VIEWER } : target;
    const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
    const { session, accessToken } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.impersonationSession.create({ data: { originalAdminId: actor.sub, targetUserId: target.id, reason, expiresAt } });
      const token = await this.jwt.signAsync({
        sid: actor.sid,
        sub: target.id,
        email: sessionUser.email,
        role: target.role,
        tenantId: target.tenantId,
        organizationRole: sessionUser.organizationRole,
        isImpersonating: true,
        ...(preview ? { partnerSupportPreview: true } : {}),
        impersonationSessionId: created.id,
        impersonatorId: actor.sub,
        impersonatorEmail: actor.email,
        impersonatorStaffFactorVersion: actor.staffFactorVersion,
        ...(actor.demoStaff ? { demoStaff: true } : {}),
      }, { expiresIn: SESSION_TTL_SECONDS });
      await this.audit.write(tx, {
        actor,
        tenantId: target.tenantId,
        action: 'IMPERSONATION_STARTED',
        entityType: 'User',
        entityId: target.id,
        reason,
        metadata: { sessionId: created.id, targetRole: target.role, partnerSupportPreview: preview },
      });
      return { session: created, accessToken: token };
    });

    return {
      accessToken,
      sessionId: session.id,
      expiresAt: session.expiresAt.toISOString(),
      user: { ...sessionUser, isImpersonating: true, partnerSupportPreview: preview, impersonatorId: actor.sub,
        impersonatorEmail: actor.email, impersonatorRole: actor.role, impersonationSessionId: session.id },
    };
  }

  async partnerOverview(user: AuthUser) {
    if (!user.partnerSupportPreview || !user.isImpersonating || !user.tenantId) throw new ForbiddenException('Open a partner support session first');
    const tenantId = user.tenantId;
    const vendor = user.role === UserRole.VENDOR;
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, kind: vendor ? TenantKind.VENDOR : TenantKind.TRAVEL_AGENT },
      select: { name: true,
        vendorProfile: { select: { legalBusinessName: true, operatingCity: true, verificationStatus: true } },
        agentProfile: { select: { legalBusinessName: true, verificationStatus: true } },
      },
    });
    if (!tenant) throw new NotFoundException('Partner workspace was not found');
    const profile = vendor ? tenant.vendorProfile : tenant.agentProfile;
    const [products, bookings] = await Promise.all([
      vendor ? this.prisma.product.findMany({
        where: { tenantId, deletedAt: null, isTestData: false },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 12,
        select: { id: true, productCode: true, status: true, currentRevision: { select: { productName: true } } },
      }) : [],
      this.prisma.booking.findMany({
        where: { ...(vendor ? { vendorTenantId: tenantId } : { agentTenantId: tenantId }), product: { isTestData: false } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 12,
        select: { id: true, bookingCode: true, serviceDate: true, status: true },
      }),
    ]);
    return { name: profile?.legalBusinessName || tenant.name, kind: vendor ? 'VENDOR' : 'TRAVEL_AGENT',
      verificationStatus: profile?.verificationStatus ?? 'PENDING', city: tenant.vendorProfile?.operatingCity ?? null, products, bookings };
  }

  async end(user: AuthUser) {
    if (!user.isImpersonating || !user.impersonationSessionId) throw new ForbiddenException('No active impersonation session');
    const session = await this.prisma.impersonationSession.findUnique({ where: { id: user.impersonationSessionId } });
    if (!session || session.originalAdminId !== user.impersonatorId || session.targetUserId !== user.sub) throw new UnauthorizedException('Invalid impersonation session');
    const endedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const result = await tx.impersonationSession.updateMany({ where: { id: session.id, status: ImpersonationSessionStatus.ACTIVE }, data: { status: ImpersonationSessionStatus.ENDED, endedAt } });
      if (!result.count) return;
      await this.audit.write(tx, {
        actor: { sub: session.originalAdminId, email: user.impersonatorEmail || 'unknown',
          role: user.impersonatorRole ?? UserRole.SUPER_ADMIN, staffRole: user.impersonatorStaffRole, tenantId: null, active: true },
        tenantId: user.tenantId,
        action: 'IMPERSONATION_ENDED',
        entityType: 'User',
        entityId: session.targetUserId,
        metadata: { sessionId: session.id },
      });
    });
    return { ended: true, sessionId: session.id };
  }

  async history(actor: AuthUser) {
    if (actor.role !== UserRole.SUPER_ADMIN) throw new ForbiddenException('Only a Super Admin can view impersonation history');
    return this.prisma.impersonationSession.findMany({ where: { originalAdminId: actor.sub }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, targetUserId: true, status: true, reason: true, expiresAt: true, endedAt: true, createdAt: true } });
  }
}
