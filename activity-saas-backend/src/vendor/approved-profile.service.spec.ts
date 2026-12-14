import { ConflictException, NotFoundException } from '@nestjs/common';
import { ApprovedProfileService, contactDefaults } from './approved-profile.service';
import { AuthUser } from '../common/auth.types';

const user: AuthUser = { sub: 'owner', email: 'vendor@example.test', tenantId: 'vendor', role: 'VENDOR', organizationRole: 'OWNER' };
const business = {
  revision: '', displayName: 'Test', legalBusinessName: 'Test Ltd', addressLine: 'Main Road',
  city: 'Munnar', state: 'Kerala', pinCode: '685612', yearEstablished: '2009',
};

function fixture() {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'application' }]),
    vendorProfileRevision: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'change' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    vendorProfile: { update: jest.fn() },
  };
  const prisma = { $transaction: jest.fn(callback => callback(tx)) };
  const access = { requireOwner: jest.fn().mockResolvedValue('vendor') };
  const audit = { write: jest.fn() };
  return { tx, audit, service: new ApprovedProfileService(prisma as any, access as any, audit as any) };
}

it('guards the approved-only write inside the transaction', async () => {
  const { service, tx } = fixture();
  tx.$queryRaw.mockResolvedValue([]);
  await expect(service.save(user, 'business', business)).rejects.toThrow(ConflictException);
  expect(tx.vendorProfileRevision.create).not.toHaveBeenCalled();
});

it('queues business details without applying them and rejects stale revisions', async () => {
  const { service, tx } = fixture();
  await expect(service.save(user, 'business', business)).resolves.toEqual({ id: 'change', status: 'PENDING' });
  expect(tx.vendorProfile.update).not.toHaveBeenCalled();
  tx.vendorProfileRevision.findFirst.mockResolvedValue({ id: 'change', status: 'PENDING' });
  await expect(service.save(user, 'business', business)).rejects.toThrow(ConflictException);
  expect(tx.vendorProfileRevision.create).toHaveBeenCalledTimes(1);
});

it('checks tenant and pending state and never applies a stale decision', async () => {
  const { service, tx } = fixture();
  await expect(service.review(user, 'other', 'change', { decision: 'APPROVED' })).rejects.toThrow(NotFoundException);
  expect(tx.vendorProfileRevision.findFirst).toHaveBeenCalledWith({ where: { tenantId: 'other', id: 'change', section: 'business', status: 'PENDING' } });
  tx.vendorProfileRevision.findFirst.mockResolvedValue({ data: business });
  tx.vendorProfileRevision.updateMany.mockResolvedValue({ count: 0 });
  await expect(service.review(user, 'vendor', 'change', { decision: 'APPROVED' })).rejects.toThrow(ConflictException);
  expect(tx.vendorProfile.update).not.toHaveBeenCalled();
});

it('uses role names for legacy and reordered contacts and prefers saved overrides', () => {
  const contacts = [{ role: 'Emergency contact', name: 'Emergency' }, { role: 'Accounts & payouts' }, { role: 'Primary operations', name: 'Primary' }];
  expect(contactDefaults({ contacts })).toMatchObject({ operationsContactName: 'Primary', emergencyContactName: 'Emergency' });
  expect(contactDefaults({ contacts }, { operationsContactName: 'Updated' }).operationsContactName).toBe('Updated');
});
