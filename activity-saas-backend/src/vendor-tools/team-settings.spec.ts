import { ForbiddenException } from '@nestjs/common';
import { VendorToolsService } from './vendor-tools.service';
import { coverageDates } from './report-delivery';
import { preference, preferenceKeys, syncGuestLists, validateDefaults } from './team-settings';
import { permissionsFor } from '../common/permissions';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ManifestController } from '../fulfilment/fulfilment.controller';
import { AuthController } from '../auth/auth.controller';
import { FulfilmentService } from '../fulfilment/fulfilment.service';

const staff = { id: 'u', sub: 'u', role: 'VENDOR', active: true, tenantId: 't', organizationRole: 'CHECK_IN' } as const;
const owner = { ...staff, organizationRole: 'OWNER' } as any;

describe('Team and booking settings', () => {
  it('separates all eight events without silently enabling previously disabled email', () => {
    expect(new Set(preferenceKeys).size).toBe(24);
    expect(preference({ bookingEmail: false }, 'acceptanceEmail')).toBe(false);
    expect(preference({ reviewEmail: false }, 'guestReviewEmail')).toBe(false);
    expect(preference({ reviewEmail: false, guestReviewEmail: true }, 'guestReviewEmail')).toBe(true);
    expect(preference({}, 'checkinWhatsapp')).toBe(true);
  });
  it('rejects unlisted times, cutoffs and languages', () => {
    const ok = { guestList: 'OFF', language: 'hi', cutoff: 24 };
    for (const bad of [{ guestList: 'daily' }, { language: 'fr' }, { cutoff: 0 }])
      expect(() => validateDefaults({ ...ok, ...bad })).toThrow();
    expect(validateDefaults(ok)).toEqual(ok);
  });
  it('creates a scoped staff list and removes only managed schedules when disabled', async () => {
    const tx: any = {
      userOutletAccess: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { outletId: 'm', userId: 'u', user: { email: 'test@example.invalid' }, outlet: { name: 'Main' } },
          ]),
      },
      reportSchedule: { upsert: jest.fn(), deleteMany: jest.fn() },
    };
    const defaults = { guestList: 'MORNING', language: 'en', cutoff: 2 };
    expect(await syncGuestLists(tx, 't', false, defaults)).toBe(1);
    expect(tx.userOutletAccess.findMany.mock.calls[0][0].where.user).toMatchObject({
      active: true,
      organizationRole: 'CHECK_IN',
      tenantId: 't',
    });
    expect(tx.reportSchedule.upsert.mock.calls[0][0].create).toMatchObject({
      status: 'PAUSED',
      staffId: 'u',
      outletId: 'm',
      coverage: 'TODAY',
      runTime: '06:00',
    });
    await syncGuestLists(tx, 't', true, { ...defaults, guestList: 'EVENING' });
    expect(tx.reportSchedule.upsert.mock.calls[1][0].update).toMatchObject({
      status: 'ACTIVE',
      coverage: 'NEXT_DAY',
      runTime: '20:00',
    });
    await syncGuestLists(tx, 't', true, { ...defaults, guestList: 'OFF' });
    expect(tx.reportSchedule.deleteMany).toHaveBeenLastCalledWith({
      where: { tenantId: 't', teamKey: { not: null, notIn: [] } },
    });
    expect(coverageDates({ coverage: 'TODAY', frequency: 'DAILY' }, new Date('2026-12-31T19:00Z'))).toEqual({
      from: '2027-01-01',
      to: '2027-01-01',
    });
  });
  it('keeps check-in staff out of settings, completion and historical manifests', async () => {
    expect([...permissionsFor(staff)]).toEqual(['manifest.view', 'manifest.checkin']);
    const guard = new JwtAuthGuard(
      { verifyAsync: async () => ({ ...staff, sid: 'session' }) } as any,
      { portalSession: { findFirst: async () => ({ verifiedAt: new Date() }) }, user: { findUnique: async () => staff } } as any,
    );
    const act = (handler: Function) =>
      guard.canActivate({
        getHandler: () => handler,
        switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer test' } }) }),
      } as any);
    for (const method of [
      ManifestController.prototype.complete,
      ManifestController.prototype.manifest,
      ManifestController.prototype.csv,
      ManifestController.prototype.pdf,
      ManifestController.prototype.staff,
      ManifestController.prototype.send,
    ]) {
      await expect(act(method)).rejects.toThrow(ForbiddenException);
    }
    for (const method of [
      ManifestController.prototype.today,
      ManifestController.prototype.checkIn,
      AuthController.prototype.me,
    ]) {
      await expect(act(method)).resolves.toBe(true);
    }
    await expect(new VendorToolsService({} as any).saveBookingSettings(staff as any, {})).rejects.toThrow(
      ForbiddenException,
    );
  });
  it('limits lookup to today and assigned active outlets', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const svc = Object.assign(Object.create(FulfilmentService.prototype), { prisma: { voucherVersion: { findFirst } } });
    await expect(svc.lookupVendorVoucher(staff, 'x')).rejects.toThrow();
    expect(findFirst.mock.calls[0][0].where.booking).toMatchObject({
      OR: expect.arrayContaining([{ serviceTimezone: 'Asia/Kolkata', serviceDate: expect.any(Date) }]),
      vendorTenantId: 't',
      outlet: { status: 'ACTIVE', userAccess: { some: { active: true, userId: 'u' } } },
    });
  });
  it('normalizes mobile invitations and blocks an unconfirmed owner invite', async () => {
    const tx: any = {
      $queryRawUnsafe: jest.fn(),
      user: { findUnique: jest.fn() },
      vendorOutlet: { findMany: async () => [{ id: 'o' }] },
      vendorTeamInvitation: { upsert: jest.fn().mockResolvedValue({ id: 'i' }) },
      vendorTeamInvitationOutlet: { deleteMany: jest.fn(), createMany: jest.fn() },
      auditLog: { create: jest.fn() },
    };
    const svc = new VendorToolsService({ $transaction: (cb: any) => cb(tx) } as any);
    const result = await svc.inviteTeamMember(owner, { fullName: 'Demo staff', email: '+91 90000 00000', role: 'CHECK_IN' });
    expect(tx.vendorTeamInvitation.upsert.mock.calls[0][0].create).toMatchObject({
      fullName: 'Demo staff',
      mobile: '+919000000000',
      role: 'CHECK_IN',
    });
    expect(result).not.toHaveProperty('tokenHash');
    await expect(svc.inviteTeamMember(owner, { email: 'test@example.invalid', role: 'OWNER' })).rejects.toThrow(
      'Confirm owner',
    );
  });
});
