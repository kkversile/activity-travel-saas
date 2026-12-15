import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Cron } from '@nestjs/schedule';
import { PortalSession, User } from '@prisma/client';
import { compare } from 'bcryptjs';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { AuthUser } from '../common/auth.types';
import { hashOtp } from '../common/secret-crypto';
import { vendorPortalUrl } from '../common/vendor-portal-url';
import { PrismaService } from '../prisma/prisma.service';
import { demoStaffAllowed, StaffRequest } from './demo-staff';
import { isPlatformStaff } from './staff-totp';

const DAY = 86400000;
const SHORT = 8 * 3600000;
const expired = () => new UnauthorizedException('Sign in again to continue.');
const revoke = () => ({ revokedAt: new Date(), refreshHash: null });
const deviceLabel = (ua: string) => {
  const browser = /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua)
    ? 'Windows' : /Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser, os].filter(Boolean).join(' · ');
};

export function browserOptions(request: StaffRequest) {
  const origin = request.headers.origin;
  const mode = request.headers['x-voya-session'];
  const allowed = [vendorPortalUrl().origin, ...(process.env.CORS_ORIGINS || '').split(',').map(s => s.trim())];
  if ((mode !== 'remember' && mode !== 'browser') || typeof origin !== 'string' || !origin || !allowed.includes(origin)) {
    throw new ForbiddenException('Use the Voya portal to manage this session.');
  }
  const secure = process.env.NODE_ENV === 'production' || origin.startsWith('https:');
  return { name: secure ? '__Host-voya-refresh' : 'voya-dev-refresh', secure, remember: mode === 'remember' };
}

export function sessionLifetime(now: number, persistent: boolean) {
  return { expiresAt: new Date(now + (persistent ? 90 * DAY : SHORT)),
    absoluteExpiry: new Date(now + (persistent ? 365 * DAY : SHORT)) };
}

@Injectable()
export class PortalSessionService {
  constructor(private readonly db: PrismaService, private readonly jwt: JwtService, private readonly config: ConfigService) {}

  // A signed generation distinguishes a genuine replay from a guessed public device id.
  private secret(id: string, generation: number) {
    const prefix = id + '.' + generation;
    return prefix + '.' + createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET'))
      .update('voya:browser-refresh:v1:' + prefix).digest('base64url');
  }

  private cookie(request: StaffRequest) {
    const { name } = browserOptions(request);
    const raw = String(request.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(name + '='))?.slice(name.length + 1);
    const match = raw?.match(/^([a-f0-9-]{36})\.(\d{1,10})\.[A-Za-z0-9_-]{43}$/);
    if (!raw || !match) return;
    const expected = this.secret(match[1], Number(match[2]));
    if (expected.length !== raw.length || !timingSafeEqual(Buffer.from(raw), Buffer.from(expected))) return;
    return { id: match[1], generation: Number(match[2]), raw };
  }

  private write(request: StaffRequest, row?: PortalSession) {
    const { name, secure } = browserOptions(request);
    const options = { httpOnly: true, secure, sameSite: 'strict' as const, path: '/' };
    request.res!.setHeader('Cache-Control', 'no-store');
    if (!row) request.res!.clearCookie(name, options);
    else request.res!.cookie(name, this.secret(row.id, row.rotation), {
      ...options, ...(row.persistent ? { expires: row.expiresAt } : {}),
    });
  }

  async start(user: Pick<User, 'id' | 'role' | 'tenantId' | 'passwordHash'>, request: StaffRequest,
    factor?: number, demoStaff = false) {
    const browser = Boolean(request.headers['x-voya-session']);
    const persistent = browser && browserOptions(request).remember && !isPlatformStaff(user.role);
    const previous = browser ? this.cookie(request) : undefined;
    const id = randomUUID();
    const now = new Date();
    const row = await this.db.$transaction(async tx => {
      const rows = await tx.$queryRaw<Array<{passwordHash: string}>>`SELECT "passwordHash" FROM "User"
        WHERE "id" = ${user.id} AND "active" FOR SHARE`;
      if (!rows.length || rows[0].passwordHash !== user.passwordHash) throw expired();
      if (previous) await tx.portalSession.updateMany({ where: { id: previous.id, revokedAt: null }, data: revoke() });
      return tx.portalSession.create({ data: {
        id, userId: user.id, tenantId: user.tenantId, role: user.role, demoStaff,
        staffFactorAt: factor ? new Date(factor) : null, verifiedAt: now, lastUsedAt: now,
        ...sessionLifetime(now.getTime(), persistent), persistent,
        device: browser ? deviceLabel(String(request.headers['user-agent'])) : 'API client',
        refreshHash: browser ? hashOtp(this.secret(id, 0)) : null,
      } });
    });
    request.res!.setHeader('Cache-Control', 'no-store');
    if (browser) this.write(request, row);
    return { sid: id, browser };
  }

