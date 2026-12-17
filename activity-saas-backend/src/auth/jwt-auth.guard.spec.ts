import { ImpersonationSessionStatus, OrganizationRole, UserRole } from '@prisma/client';
import { ForbiddenException } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AuthController } from './auth.controller';
import { canStartPartnerSupport } from './partner-support-access';

describe('JwtAuthGuard trusted user reload', () => {
  it('limits staff partner support to the workspaces assigned to their role', () => {
    const grants = [
      ['SUPPLY', true, false], ['OPERATIONS', true, true], ['AGENT_MANAGER', false, true],
      ['QC', false, false], ['FINANCE', false, false], ['REVENUE', false, false], [null, false, false],
    ] as const;
    for (const [staffRole, vendor, agent] of grants) {
      const actor = { role: UserRole.ADMIN, staffRole };
      expect(canStartPartnerSupport(actor, UserRole.VENDOR)).toBe(vendor);
      expect(canStartPartnerSupport(actor, UserRole.TRAVEL_AGENT)).toBe(agent);
      expect(canStartPartnerSupport(actor, UserRole.SUPER_ADMIN)).toBe(false);
    }
    expect(canStartPartnerSupport({ role: UserRole.VENDOR }, UserRole.VENDOR)).toBe(false);
  });

  it('uses organizationRole and active state from PostgreSQL', async () => {
    const jwt = { verifyAsync: jest.fn().mockResolvedValue({ sid: 'device', sub: 'u1', role: UserRole.VENDOR, tenantId: 't1' }) };
    const prisma = { portalSession: { findFirst: jest.fn().mockResolvedValue({ verifiedAt: new Date() }) }, user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', email: 'v@example.com', fullName: 'Vendor', role: UserRole.VENDOR, tenantId: 't1', organizationRole: OrganizationRole.FINANCE, active: true }) } };
    const request: any = { headers: { authorization: 'Bearer token' } };
    const context: any = { switchToHttp: () => ({ getRequest: () => request }) };
    await expect(new JwtAuthGuard(jwt as any, prisma as any).canActivate(context)).resolves.toBe(true);
    expect(request.user.organizationRole).toBe(OrganizationRole.FINANCE);
    expect(request.user.active).toBe(true);
  });

  it('requires a session tied to the current staff authenticator', async () => {
    const enabledAt = new Date();
    const payload = { sid: 'device', sub: 'staff', role: UserRole.ADMIN, tenantId: null };
    const staff = { ...payload, id: 'staff', active: true, lastActiveAt: null };
    const jwt = { verifyAsync: jest.fn().mockResolvedValue(payload) };
    const prisma = { portalSession: { findFirst: jest.fn().mockResolvedValue({ verifiedAt: new Date() }) },
      user: { findUnique: jest.fn().mockResolvedValue(staff) },
      staffAuthenticator: { findUnique: jest.fn().mockResolvedValue({ enabledAt }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const context: any = { switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer token' } }) }) };
    const guard = new JwtAuthGuard(jwt as any, prisma as any);
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 401 });
    jwt.verifyAsync.mockResolvedValue({ ...payload, staffFactorVersion: enabledAt.getTime() - 1 });
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 401 });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    jwt.verifyAsync.mockResolvedValue({ ...payload, staffFactorVersion: enabledAt.getTime() });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.anything(), expect.any(Date), 'staff', expect.any(Date));
    prisma.user.findUnique.mockResolvedValue({ ...staff, lastActiveAt: new Date() });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('keeps impersonation read-only while allowing the session to end', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const enabledAt = new Date();
    const jwt = { verifyAsync: jest.fn().mockResolvedValue({ sid: 'device', sub: 'vendor-1', role: UserRole.VENDOR, tenantId: 'tenant-1', isImpersonating: true, impersonationSessionId: 'session-1', impersonatorId: 'super-1', impersonatorStaffFactorVersion: enabledAt.getTime() }) };
    const prisma = { portalSession: { findFirst: jest.fn().mockResolvedValue({ verifiedAt: new Date() }) },
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'vendor-1', email: 'v@example.com', fullName: 'Vendor', role: UserRole.VENDOR, tenantId: 'tenant-1', organizationRole: OrganizationRole.OWNER, active: true }),
        findFirst: jest.fn().mockResolvedValue({ id: 'super-1', email: 'super@example.com', role: UserRole.SUPER_ADMIN, lastActiveAt: null, authenticator: { enabledAt } }),
      },
      impersonationSession: { findUnique: jest.fn().mockResolvedValue({ id: 'session-1', originalAdminId: 'super-1', targetUserId: 'vendor-1', status: ImpersonationSessionStatus.ACTIVE, expiresAt }) },
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const createContext = (method: string, originalUrl: string) => {
      const request: any = { headers: { authorization: 'Bearer token' }, method, originalUrl };
      const context: any = { switchToHttp: () => ({ getRequest: () => request }) };
      return { request, context };
    };
    const guard = new JwtAuthGuard(jwt as any, prisma as any);

    const read = createContext('GET', '/products');
    await expect(guard.canActivate(read.context)).resolves.toBe(true);
    expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.anything(), expect.any(Date), 'super-1', expect.any(Date));
    const write = createContext('POST', '/products/drafts');
    await expect(guard.canActivate(write.context)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const end = createContext('POST', '/auth/impersonation/end');
    await expect(guard.canActivate(end.context)).resolves.toBe(true);
  });

  it('restricts staff support tokens to the workspace preview and rechecks the original staff role', async () => {
    const enabledAt = new Date();
    const expiresAt = new Date(Date.now() + 60_000);
    const jwt = { verifyAsync: jest.fn().mockResolvedValue({
      sid: 'device', sub: 'vendor-owner', role: UserRole.VENDOR, tenantId: 'vendor-tenant',
      isImpersonating: true, partnerSupportPreview: true, impersonationSessionId: 'session-1',
      impersonatorId: 'staff-1', impersonatorStaffFactorVersion: enabledAt.getTime(),
    }) };
    const original = { id: 'staff-1', email: 'staff@example.com', role: UserRole.ADMIN, staffRole: 'SUPPLY', lastActiveAt: new Date(), authenticator: { enabledAt } };
    const prisma = { portalSession: { findFirst: jest.fn().mockResolvedValue({ verifiedAt: new Date() }) },
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'vendor-owner', email: 'owner@example.com', fullName: 'Owner',
          role: UserRole.VENDOR, tenantId: 'vendor-tenant', organizationRole: OrganizationRole.OWNER, active: true }),
        findFirst: jest.fn().mockResolvedValue(original),
      },
      impersonationSession: { findUnique: jest.fn().mockResolvedValue({
        id: 'session-1', originalAdminId: 'staff-1', targetUserId: 'vendor-owner', status: ImpersonationSessionStatus.ACTIVE, expiresAt,
      }) },
    };
    const guard = new JwtAuthGuard(jwt as any, prisma as any);
    const contextFor = (handler: Function, method = 'GET', originalUrl = '/auth/impersonation/overview') => {
      const request: any = { headers: { authorization: 'Bearer token' }, method, originalUrl };
      return { request, context: { getHandler: () => handler, switchToHttp: () => ({ getRequest: () => request }) } as any };
    };

    const overview = contextFor(AuthController.prototype.partnerSupportOverview);
    await expect(guard.canActivate(overview.context)).resolves.toBe(true);
    expect(overview.request.user).toMatchObject({ organizationRole: OrganizationRole.VIEWER, email: '',
      impersonatorStaffRole: 'SUPPLY', impersonationExpiresAt: expiresAt.toISOString() });
    await expect(guard.canActivate(contextFor(() => undefined, 'GET', '/vendor/profile').context)).rejects.toMatchObject({ status: 403 });
    await expect(guard.canActivate(contextFor(AuthController.prototype.endImpersonation, 'POST', '/auth/impersonation/end').context)).resolves.toBe(true);
    prisma.user.findFirst.mockResolvedValue({ ...original, staffRole: 'FINANCE' });
    await expect(guard.canActivate(overview.context)).rejects.toMatchObject({ status: 401 });
  });
});
