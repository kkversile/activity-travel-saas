import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import { createHash, timingSafeEqual } from 'node:crypto';
import { decryptSecret, encryptSecret } from '../common/secret-crypto';
import { PrismaService } from '../prisma/prisma.service';
import { isPlatformStaff, matchingStaffCounter, newStaffAuthenticator } from './staff-totp';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const invalid = () => new UnauthorizedException('Invalid or expired staff sign-in. Start again if the code expired.');
const attempts = 5;
const challengeTtl = 5 * 60_000;

@Injectable()
export class StaffSignInService {
  constructor(private readonly prisma: PrismaService) {}

  async start(user: User) {
    const now = new Date();
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
      const recent = await tx.staffLoginChallenge.count({ where: { userId: user.id, createdAt: { gt: new Date(now.getTime() - challengeTtl) } } });
      if (recent >= 5) throw new HttpException('Please wait five minutes before trying staff sign-in again.', HttpStatus.TOO_MANY_REQUESTS);
      await tx.staffLoginChallenge.deleteMany({ where: { userId: user.id, expiresAt: { lte: new Date(now.getTime() - 3600_000) } } });
      const factor = await tx.staffAuthenticator.findUnique({ where: { userId: user.id }, select: { userId: true } });
      const challenge = await tx.staffLoginChallenge.create({ data: {
        userId: user.id, passwordProof: digest(user.passwordHash), expiresAt: new Date(now.getTime() + challengeTtl),
      } });
      return { staffChallenge: { id: challenge.id, step: factor ? 'verify' as const : 'enroll' as const } };
    });
  }

  private async obtainAttempt(id: string) {
    const now = new Date();
    const reserved = await this.prisma.staffLoginChallenge.updateMany({
      where: { id, consumedAt: null, attempts: { lt: attempts }, expiresAt: { gt: now } }, data: { attempts: { increment: 1 } },
    });
    if (reserved.count !== 1) throw invalid();
    const challenge = await this.prisma.staffLoginChallenge.findUniqueOrThrow({ where: { id }, include: { user: true } });
    const { user } = challenge;
    if (!user.active || !isPlatformStaff(user.role) || digest(user.passwordHash) !== challenge.passwordProof) throw invalid();
    return challenge;
  }

  async beginEnrollment(id: string, token: string) {
    const challenge = await this.obtainAttempt(id);
    const tokenHash = digest(token.trim());
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${challenge.userId} FOR UPDATE`;
      const [factor, ticket, current] = await Promise.all([
        tx.staffAuthenticator.findUnique({ where: { userId: challenge.userId } }),
        tx.staffEnrollmentTicket.findUnique({ where: { userId: challenge.userId } }),
        tx.staffLoginChallenge.findUniqueOrThrow({ where: { id } }),
      ]);
      if (factor || !ticket || ticket.expiresAt <= new Date() || !timingSafeEqual(Buffer.from(ticket.tokenHash), Buffer.from(tokenHash)) || current.consumedAt) throw invalid();
      const secret = current.enrollmentProof === tokenHash && current.pendingSecret ? decryptSecret(current.pendingSecret) : newStaffAuthenticator();
      await tx.staffLoginChallenge.update({ where: { id }, data: { pendingSecret: encryptSecret(secret), enrollmentProof: tokenHash } });
      return { setupKey: secret, account: challenge.user.email };
    });
  }

  async verify(id: string, code: string) {
    const challenge = await this.obtainAttempt(id);
    return this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${challenge.userId} FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: challenge.userId } });
      const current = await tx.staffLoginChallenge.findUniqueOrThrow({ where: { id } });
      const now = new Date();
      if (!user.active || !isPlatformStaff(user.role) || digest(user.passwordHash) !== current.passwordProof || current.expiresAt <= now || current.consumedAt) throw invalid();
      const factor = await tx.staffAuthenticator.findUnique({ where: { userId: user.id } });
      const encrypted = factor?.secret ?? current.pendingSecret;
      if (!encrypted) throw invalid();
      const counter = matchingStaffCounter(decryptSecret(encrypted), code, now.getTime());
      if (counter === undefined || (factor && counter <= factor.lastCounter)) throw invalid();
      if (factor) {
        await tx.staffAuthenticator.update({ where: { userId: user.id }, data: { lastCounter: counter } });
      } else {
        const redeemed = await tx.staffEnrollmentTicket.deleteMany({
          where: { userId: user.id, tokenHash: current.enrollmentProof ?? '', expiresAt: { gt: now } },
        });
        if (redeemed.count !== 1) throw invalid();
        await tx.staffAuthenticator.create({ data: { userId: user.id, secret: encrypted, lastCounter: counter, enabledAt: now } });
      }
      await tx.staffLoginChallenge.update({ where: { id }, data: { consumedAt: now, pendingSecret: null, enrollmentProof: null } });
      await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
      return { user, factorVersion: (factor?.enabledAt ?? now).getTime() };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }
}
