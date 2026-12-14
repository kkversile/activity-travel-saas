import { Prisma } from '@prisma/client';
import { assertVendorOnboardingDocumentsApproved } from './vendor-onboarding-approval';

const documents = (status = 'VERIFIED') => ['PAN', 'BANK_PROOF'].map((type) => ({ type, currentStatus: status, versions: [{ versionNumber: 1, status }] }));
describe('Onboarding approval remains an authorization gate', () => {
  function client(status: string, docs = documents()) {
    return {
      vendorOnboardingApplication: { findUnique: jest.fn().mockResolvedValue({ status, gstStatus: 'NOT_REGISTERED', supplementalData: {}, tenant: { vendorDocuments: docs } }) },
      product: { findMany: jest.fn().mockResolvedValue([{ currentRevision: { category: 'Adventure' } }]) },
    } as any;
  }
  it('still rejects an already-approved application when used as an approval gate', async () => {
    await expect(assertVendorOnboardingDocumentsApproved(client('APPROVED'), 'tenant')).rejects.toThrow('resubmit');
  });
  it('still rejects pending documents on a submitted application', async () => {
    await expect(assertVendorOnboardingDocumentsApproved(client('SUBMITTED', documents('PENDING')), 'tenant')).rejects.toThrow('pending');
  });
  it('accepts verified required documents only after submission', async () => {
    await expect(assertVendorOnboardingDocumentsApproved(client('SUBMITTED'), 'tenant')).resolves.toBeUndefined();
  });
  it.each(['PENDING', 'SUSPENDED'])('blocks initial KYC approval while a rate above 15%% awaits Revenue (%s)', async verificationStatus => {
    const tx = client('SUBMITTED');
    tx.vendorOnboardingApplication.findUnique.mockResolvedValue({
      status: 'SUBMITTED', tenant: {
        vendorDocuments: documents(), vendorOnboarding: { status: 'SUBMITTED' }, auditLogs: [],
        vendorProfile: { verificationStatus, defaultSupplierModel: null, defaultSupplierCommissionPercent: null },
        vendorCommercialChangeRequests: [{ proposedSupplierModel: 'COMMISSIONABLE', proposedCommissionPercent: new Prisma.Decimal('15.0001') }],
      },
    });
    await expect(assertVendorOnboardingDocumentsApproved(tx, 'tenant')).rejects.toThrow('Revenue approval for the proposed commission is pending');
  });
  it('requires an approval matching stored above-limit terms on first activation only', async () => {
    const tx = client('UNDER_REVIEW');
    const tenant = {
      vendorDocuments: documents(), vendorOnboarding: { status: 'UNDER_REVIEW' }, auditLogs: [] as { id: string }[],
      vendorProfile: { verificationStatus: 'PENDING', defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: new Prisma.Decimal(18) },
      vendorCommercialChangeRequests: [],
    };
    tx.vendorOnboardingApplication.findUnique.mockResolvedValue({ status: 'UNDER_REVIEW', tenant });
    tx.vendorCommercialChangeRequest = { findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'revenue-approved' }) };
    await expect(assertVendorOnboardingDocumentsApproved(tx, 'tenant')).rejects.toThrow('Commission above 15% requires Revenue approval');
    await expect(assertVendorOnboardingDocumentsApproved(tx, 'tenant')).resolves.toBeUndefined();
    expect(tx.vendorCommercialChangeRequest.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ tenantId: 'tenant', status: 'APPROVED', proposedCommissionPercent: new Prisma.Decimal(18) }),
    }));
    tenant.auditLogs.push({ id: 'verified-earlier' });
    await expect(assertVendorOnboardingDocumentsApproved(tx, 'tenant')).resolves.toBeUndefined();
    expect(tx.vendorCommercialChangeRequest.findFirst).toHaveBeenCalledTimes(2);
  });
  it('reactivates approved vendors only when the documents for their live listings are valid', async () => {
    const insurance = { type: 'PUBLIC_LIABILITY_INSURANCE', currentStatus: 'VERIFIED', versions: [{ versionNumber: 1, status: 'VERIFIED' }] };
    const licence = { type: 'ADVENTURE_WATER_SPORTS_LICENSE', currentStatus: 'VERIFIED',
      versions: [{ versionNumber: 1, status: 'VERIFIED', expiresAt: new Date('2020-01-01') }] };
    await expect(assertVendorOnboardingDocumentsApproved(client('APPROVED', [...documents(), insurance, licence]), 'tenant', 'reactivate'))
      .rejects.toThrow('adventure water sports license is expired');
    licence.versions[0].expiresAt = new Date('2099-01-01');
    await expect(assertVendorOnboardingDocumentsApproved(client('APPROVED', [...documents(), insurance, licence]), 'tenant', 'reactivate'))
      .resolves.toBeUndefined();
  });
});
