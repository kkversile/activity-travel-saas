import { NotFoundException } from '@nestjs/common';
import { AuthUser } from '../common/auth.types';
import { VendorAgreementRecordService } from './vendor-agreement-record.service';
import { VendorAgreementService } from './vendor-agreement.service';

const owner = { sub: 'owner', tenantId: 'vendor', role: 'VENDOR', organizationRole: 'OWNER' } as AuthUser;

function setup() {
  const agent = { id: 'agent', code: 'VOYA_AGENT', name: 'Voya agents', type: 'INTERNAL_MARKETPLACE', active: true };
  const partner = { id: 'mmt', code: 'MMT', name: 'MakeMyTrip', type: 'OTA', active: true };
  const db = {
    vendorProfile: { findUnique: jest.fn().mockResolvedValue({
      defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: '12',
      termsAcceptedAt: new Date('2025-01-01'), accountManagerName: 'Supply owner', agreement: null,
      tenant: { vendorOnboarding: null },
    }) },
    vendorSettlementPolicy: { findUnique: jest.fn().mockResolvedValue({ active: true, reviewRequired: true }) },
    vendorCommercialChangeRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    productChannelMapping: { findMany: jest.fn().mockResolvedValue([{ channel: partner }]) },
    ratePlanChannelMapping: { findMany: jest.fn().mockResolvedValue(['plan-1', 'plan-2'].map(id => ({
      status: 'ACTIVE', enabled: true, channel: agent, ratePlan: { id, status: 'ACTIVE', variant: {
        id: 'variant', productId: 'product', revisionId: 'published', product: { currentRevisionId: 'published' },
      } },
    }))) },
    ratePlanCommercialVersion: { findMany: jest.fn().mockResolvedValue([{
      id: 'version', effectiveFrom: new Date('2026-01-01'), effectiveTo: null, supplierCommissionPercent: '12',
      sourcePayload: { commissionBoost: { percent: 15 } }, ratePlan: { name: 'Morning group', variant: {
        name: 'Shared activity', revisionId: 'published', product: { currentRevisionId: 'published', productCode: 'PRODUCT',
          currentRevision: { productName: 'Example activity' } },
      } },
    }]) },
    auditLog: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const eligibility = { evaluate: jest.fn().mockResolvedValue({ eligible: false }) };
  const records = { download: jest.fn() };
  const onboarding = { agreementPdf: jest.fn() };
  return { db, eligibility, records, onboarding,
    service: new VendorAgreementService(db as any, {} as any, eligibility as any, records as any, onboarding as any) };
}

it('uses eligible plans to count distinct products and keeps draft payout and unsigned terms out of the agreement', async () => {
  const { service, eligibility } = setup();
  const blocked = await service.read(owner);
  expect(blocked.channels).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: 'AGENTS', status: 'Blocked', products: 0 }),
    expect.objectContaining({ key: 'MMT', status: 'Blocked', products: 0 }),
    expect.objectContaining({ key: 'WEBSITE', status: 'Off', products: 0 }),
  ]));
  expect(blocked).toMatchObject({ effectiveFrom: null, renewalDate: null, documentAvailable: false, payout: null });
  expect(blocked.boosts[0]).toMatchObject({ product: 'Example activity', plan: 'Morning group', offered: 15 });
  eligibility.evaluate.mockResolvedValue({ eligible: true });
  const available = await service.read(owner);
  expect(available.channels.find(channel => channel.key === 'AGENTS')).toMatchObject({ status: 'On', products: 1 });
});

it('allows the owner and finance to download only their own vendor agreement', async () => {
  const { service, records } = setup();
  await service.download({ ...owner, organizationRole: 'FINANCE' });
  expect(records.download).toHaveBeenCalledWith('vendor');
  await expect(service.download({ ...owner, organizationRole: 'OPERATIONS' })).rejects.toThrow();
  expect(records.download).toHaveBeenCalledTimes(1);
});

it('uses the onboarding draft with the current vendor terms when a signed PDF is unavailable', async () => {
  const { db, onboarding, records, service } = setup();
  const body = Buffer.from('%PDF-draft');
  onboarding.agreementPdf.mockResolvedValue({ body });
  records.download.mockRejectedValue(new NotFoundException());
  db.vendorCommercialChangeRequest.findFirst.mockResolvedValue({
    effectiveAt: new Date('2026-04-01'), proposedSupplierModel: 'NET_RATE', proposedCommissionPercent: null,
  });
  await expect(service.download(owner)).resolves.toEqual({ body, filename: 'voya-vendor-agreement-draft.pdf' });
  expect(onboarding.agreementPdf).toHaveBeenCalledWith(owner, { commercialTerms: 'Net rate', effectiveDate: '1 Apr 2026' });
});

it('reads only the signed PDF belonging to the requested vendor', async () => {
  const file = Buffer.from('%PDF-test');
  const storageKey = 'private/vendor-documents/test.pdf';
  const validAsset = { tenantId: 'vendor', visibility: 'PRIVATE', mimeType: 'application/pdf', entityType: 'VendorAgreementRecord',
    entityId: 'vendor', storageKey };
  const db = { vendorAgreementRecord: { findUnique: jest.fn().mockResolvedValue({ fileAsset: {
    ...validAsset, tenantId: 'other-vendor',
  } }) } };
  const storage = { read: jest.fn().mockResolvedValue(file) };
  const service = new VendorAgreementRecordService(db as any, storage as any, {} as any);
  await expect(service.download('vendor')).rejects.toThrow('No agreement PDF is on file');
  expect(storage.read).not.toHaveBeenCalled();
  db.vendorAgreementRecord.findUnique.mockResolvedValue({ fileAsset: validAsset });
  await expect(service.download('vendor')).resolves.toBe(file);
  expect(storage.read).toHaveBeenCalledWith(storageKey);
});