  async refresh(request: StaffRequest) {
    const cookie = this.cookie(request);
    if (!cookie || request.headers['x-voya-session-id'] !== cookie.id) throw expired();
    const result = await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "PortalSession" WHERE id = ${cookie.id} FOR UPDATE`;
      const session = await tx.portalSession.findUnique({ where: { id: cookie.id }, include: {
        user: { select: { id: true, active: true, email: true, role: true, tenantId: true, organizationRole: true,
          mustChangePassword: true, authenticator: { select: { enabledAt: true } } } },
      } });
      const now = new Date();
      if (!session?.refreshHash || session.revokedAt || session.expiresAt <= now || session.absoluteExpiry <= now) return;
      const user = session.user;
      const invalidStaff = isPlatformStaff(user.role) && !(session.demoStaff ? demoStaffAllowed(user, request)
        : session.staffFactorAt && session.staffFactorAt.getTime() === user.authenticator?.enabledAt.getTime());
      // Concurrent tabs or a lost response can retry the same rotation briefly.
      const retry = cookie.generation === session.rotation - 1 && now.getTime() - session.lastUsedAt.getTime() < 15000;
      if (!user.active || invalidStaff || user.role !== session.role || user.tenantId !== session.tenantId ||
          (!retry && (cookie.generation !== session.rotation || hashOtp(cookie.raw) !== session.refreshHash))) {
        await tx.portalSession.update({ where: { id: session.id }, data: revoke() });
        return;
      }
      const rotation = session.rotation + 1;
      const row = retry ? session : await tx.portalSession.update({ where: { id: session.id }, data: {
        rotation, refreshHash: hashOtp(this.secret(session.id, rotation)), lastUsedAt: now,
        expiresAt: new Date(Math.min(session.absoluteExpiry.getTime(), now.getTime() + 90 * DAY)),
      } });
      const accessToken = await this.jwt.signAsync({
        sid: session.id, sub: user.id, role: user.role, email: user.email, tenantId: user.tenantId,
        organizationRole: user.organizationRole, mustChangePassword: user.mustChangePassword,
        staffFactorVersion: session.staffFactorAt?.getTime(), demoStaff: session.demoStaff,
      }, { expiresIn: '15m' });
      return { row, accessToken };
    });
    if (!result) throw expired();
    this.write(request, result.row);
    return { accessToken: result.accessToken, sessionId: result.row.id };
  }

  async logout(request: StaffRequest) {
    const cookie = this.cookie(request);
    if (cookie && request.headers['x-voya-session-id'] !== cookie.id) return { signedOut: false };
    if (cookie) await this.db.portalSession.updateMany({ where: { id: cookie.id, revokedAt: null }, data: revoke() });
    this.write(request);
    return { signedOut: true };
  }

  private current(user: AuthUser) {
    if (user.isImpersonating || !user.sid) throw new ForbiddenException('Use your own login to manage devices.');
    return user.sid;
  }

  async list(user: AuthUser) {
    const sid = this.current(user);
    const rows = await this.db.portalSession.findMany({
      where: { userId: user.sub, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, device: true, createdAt: true, lastUsedAt: true, expiresAt: true, persistent: true },
      orderBy: { lastUsedAt: 'desc' },
    });
    return rows.map(row => ({ ...row, current: row.id === sid }));
  }

  async revokeOther(user: AuthUser, id: string) {
    const sid = this.current(user);
    if (id === sid) throw new ForbiddenException('Use Sign out to end this session.');
    return this.db.portalSession.updateMany({
      where: { userId: user.sub, id: id === 'others' ? { not: sid } : id, revokedAt: null }, data: revoke(),
    });
  }

  async verify(user: AuthUser, password: string) {
    const sid = this.current(user);
    const account = await this.db.user.findUniqueOrThrow({ where: { id: user.sub }, select: { passwordHash: true } });
    if (!await compare(password, account.passwordHash)) {
      const row = await this.db.portalSession.update({
        where: { id: sid, userId: user.sub }, data: { failedChecks: { increment: 1 } },
      });
      if (row.failedChecks >= 5) {
        await this.db.portalSession.update({ where: { id: sid }, data: revoke() });
        throw expired();
      }
      throw new ForbiddenException('Incorrect password.');
    }
    const updated = await this.db.portalSession.updateMany({ where: { id: sid, userId: user.sub, revokedAt: null },
      data: { verifiedAt: new Date(), failedChecks: 0 } });
    if (!updated.count) throw expired();
    return { verified: true };
  }

  @Cron('17 3 * * *')
  async prune() {
    const before = new Date(Date.now() - 7 * DAY);
    await this.db.portalSession.deleteMany({ where: { OR: [{ expiresAt: { lt: before } }, { revokedAt: { lt: before } }] } });
  }
}
