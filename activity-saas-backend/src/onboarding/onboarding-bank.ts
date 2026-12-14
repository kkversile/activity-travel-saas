import { Prisma } from '@prisma/client';

// Only the latest verified proof from this workspace can back the initial account.
export async function onboardingBankProof(tx: Prisma.TransactionClient, tenantId: string) {
  const document = await tx.vendorDocument.findUnique({
    where: { tenantId_type: { tenantId, type: 'BANK_PROOF' } },
    select: { currentStatus: true, versions: {
      orderBy: { versionNumber: 'desc' }, take: 1,
      select: { status: true, expiresAt: true, fileAsset: {
        select: { id: true, tenantId: true, archivedAt: true, purpose: true },
      } },
    } },
  });
  const version = document?.versions[0];
  if (document?.currentStatus !== 'VERIFIED' || version?.status !== 'VERIFIED'
    || (version.expiresAt && version.expiresAt <= new Date())) return null;
  const file = version.fileAsset;
  return file.tenantId === tenantId && !file.archivedAt && file.purpose === 'VENDOR_DOCUMENT' ? file.id : null;
}

// Called inside the locked approval transaction. Never replace a beneficiary
// chosen by the owner or infer ownership from a matching masked number.
export async function queueOnboardingBank(tx: Prisma.TransactionClient, tenantId: string) {
  const app = await tx.vendorOnboardingApplication.findUniqueOrThrow({
    where: { tenantId },
    select: {
      id: true, status: true, bankVerificationStatus: true, bankOwnershipConfirmed: true,
      bankAccountCiphertext: true, bankAccountMasked: true, bankName: true, ifscCode: true,
      accountHolderName: true, accountType: true,
    },
  });
  if (app.status !== 'APPROVED' || app.bankVerificationStatus !== 'PENDING' || !app.bankOwnershipConfirmed ||
      !app.bankAccountCiphertext?.trim() || !app.bankAccountMasked?.trim() || !app.bankName?.trim() ||
      !app.ifscCode?.trim() || !app.accountHolderName?.trim() || !app.accountType?.trim()) return null;

  const existing = await tx.vendorBankAccount.findFirst({
    where: { tenantId }, select: { id: true, onboardingApplicationId: true, verificationStatus: true, active: true },
    orderBy: { createdAt: 'asc' },
  });
  if (existing && (existing.onboardingApplicationId !== app.id || !existing.active || existing.verificationStatus !== 'PENDING')) return null;
  const proofDocumentId = await onboardingBankProof(tx, tenantId);
  if (!proofDocumentId) return null;
  const data = {
    accountNumberCiphertext: app.bankAccountCiphertext, accountNumberMasked: app.bankAccountMasked,
    bankName: app.bankName, ifsc: app.ifscCode.toUpperCase(), accountHolder: app.accountHolderName,
    accountType: app.accountType, proofDocumentId,
  };
  if (existing) {
    // A returned draft may have been corrected before re-approval.
    await tx.vendorBankAccount.updateMany({
      where: { id: existing.id, tenantId, verificationStatus: 'PENDING', outlets: { none: {} } }, data,
    });
    return null;
  }
  return tx.vendorBankAccount.create({
    data: { ...data, tenantId, onboardingApplicationId: app.id, verificationStatus: 'PENDING' },
    select: { id: true },
  });
}
