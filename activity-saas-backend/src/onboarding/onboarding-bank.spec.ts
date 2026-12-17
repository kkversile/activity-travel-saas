import { Prisma } from '@prisma/client';
import { VendorOutletsService } from '../vendor-outlets/vendor-outlets.service';
import { queueOnboardingBank } from './onboarding-bank';

const actor = { sub: 'admin', email: 'admin@example.test', role: 'ADMIN' as const, tenantId: null };
const review = { status: 'VERIFIED' as const, note: 'Reviewed fixture' };
function fixture() {
  const account = { tenantId: 'vendor', onboardingApplicationId: 'app', accountNumberCiphertext: 'secret',
    active: true, verificationStatus: 'PENDING', proofDocumentId: 'proof', updatedAt: new Date() };
  const file = { id: 'proof', purpose: 'VENDOR_DOCUMENT', tenantId: 'vendor', archivedAt: null };
  const app = { id: 'app', status: 'APPROVED', bankOwnershipConfirmed: true, bankVerificationStatus: 'PENDING',
    bankAccountCiphertext: 'secret', bankAccountMasked: '****0000', ifscCode: 'TEST0000001', bankName: 'Bank',
    accountHolderName: 'Owner', accountType: 'CURRENT' };
  const tx = {
    vendorOnboardingApplication: { findUniqueOrThrow: jest.fn().mockResolvedValue(app), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    vendorBankAccount: {
      findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'bank' }),
      findUnique: jest.fn().mockResolvedValue(account), updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ verificationStatus: 'VERIFIED' }),
    },
    vendorDocument: { findUnique: jest.fn().mockResolvedValue({
      currentStatus: 'VERIFIED', versions: [{ status: 'VERIFIED', fileAsset: file }],
    }) },
    fileAsset: { findFirst: jest.fn().mockResolvedValue(file) },
    vendorOutlet: { findFirst: jest.fn().mockResolvedValue({ id: 'main' }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    auditLog: { create: jest.fn() },
  };
  const service = new VendorOutletsService({ $transaction: (run: Function) => run(tx) } as any, {} as any);
  return { app, account, file, tx, queue: () => queueOnboardingBank(tx as unknown as Prisma.TransactionClient, 'vendor'),
    decide: (input: { status: 'VERIFIED' | 'REJECTED'; note: string } = review) => service.reviewBankAccount(actor, 'bank', input) };
}

it('copies the ciphertext with verified evidence and never creates a second beneficiary', async () => {
  const { queue, tx, account } = fixture();
  await queue();
  expect(tx.vendorBankAccount.create).toHaveBeenCalledWith({
    data: expect.objectContaining({ tenantId: 'vendor', onboardingApplicationId: 'app', verificationStatus: 'PENDING',
      accountNumberCiphertext: 'secret', proofDocumentId: 'proof' }), select: { id: true },
  });
  tx.vendorBankAccount.findFirst.mockResolvedValue({ ...account, onboardingApplicationId: null });
  await queue();
  expect(tx.vendorBankAccount.create).toHaveBeenCalledTimes(1);
  expect(tx.vendorBankAccount.updateMany).not.toHaveBeenCalled();
  expect(tx.vendorOutlet.updateMany).not.toHaveBeenCalled();
});

it('skips incomplete applications and refuses another tenant’s evidence', async () => {
  const { app, queue, file, decide, tx } = fixture();
  app.bankOwnershipConfirmed = false;
  expect(await queue()).toBeNull();
  app.bankOwnershipConfirmed = true;
  file.tenantId = 'other';
  expect(await queue()).toBeNull();
  await expect(decide()).rejects.toThrow('current bank proof');
  expect(tx.vendorBankAccount.updateMany).not.toHaveBeenCalled();
});

it('conditionally assigns only the active, unassigned main outlet after verification', async () => {
  const { tx, decide } = fixture();
  await decide();
  expect(tx.vendorOutlet.updateMany).toHaveBeenCalledWith({
    where: { tenantId: 'vendor', id: 'main', status: 'ACTIVE', isDefault: true, bankAccountId: null },
    data: { bankAccountId: 'bank' },
  });
  expect(tx.vendorOnboardingApplication.updateMany.mock.calls[0][0].data.bankVerificationStatus).toBe('VERIFIED');
  expect(tx.auditLog.create).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain('secret');
});

it('preserves an owner assignment that wins the race and records no assignment event', async () => {
  const { tx, decide } = fixture();
  tx.vendorOutlet.updateMany.mockResolvedValue({ count: 0 });
  await decide();
  expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
});

it('keeps manual changes, rejections and duplicate decisions out of automatic assignment', async () => {
  const { tx, decide, account } = fixture();
  await decide({ status: 'REJECTED', note: 'Incorrect evidence' });
  expect(tx.vendorOnboardingApplication.updateMany.mock.calls[0][0].data.bankVerificationStatus).toBe('FAILED');
  tx.vendorBankAccount.findUnique.mockResolvedValue({ ...account, onboardingApplicationId: null });
  await decide();
  expect(tx.vendorOnboardingApplication.updateMany).toHaveBeenCalledTimes(1);
  tx.vendorBankAccount.updateMany.mockResolvedValue({ count: 0 });
  await expect(decide()).rejects.toThrow('Bank details changed');
  expect(tx.vendorOutlet.updateMany).not.toHaveBeenCalled();
});
