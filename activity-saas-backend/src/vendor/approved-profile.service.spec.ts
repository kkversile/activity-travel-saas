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
    vendorOnboardingApplication: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ supplementalData: { categories: 'Day tours' } }),
      update: jest.fn(),
    },
  };
  const prisma = { $transaction: jest.fn(callback => callback(tx)) };
  const access = { requireOwner: jest.fn().mockResolvedValue('vendor') };
  const audit = { write: jest.fn() };
  return { tx, audit, access, service: new ApprovedProfileService(prisma as any, access as any, audit as any) };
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

const identity = {
  ...business, pan: 'ABCDE1234F', gstin: '32ABCDE1234F1Z5',
  gstStatus: 'REGISTERED' as const, gstDeclaration: 'confirmed', entityType: 'LLP',
};

it('keeps identity pending and applies it atomically only on approval without losing categories', async () => {
  const { service, tx, audit } = fixture();
  await service.save(user, 'business', identity);
  expect(tx.vendorOnboardingApplication.update).not.toHaveBeenCalled();
  const data = tx.vendorProfileRevision.create.mock.calls[0][0].data.data;
  expect(data).toMatchObject({ pan: identity.pan, gstin: identity.gstin });
  tx.vendorProfileRevision.findFirst.mockResolvedValue({ data });
  await service.review(user, 'vendor', 'change', { decision: 'APPROVED' });
  expect(tx.vendorOnboardingApplication.update).toHaveBeenCalledWith({
    where: { tenantId: 'vendor' }, data: expect.objectContaining({
      panNumber: identity.pan, gstin: identity.gstin, gstStatus: 'REGISTERED', gstDeclarationAccepted: true,
      supplementalData: { categories: 'Day tours', entityType: 'LLP', yearEstablished: '2009' },
    }),
  });
  expect(tx.vendorProfile.update.mock.calls[0][0].data.gstin).toBe(identity.gstin);
  expect(JSON.stringify(audit.write.mock.calls.map(call => call[1]))).not.toContain(identity.pan);
});

it('keeps identifiers unchanged for rejected requests and requires the owner to submit', async () => {
  const { service, tx, access } = fixture();
  access.requireOwner.mockRejectedValueOnce(new Error('Owner required'));
  await expect(service.save(user, 'business', identity)).rejects.toThrow('Owner required');
  expect(tx.vendorProfileRevision.create).not.toHaveBeenCalled();
  tx.vendorProfileRevision.findFirst.mockResolvedValue({ data: identity });
  await service.review(user, 'vendor', 'change', { decision: 'REJECTED', reason: 'Check certificate' });
  expect(tx.vendorOnboardingApplication.update).not.toHaveBeenCalled();
  expect(tx.vendorProfile.update).not.toHaveBeenCalled();
});

it('requires a declaration and matching PAN before accepting a GST correction', async () => {
  const { service, tx } = fixture();
  await expect(service.save(user, 'business', { ...identity, gstDeclaration: undefined })).rejects.toThrow('Confirm GST');
  await expect(service.save(user, 'business', { ...identity, pan: 'XYZAB1234C' })).rejects.toThrow('must match');
  expect(tx.vendorProfileRevision.create).not.toHaveBeenCalled();
});

it('does not expose revision identifiers to users without document permission', async () => {
  const prisma = {
    vendorOnboardingApplication: { findUnique: jest.fn().mockResolvedValue({ status: 'APPROVED', panNumber: identity.pan, gstin: identity.gstin }) },
    vendorProfile: { findUniqueOrThrow: jest.fn().mockResolvedValue({}) },
    vendorProfileRevision: { findFirst: jest.fn().mockResolvedValueOnce({ data: identity }).mockResolvedValue(null) },
    vendorDocument: { findMany: jest.fn().mockResolvedValue([]) }, product: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const access = { isOwner: () => false, list: () => ({ outlets: [] }) };
  const service = new ApprovedProfileService(prisma as any, access as any, {} as any);
  const result = await service.read({ ...user, organizationRole: 'VIEWER' });
  expect(result.business).not.toHaveProperty('pan');
  expect(result.business).not.toHaveProperty('gstin');
  expect(result.pan).toBeNull();
  expect(result.gstin).toBeNull();
  expect(result.bank).toBeNull();
});
