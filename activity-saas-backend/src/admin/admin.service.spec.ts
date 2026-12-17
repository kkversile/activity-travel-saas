import { DocumentReviewStatus, ProductStatus, UserRole, VendorVerificationStatus } from '@prisma/client';
import { AdminService } from './admin.service';

const actor = { sub: 'admin-1', email: 'admin@voya.test', role: UserRole.SUPER_ADMIN, tenantId: null } as any;
const lookupPrisma = (value: Record<string, any>) => ({
  vendorProfile: { findMany: jest.fn().mockResolvedValue([]) },
  voucherVersion: { findMany: jest.fn().mockResolvedValue([]) },
  ...value,
});

describe('AdminService governance', () => {
  it('keeps activated external product and variant identifiers when toggling marketplace availability', async () => {
    const prisma: any = {
      distributionChannel: { upsert: jest.fn().mockResolvedValue({ id: 'channel' }) },
      ratePlan: { findUnique: jest.fn().mockResolvedValue({ id: 'plan', ratePlanCode: 'LOCAL-RATE', variant: { id: 'variant', variantCode: 'LOCAL-VARIANT', product: { id: 'product', productCode: 'LOCAL-PRODUCT' } } }) },
      productChannelMapping: { findUnique: jest.fn().mockResolvedValue({ version: 4, externalProductCode: 'PARTNER-PRODUCT' }) },
      variantChannelMapping: { findUnique: jest.fn().mockResolvedValue({ version: 3, externalVariantCode: 'PARTNER-VARIANT' }) },
      ratePlanChannelMapping: { findUnique: jest.fn().mockResolvedValue({ version: 2, externalRatePlanCode: 'PARTNER-RATE' }) },
    };
    const mappings: any = { product: jest.fn(), variant: jest.fn(), rate: jest.fn().mockResolvedValue({ status: 'DISABLED' }) };
    const service = new AdminService(prisma, {} as any, {} as any, mappings);
    await expect(service.setRatePlanChannel(actor, 'plan', false)).resolves.toMatchObject({ enabled: false });
    expect(mappings.product).toHaveBeenCalledWith(actor, expect.objectContaining({ externalProductCode: 'PARTNER-PRODUCT', expectedVersion: 4 }));
    expect(mappings.variant).toHaveBeenCalledWith(actor, expect.objectContaining({ externalVariantCode: 'PARTNER-VARIANT', expectedVersion: 3 }));
    expect(mappings.rate).toHaveBeenCalledWith(actor, expect.objectContaining({ externalRatePlanCode: 'PARTNER-RATE', expectedVersion: 2, status: 'DISABLED' }));
  });
  it('blocks normal Admin from managing platform accounts at the service boundary', async () => {
    const normalAdmin = { ...actor, role: UserRole.ADMIN };
    const prisma: any = { user: { findUnique: jest.fn(), findFirst: jest.fn() } };
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.createAdmin(normalAdmin, { fullName: 'Other Admin', email: 'other@voya.test', password: 'ChangeMe@123' })).rejects.toThrow('Only a Super Admin can manage platform accounts');
    await expect(service.staffDirectory(normalAdmin)).rejects.toThrow('Only a Super Admin can manage platform accounts');
    await expect(service.inviteStaff(normalAdmin, { fullName: 'Other Admin', email: 'other@voya.test', password: 'ChangeMe@123', staffRole: 'SUPPLY' })).rejects.toThrow('Only a Super Admin can manage platform accounts');
    await expect(service.assignStaffRole(normalAdmin, 'admin-2', 'FINANCE', null)).rejects.toThrow('Only a Super Admin can manage platform accounts');
    await expect(service.reissueStaffSetup(normalAdmin, 'admin-2')).rejects.toThrow('Only a Super Admin can manage platform accounts');
    await expect(service.setAdminStatus(normalAdmin, 'admin-2', false)).rejects.toThrow('Only a Super Admin can manage platform accounts');
    await expect(service.resetAdminPassword(normalAdmin, 'admin-2', 'ChangeMe@123')).rejects.toThrow('Only a Super Admin can manage platform accounts');
    await expect(service.resetManagedUserPassword(normalAdmin, 'vendor-user', 'ChangeMe@123')).rejects.toThrow('Only a Super Admin can manage platform accounts');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });
  it('returns stable public approval IDs without replacing action UUIDs', async () => {
    const tx: any = {
      $queryRaw: jest.fn(),
      publicIdentifier: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockImplementation(({ create }: any) => create),
      },
    };
    const prisma: any = {
      publicIdentifier: {},
      vendorProfile: { findMany: jest.fn().mockResolvedValue([{
        id: 'vendor-profile-uuid', tenantId: 'vendor-tenant', legalBusinessName: 'Demo Vendor',
        tenant: { vendorOnboarding: { status: 'SUBMITTED', submittedAt: new Date('2026-10-30T12:00:00Z'), submittedBy: { fullName: 'Vendor owner' } } },
      }]) },
      $transaction: jest.fn((callback: any) => callback(tx)),
    };
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.approvals('VENDOR')).resolves.toMatchObject([{ id: 'vendor-profile-uuid', publicCode: 'APR-000001', type: 'VENDOR', status: 'SUBMITTED', requesterName: 'Vendor owner' }]);
    expect(prisma.vendorProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { verificationStatus: 'PENDING', tenant: { vendorOnboarding: { is: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } } } },
    }));
    expect(tx.publicIdentifier.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ entityType: 'APPROVAL', entityId: 'VENDOR:vendor-profile-uuid', publicCode: 'APR-000001' }) }));
  });

  it('queues a failed refund with its booking reference and failure time', async () => {
    const requestedAt = new Date('2026-11-01T08:00:00Z');
    const updatedAt = new Date('2026-11-02T10:00:00Z');
    const prisma = {
      refund: { findMany: jest.fn().mockResolvedValue([{
        id: 'refund-1', bookingId: 'booking-1', booking: { bookingCode: 'VY-001' },
        status: 'FAILED', requestedAt, updatedAt, amount: '4800.00', currency: 'INR',
      }]) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityId: 'booking-1', publicCode: 'VY-PUBLIC' }]) },
    };
    const service = new AdminService(prisma as any, {} as any, {} as any);

    await expect(service.approvals('REFUND', 'reviewer', true)).resolves.toMatchObject([{
      id: 'refund-1', ownerId: 'booking-1', title: 'Failed refund · VY-PUBLIC', status: 'FAILED', amount: 4800, updatedAt,
    }]);
    expect(prisma.refund.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        status: { in: ['PENDING', 'FAILED'] },
        OR: [{ reviewDecision: null }, { reviewDecision: 'APPROVED' }],
        AND: [{ OR: [{ autoReason: null }, { status: 'FAILED' }] }],
      },
    }));
  });

  it('routes canonical payout reviews and exceptions with their actual event times', async () => {
    const createdAt = new Date('2026-10-30T12:00:00Z');
    const attemptedAt = new Date('2026-11-01T12:00:00Z');
    const approvalAt = new Date('2026-11-02T12:00:00Z');
    const payout = { createdAt, tenantId: 'vendor-1', amount: '6300.00', currency: 'INR',
      tenant: { name: 'Sample Vendor', vendorProfile: { legalBusinessName: 'Coastal Adventures' } },
      attempts: [{ occurredAt: attemptedAt }], releaseApprovalRequests: [] };
    const prisma = {
      payout: { findMany: jest.fn().mockResolvedValue([
        { ...payout, id: 'exception', status: 'RECONCILIATION_REQUIRED' },
        { ...payout, id: 'failure', status: 'RELEASE_FAILED' },
        { ...payout, id: 'ready', status: 'READY_TO_RELEASE', releaseApprovalRequests: [{
          status: 'PENDING', createdAt: approvalAt, requestedBy: { fullName: 'Finance Maker' },
        }] },
      ]) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([
        { entityId: 'exception', publicCode: 'PO-001' }, { entityId: 'ready', publicCode: 'PO-003' },
      ]) },
    };
    const service = new AdminService(prisma as any, {} as any, {} as any);

    await expect(service.approvals('PAYOUT', 'reviewer', true)).resolves.toMatchObject([
      { id: 'exception', title: 'Payout needs reconciliation · PO-001', updatedAt: attemptedAt },
      { id: 'failure', ownerName: 'Coastal Adventures', title: 'Failed payout · Coastal Adventures', updatedAt: attemptedAt },
      { id: 'ready', title: 'Payout release review · PO-003', requesterName: 'Finance Maker', updatedAt: approvalAt },
    ]);
    expect(prisma.payout.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { recordType: 'CANONICAL', status: { in: ['READY_TO_RELEASE', 'RELEASE_FAILED', 'RECONCILIATION_REQUIRED'] } },
    }));
  });

  it('resolves public product IDs to navigable Admin records', async () => {
    const prisma: any = lookupPrisma({
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityType: 'PRODUCT', entityId: 'product-uuid', publicCode: 'TA-GA-0318' }]) },
      product: { findUnique: jest.fn().mockResolvedValue({ productCode: 'TA-GA-0318', currentRevision: { productName: 'North Goa Tour', cityName: 'Panaji', stateName: 'Goa' } }) },
    });
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.globalLookup('TA-GA-0318')).resolves.toMatchObject({ items: [{ id: 'product-uuid', publicCode: 'TA-GA-0318', title: 'North Goa Tour', page: 'products' }] });
    expect(prisma.publicIdentifier.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { publicCode: { contains: 'TA-GA-0318', mode: 'insensitive' } }, take: 25 }));
  });

  it('returns the parent activity for option and rate plan identifiers', async () => {
    const product = { id: 'activity-1', currentRevision: { productName: 'Coastal Kayaking' } };
    const prisma = lookupPrisma({
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([
        { entityType: 'VARIANT', entityId: 'option-1', publicCode: 'OPT-0001' },
        { entityType: 'RATE_PLAN', entityId: 'plan-1', publicCode: 'RATE-0001' },
      ]) },
      productVariant: { findUnique: jest.fn().mockResolvedValue({ name: 'Sunset kayak', product }) },
      ratePlan: { findUnique: jest.fn().mockResolvedValue({ name: 'Sunset price', variant: { product } }) },
    });
    const service = new AdminService(prisma as any, {} as any, {} as any);
    await expect(service.globalLookup('0001')).resolves.toMatchObject({ items: [
      { id: 'option-1', productId: 'activity-1', page: 'products' },
      { id: 'plan-1', productId: 'activity-1', page: 'products' },
    ] });
  });

  it('retains linked booking and agency IDs for Finance lookup results', async () => {
    const prisma = lookupPrisma({
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([
        { entityType: 'REFUND', entityId: 'refund-1', publicCode: 'RF-0001' },
        { entityType: 'WALLET_LEDGER', entityId: 'wallet-1', publicCode: 'WAL-0001' },
      ]) },
      refund: { findUnique: jest.fn().mockResolvedValue({ status: 'FAILED', amount: '150', currency: 'INR', bookingId: 'booking-1' }) },
      agentWalletLedger: { findUnique: jest.fn().mockResolvedValue({
        entryType: 'CREDIT', amount: '150', agentTenantId: 'agency-1', agentTenant: { name: 'Travel agency' },
      }) },
    });
    const service = new AdminService(prisma as any, {} as any, {} as any);
    await expect(service.globalLookup('0001')).resolves.toMatchObject({ items: [
      { id: 'refund-1', bookingId: 'booking-1', page: 'refunds' },
      { id: 'wallet-1', walletAgency: 'agency-1', page: 'settlements' },
    ] });
  });

  it('issues and renews a pending agency invitation without attaching it to an existing account', async () => {
    const tx = { $executeRaw: jest.fn(), user: { findUnique: jest.fn() }, tenant: { create: jest.fn().mockResolvedValue({ id: 'agency' }) },
      vendorTeamInvitation: { findFirst: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
    const audit = { write: jest.fn() };
    const db = { $transaction: (run: (db: typeof tx) => unknown) => run(tx) };
    const service = new AdminService(db as any, audit as any, {} as any);
    const actor = { sub: 'admin', role: 'ADMIN' } as any;
    const input = { agencyName: 'Coastal Travel', email: 'OWNER@example.test' };
    const initial = await service.inviteAgency(actor, input);
    expect(initial.tenantId).toBe('agency');
    const saved = tx.tenant.create.mock.calls[0][0].data;
    expect(saved.kind).toBe('TRAVEL_AGENT');
    expect(saved.vendorTeamInvitations.create).toMatchObject({ email: 'owner@example.test', role: 'OWNER', tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(JSON.stringify(saved)).not.toContain(initial.inviteToken);
    tx.vendorTeamInvitation.findFirst.mockResolvedValue({ id: 'i', tenantId: 'agency', tenant: { name: input.agencyName, _count: { users: 0 } } });
    const renewed = await service.inviteAgency(actor, input);
    expect(renewed.tenantId).toBe(initial.tenantId);
    expect(renewed.inviteToken).not.toBe(initial.inviteToken);
    expect(tx.tenant.create).toHaveBeenCalledTimes(1);
    expect(tx.vendorTeamInvitation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'i', status: 'INVITED' } }));
    tx.user.findUnique.mockResolvedValue({ id: 'registered' });
    await expect(service.inviteAgency(actor, input)).rejects.toThrow('already uses this email');
    expect(audit.write).toHaveBeenCalledTimes(2);
  });

  it('limits agency activity to one agency and omits booking details for finance', async () => {
    const db = { tenant: { findFirst: jest.fn().mockResolvedValue({ id: 'agency' }) },
      agentWalletLedger: { findMany: jest.fn().mockResolvedValue([]) }, booking: { findMany: jest.fn().mockResolvedValue([]) },
      agentProfile: { findUnique: jest.fn().mockResolvedValue(null) } };
    const service = new AdminService(db as any, {} as any, {} as any);
    await expect(service.agentActivity({ role: 'ADMIN', staffRole: 'FINANCE' } as any, 'agency')).resolves.toEqual({
      ledger: [], bookings: null, canOpenWalletLedger: true, verification: null,
    });
    expect(db.booking.findMany).not.toHaveBeenCalled();
    await service.agentActivity({ role: 'ADMIN' } as any, 'agency');
    expect(db.booking.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ agentTenantId: 'agency', product: { isTestData: false } }), take: 5,
    }));
    expect(db.agentWalletLedger.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { agentTenantId: 'agency' }, take: 5 }));
  });

  it('blocks an application decision until the invited agency owner joins', async () => {
    const updatedAt = new Date('2026-12-01T00:00:00.000Z');
    const tx = {
      $queryRaw: jest.fn(),
      agentProfile: {
        findFirst: jest.fn().mockResolvedValue({ verificationStatus: 'PENDING', updatedAt,
          tenant: { _count: { vendorTeamInvitations: 1, users: 0 } } }),
        update: jest.fn(),
      },
    };
    const db = { $transaction: (run: (client: typeof tx) => unknown) => run(tx) };
    const service = new AdminService(db as any, {} as any, {} as any);

    await expect(service.decideAgentApplication(actor, 'agency', 'REQUEST_DOCUMENTS', {
      expectedUpdatedAt: updatedAt.toISOString(), reason: 'Provide the agency registration.',
      gstinVerified: false, panMatches: false, membershipVerified: false, directorKycVerified: false, evidenceReference: '',
    })).rejects.toThrow('The agency owner must accept the invitation before review.');
    expect(tx.agentProfile.update).not.toHaveBeenCalled();
  });

  it('restricts agency KYC evidence and payment references to staff with governance access', async () => {
    const db = {
      tenant: { findFirst: jest.fn().mockResolvedValue({ id: 'agency' }) },
      agentProfile: { findUnique: jest.fn().mockResolvedValue({
        reviewedBy: { fullName: 'Reviewer' }, applicationEvidence: {
          gstinVerified: true, membershipVerified: false, reference: 'CASE-42', archivedDocument: 'private-document',
        },
      }) },
      agentWalletLedger: { findMany: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'entry-1', reference: 'UTR-42' }]) },
      booking: { findMany: jest.fn().mockResolvedValue([]) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityId: 'entry-1', publicCode: 'WLT-42' }]) },
    };
    const service = new AdminService(db as any, {} as any, {} as any);
    await expect(service.agentActivity({ role: 'ADMIN', staffRole: 'OPERATIONS' } as any, 'agency')).resolves.toEqual({ ledger: [], bookings: [] });
    expect(db.agentProfile.findUnique).not.toHaveBeenCalled();
    expect(db.agentWalletLedger.findMany.mock.calls[0][0].select).not.toHaveProperty('reference');
    await expect(service.agentActivity({ role: 'ADMIN', staffRole: 'FINANCE' } as any, 'agency')).resolves.toEqual({
      ledger: [{ id: 'entry-1', reference: 'UTR-42', publicCode: 'WLT-42' }], bookings: null, canOpenWalletLedger: true,
      verification: { reviewerName: 'Reviewer', checks: {
        gstinVerified: true, membershipVerified: false, panMatches: null, directorKycVerified: null, reference: 'CASE-42',
      } },
    });
  });

  it('includes stable public agent IDs in the Admin agent list', async () => {
    const agent = { id: 'agent-tenant-uuid', kind: 'TRAVEL_AGENT', name: 'Coastal Travel', agentProfile: { legalBusinessName: 'Coastal Travel Pvt Ltd' }, agentCommercialProfile: null, users: [] };
    const prisma: any = {
      tenant: { findMany: jest.fn().mockResolvedValue([agent]) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityId: agent.id, publicCode: 'AGT-000042' }]) },
      booking: { groupBy: jest.fn().mockResolvedValue([{ agentTenantId: agent.id, currency: 'USD', _count: { _all: 1 }, _sum: { amount: 40 } }, { agentTenantId: agent.id, currency: 'INR', _count: { _all: 2 }, _sum: { amount: 210 } }]) },
    };
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.agents()).resolves.toMatchObject([{ id: agent.id, publicCode: 'AGT-000042', name: agent.name, bookings30d: 3, sales30d: [{ currency: 'USD', amount: '40' }, { currency: 'INR', amount: '210' }] }]);
    expect(prisma.publicIdentifier.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { entityType: 'AGENT', entityId: { in: [agent.id] } } }));
  });

  it('resolves API partner public IDs to the Distribution Admin page', async () => {
    const prisma: any = lookupPrisma({
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityType: 'DISTRIBUTION_CHANNEL', entityId: 'channel-uuid', publicCode: 'APP-0003' }]) },
      distributionChannel: { findUnique: jest.fn().mockResolvedValue({ code: 'VOYA_API', name: 'Acme Distribution', type: 'PARTNER_API', active: true }) },
    });
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.globalLookup('APP-0003')).resolves.toMatchObject({ items: [{ id: 'channel-uuid', entityType: 'DISTRIBUTION_CHANNEL', publicCode: 'APP-0003', title: 'Acme Distribution', detail: 'APP-0003 · VOYA_API · PARTNER_API · Active', page: 'distribution' }] });
  });

  it('searches platform coupons by their public ID and returns the customer code', async () => {
    const prisma: any = lookupPrisma({
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityType: 'PLATFORM_COUPON', entityId: 'coupon-uuid', publicCode: 'CPN-0007' }]) },
      platformCoupon: { findUnique: jest.fn().mockResolvedValue({ code: 'GOAFEST', name: 'Goa Fest', status: 'ACTIVE' }) },
    });
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.globalLookup('CPN-0007')).resolves.toMatchObject({ items: [{ id: 'coupon-uuid', publicCode: 'CPN-0007', title: 'Goa Fest', detail: 'CPN-0007 · GOAFEST · ACTIVE', page: 'promotions' }] });
  });

  it('searches commission invoice IDs and returns the Finance record', async () => {
    const prisma: any = lookupPrisma({
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityType: 'COMMISSION_INVOICE', entityId: 'invoice-uuid', publicCode: 'INV/2627/000184' }]) },
      commissionInvoice: { findUnique: jest.fn().mockResolvedValue({ invoiceNumber: 'INV/2627/000184', vendorLegalName: 'Demo Vendor', status: 'ISSUED', totalAmount: '118.00', currency: 'INR' }) },
    });
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.globalLookup('INV/2627/000184')).resolves.toMatchObject({ items: [{ id: 'invoice-uuid', publicCode: 'INV/2627/000184', title: 'Commission invoice · Demo Vendor', detail: 'INV/2627/000184 · ISSUED · 118 INR', page: 'settlements' }] });
  });

  it('resolves vendor document IDs to the owning vendor', async () => {
    const prisma: any = lookupPrisma({
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([{ entityType: 'VENDOR_DOCUMENT', entityId: 'document-uuid', publicCode: 'DOC-004188' }]) },
      vendorDocument: { findUnique: jest.fn().mockResolvedValue({ type: 'GST_CERTIFICATE', currentStatus: 'VERIFIED', tenant: { name: 'Vendor', vendorProfile: { legalBusinessName: 'Demo Vendor' } } }) },
    });
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.globalLookup('DOC-004188')).resolves.toMatchObject({ items: [{ id: 'document-uuid', entityType: 'VENDOR_DOCUMENT', publicCode: 'DOC-004188', title: 'Demo Vendor · GST CERTIFICATE', detail: 'DOC-004188 · VERIFIED', page: 'vendors' }] });
  });

  it('resolves vendor voucher prefixes and generated voucher codes', async () => {
    const prisma: any = lookupPrisma({
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
      vendorProfile: { findMany: jest.fn().mockResolvedValue([{ tenantId: 'vendor-uuid', voucherShortCode: 'GCE', legalBusinessName: 'Goa Coastal Excursions', operatingCity: 'Panaji', tenant: { name: 'Goa Coastal' } }]) },
      voucherVersion: { findMany: jest.fn().mockResolvedValue([{ id: 'voucher-uuid', voucherCode: 'GCE-7H2K-91QZ', status: 'CURRENT', booking: { id: 'booking-uuid', bookingCode: 'BK-26110482', customerName: 'Riya Shah' } }]) },
    });
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.globalLookup('GCE')).resolves.toMatchObject({ items: [
      { id: 'vendor-uuid', entityType: 'VENDOR_SHORT_CODE', publicCode: 'GCE', title: 'Goa Coastal Excursions', detail: 'GCE · Panaji', page: 'vendors' },
      { id: 'booking-uuid', entityType: 'VOUCHER', publicCode: 'GCE-7H2K-91QZ', title: 'Riya Shah', detail: 'GCE-7H2K-91QZ · CURRENT · BK-26110482', page: 'bookings' },
    ] });
  });

  it('assigns stable prototype-format public IDs to promotions and platform coupons', async () => {
    const coupon = { id: 'coupon-uuid', code: 'GOAFEST', name: 'Goa Fest', discountType: 'PERCENT', discountValue: 12, startsAt: new Date('2026-11-01'), endsAt: new Date('2026-11-15'), status: 'PENDING_APPROVAL', redeemedCount: 0 };
    const tx: any = {
      platformCoupon: { create: jest.fn().mockResolvedValue(coupon) },
      publicIdentifier: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockImplementation(({ create }: any) => create),
      },
      publicIdentifierSequence: { upsert: jest.fn().mockResolvedValue({ lastValue: 1 }) },
    };
    const prisma: any = { $transaction: jest.fn((callback: any) => callback(tx)) };
    const audit = { write: jest.fn() };
    const service = new AdminService(prisma, audit as any, {} as any);

    await expect(service.createPlatformCoupon(actor, { code: 'goafest', name: 'Goa Fest', discountType: 'PERCENT', discountValue: '12', startsAt: '2026-11-01', endsAt: '2026-11-15' })).resolves.toMatchObject({ id: 'coupon-uuid', publicCode: 'CPN-0001', code: 'GOAFEST' });
    expect(tx.publicIdentifier.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ entityType: 'PLATFORM_COUPON', entityId: 'coupon-uuid', publicCode: 'CPN-0001' }) }));
    expect(audit.write).toHaveBeenCalledWith(tx, expect.objectContaining({ afterState: expect.objectContaining({ publicCode: 'CPN-0001', code: 'GOAFEST' }) }));
  });

  it('rejects invalid coupon amounts and incomplete dates before writing a proposal', async () => {
    const transaction = jest.fn();
    const service = new AdminService({ $transaction: transaction } as any, {} as any, {} as any);
    const input = { code: 'FIRSTTRIP', name: 'First trip', discountType: 'PERCENT', discountValue: '10', budgetAmount: '50000' };

    await expect(service.createPlatformCoupon(actor, { ...input, budgetAmount: '1e3' })).rejects.toThrow('Budget must be');
    await expect(service.createPlatformCoupon(actor, { ...input, budgetAmount: '50000.001' })).rejects.toThrow('Budget must be');
    await expect(service.createPlatformCoupon(actor, { ...input, discountType: 'FIXED', discountCap: '300' })).rejects.toThrow('Only a percentage discount');
    await expect(service.createPlatformCoupon(actor, { ...input, startsAt: '2026-12-20' })).rejects.toThrow('valid coupon date window');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('saves a conditional vendor promotion and includes the last activity day', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      product: { findFirst: jest.fn().mockResolvedValue({ tenantId: 'vendor-1' }) },
      promotion: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn(({ data }) => ({ id: 'promo-1', ...data })) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn(({ create }) => create) },
      publicIdentifierSequence: { upsert: jest.fn().mockResolvedValue({ lastValue: 1 }) },
    };
    const audit = { write: jest.fn() };
    const service = new AdminService({ $transaction: (run: any) => run(tx) } as any, audit as any, {} as any);
    const input = { productId: 'product-1', name: 'Early bird', promotionType: 'EARLY_BIRD', discountPercent: 10,
      startsAt: '2027-01-04', endsAt: '2027-01-04', validWeekdays: ['MON', 'TUE'] };
    await expect(service.createPromotion(actor, input)).rejects.toThrow('booking condition');
    expect(tx.promotion.create).not.toHaveBeenCalled();
    const endsAt = new Date('2027-01-04T23:59:59.999Z');
    await expect(service.createPromotion(actor, { ...input, conditionValue: 15 })).resolves.toMatchObject({
      publicCode: 'PRM-0001', conditionValue: 15, validWeekdays: ['MON', 'TUE'], endsAt,
    });
    expect(tx.promotion.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ startsAt: { lte: endsAt } }) }));
    expect(audit.write).toHaveBeenCalledWith(tx, expect.objectContaining({
      action: 'ADMIN_PROMOTION_CREATED', afterState: expect.objectContaining({ conditionValue: 15, validWeekdays: ['MON', 'TUE'] }),
    }));
  });

  it('returns stored promotion and coupon public IDs on Admin list endpoints', async () => {
    const promotion = { id: 'promotion-uuid', productId: 'product-1', name: 'Early bird', promotionType: 'EARLY_BIRD', discountPercent: '10', discountAmount: null, startsAt: new Date('2026-11-01'), endsAt: new Date('2026-11-15'), bookingStartsAt: null, bookingEndsAt: null, validWeekdays: [], stackWithPlatform: false, fundingOwner: 'SUPPLIER', maxDiscountedBookings: 3, active: true, product: { productCode: 'TA-GA-0001', currentRevision: { productName: 'Goa tour' }, tenant: { id: 'vendor-1', name: 'Vendor', vendorProfile: null } } };
    const coupon = { id: 'coupon-uuid', code: 'GOAFEST', redeemedCount: 3 };
    const prisma: any = {
      promotion: { findMany: jest.fn().mockResolvedValue([promotion]) },
      platformCoupon: { findMany: jest.fn().mockResolvedValue([coupon]) },
      platformCouponRedemption: { groupBy: jest.fn().mockResolvedValue([
        { couponId: 'coupon-uuid', status: 'APPROVED', alreadyCounted: true, _count: { _all: 1 }, _sum: { amount: '200.50' } },
        { couponId: 'coupon-uuid', status: 'APPROVED', alreadyCounted: false, _count: { _all: 1 }, _sum: { amount: '100.20' } },
      ]) },
      publicIdentifier: { findMany: jest.fn().mockImplementation(({ where }: any) => Promise.resolve([{ entityId: where.entityId.in[0], publicCode: where.entityType === 'PROMOTION' ? 'PRM-0002' : 'CPN-0001' }])) },
      $queryRaw: jest.fn().mockResolvedValue([{ promotionId: 'promotion-uuid', bookings: 2n, sales: '1500', limitUses: 3n }]),
    };
    const service = new AdminService(prisma, {} as any, {} as any);

    await expect(service.promotions()).resolves.toMatchObject([{
      id: 'promotion-uuid', publicCode: 'PRM-0002', bookings: 2, maxDiscountedBookings: 3, bookingLimitReached: true,
    }]);
    await expect(service.platformCoupons()).resolves.toMatchObject([{ id: 'coupon-uuid', publicCode: 'CPN-0001', code: 'GOAFEST',
      bookings: 4, budgetUsed: null, verifiedSpend: '300.70', verifiedCount: 2, redemptionsWithoutAmount: 2 }]);
  });

  it.each([
    { limits: { budgetAmount: '300.70' }, message: 'reached its budget' },
    { limits: { maxRedemptions: 1 }, message: 'reached its redemption limit' },
    { limits: { budgetAmount: '500', redeemedCount: 1 }, message: 'Reconcile historical coupon spend' },
    { limits: { endsAt: new Date('2020-01-01') }, message: 'validity period has ended' },
  ])('rejects coupon resumption when $message', async ({ limits, message }) => {
    const coupon = { id: 'coupon-1', status: 'PAUSED', redeemedCount: 0, ...limits };
    const updateMany = jest.fn();
    const tx = {
      $queryRaw: jest.fn(),
      platformCoupon: { findFirst: jest.fn().mockResolvedValue(coupon), updateMany },
      platformCouponRedemption: { groupBy: jest.fn().mockResolvedValue([
        { couponId: coupon.id, status: 'APPROVED', alreadyCounted: false, _count: { _all: 1 }, _sum: { amount: '300.70' } },
        { couponId: coupon.id, status: 'PENDING', alreadyCounted: false, _count: { _all: 1 }, _sum: { amount: '100.00' } },
      ]) },
    };
    const audit = { write: jest.fn() };
    const service = new AdminService({ $transaction: (run: any) => run(tx) } as any, audit as any, {} as any);
    await expect(service.setPlatformCouponStatus(actor, coupon.id, 'ACTIVE')).rejects.toThrow(message);
    expect(updateMany).not.toHaveBeenCalled();
    expect(audit.write).not.toHaveBeenCalled();
  });


  it('atomically records a promotion pause and vendor notice, including retries', async () => {
    const reason = 'Review rates for price parity.';
    const product = { tenantId: 'vendor-1', deletedAt: null, isTestData: false };
    let row = { id: 'promotion-1', active: true, adminPauseReason: null as string | null, product, updatedAt: new Date() };
    const updateMany = jest.fn(({ data }) => {
      row = { ...row, ...data };
      return { count: 1 };
    });
    const tx = { promotion: { findUnique: jest.fn(() => row), updateMany } };
    const audit = { write: jest.fn() };
    const outbox = { enqueue: jest.fn() };
    const service = new AdminService({ $transaction: (run: any) => run(tx) } as any, audit as any, outbox as any);
    await expect(service.updatePromotion(actor, row.id, { active: false, reason: '   ' })).rejects.toThrow('Enter a reason');
    await expect(service.updatePromotion(actor, row.id, { active: false, reason: ' ' + reason })).resolves.toMatchObject({ active: false });
    await service.updatePromotion(actor, row.id, { active: false, reason });
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(tx, expect.objectContaining({
      tenantId: 'vendor-1', eventType: 'VENDOR_PROMOTION_MODERATION_EMAIL_REQUESTED',
      payload: expect.objectContaining({ active: false, reason }),
    }));
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(audit.write).toHaveBeenCalledWith(tx, expect.objectContaining({ action: 'ADMIN_PROMOTION_PAUSED', reason }));
    await expect(service.updatePromotion(actor, row.id, { active: true })).resolves.toMatchObject({ active: true });
    expect(row.adminPauseReason).toBeNull();
  });

  it('includes pending agent wallet credits in the approvals queue with maker-checker context', async () => {
    const prisma: any = {
      agentWalletCreditApprovalRequest: { findMany: jest.fn().mockResolvedValue([{ id: 'credit-1', agentTenantId: 'agent-1', amount: '250.00', paymentMethod: 'UPI', reference: 'UPI-123', reason: 'Verified receipt', status: 'PENDING', requestedById: 'maker-1', createdAt: new Date('2026-11-01T10:00:00Z'), agentTenant: { id: 'agent-1', name: 'Demo Agent' }, requestedBy: { id: 'maker-1', fullName: 'Maker Admin', email: 'maker@test' } }]) },
    };
    const service = new AdminService(prisma, {} as any, {} as any);
    await expect(service.approvals('AGENT_WALLET_CREDIT', 'checker-1')).resolves.toEqual([expect.objectContaining({ id: 'credit-1', type: 'AGENT_WALLET_CREDIT', ownerName: 'Demo Agent', requesterName: 'Maker Admin', paymentMethod: 'UPI', reference: 'UPI-123', requestReason: 'Verified receipt', canDecide: true, amount: 250 })]);
    await expect(service.approvals('AGENT_WALLET_CREDIT', 'maker-1')).resolves.toEqual([expect.objectContaining({ id: 'credit-1', canDecide: false })]);
  });

  it('includes agent commercial proposals with the proposed terms and blocks the maker from deciding', async () => {
    const prisma: any = {
      agentCommercialChangeRequest: { findMany: jest.fn().mockResolvedValue([{ id: 'change-1', tenantId: 'agent-1', status: 'PENDING', createdById: 'maker-1', proposedConfiguration: { commissionPercent: 12 }, requestReason: 'Agreed annual terms', createdAt: new Date('2026-11-01T10:00:00Z'), tenant: { id: 'agent-1', name: 'Demo Agent' }, createdBy: { id: 'maker-1', fullName: 'Maker Admin', email: 'maker@test' } }]) },
    };
    const service = new AdminService(prisma, {} as any, {} as any);
    await expect(service.approvals('AGENT_COMMERCIAL', 'checker-1')).resolves.toEqual([expect.objectContaining({ id: 'change-1', type: 'AGENT_COMMERCIAL', ownerName: 'Demo Agent', requesterName: 'Maker Admin', canDecide: true, proposedConfiguration: { commissionPercent: 12 }, requestReason: 'Agreed annual terms' })]);
    await expect(service.approvals('AGENT_COMMERCIAL', 'maker-1')).resolves.toEqual([expect.objectContaining({ id: 'change-1', canDecide: false })]);
  });

  it('returns vendor metrics and distinguishes onboarding defaults from currently effective rate-plan terms', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      id: 'tenant-1', name: 'Demo Vendor', vendorProfile: { defaultSupplierModel: 'NET_RATE', defaultSupplierCommissionPercent: null },
      products: [{ id: 'product-1', variants: [{ ratePlans: [{ commercialVersions: [{ supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '18.0000' }] }] }] }],
    });
    const findMany = jest.fn().mockResolvedValue([
      { id: 'b1', status: 'CONFIRMED', bookingMode: 'MANUAL_ON_REQUEST', confirmedAt: new Date(), amount: 1200, cancellation: null },
      { id: 'b2', status: 'VENDOR_REJECTED', bookingMode: 'VENDOR_CONFIRMATION', confirmedAt: null, amount: 900, cancellation: null },
      { id: 'b3', status: 'PENDING_MANUAL_REVIEW', bookingMode: 'MANUAL_ON_REQUEST', confirmedAt: null, amount: 450, cancellation: null },
      { id: 'b4', status: 'CANCELLED', bookingMode: 'VENDOR_CONFIRMATION', confirmedAt: new Date(), amount: 300, cancellation: { initiator: 'VENDOR' } },
      { id: 'b5', status: 'CONFIRMATION_EXPIRED', bookingMode: 'VENDOR_CONFIRMATION', confirmedAt: null, amount: 0, cancellation: null },
    ]);
    const prisma: any = { tenant: { findFirst }, booking: { findMany } };
    const service = new AdminService(prisma, {} as any, {} as any);

    const vendor = await service.vendor('tenant-1');

    expect(vendor.metrics).toMatchObject({ bookings: 5, gmv: 2850, acceptanceRate: 50, cancellationsByVendor: 20, cancellationsByVendorCount: 1, rating: null, ratingAvailable: false });
    expect(vendor.commercialTerms).toMatchObject({ model: 'NET_RATE', commissionPercent: null, source: 'vendor onboarding defaults' });
    expect(vendor.ratePlanTerms).toMatchObject({ model: 'COMMISSIONABLE', commissionPercent: 18, source: 'active rate-plan commercial versions' });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ bookingMode: true, confirmedAt: true, cancellation: expect.any(Object) }) }));
    const productsQuery = findFirst.mock.calls[0][0].include.products;
    expect(productsQuery.where).toEqual({ deletedAt: null });
    expect(productsQuery.include.variants.where).toEqual({ status: { not: 'ARCHIVED' }, archivedAt: null });
    const ratePlansQuery = productsQuery.include.variants.include.ratePlans;
    expect(ratePlansQuery.where).toEqual({ status: 'ACTIVE' });
    const versionsWhere = ratePlansQuery.include.commercialVersions.where;
    expect(versionsWhere).toMatchObject({ status: 'ACTIVE', effectiveFrom: { lte: expect.any(Date) } });
    expect(versionsWhere.OR).toHaveLength(2);
  });

  it('creates a vendor account with a random password and returns an invite requirement, never the password', async () => {
    const user = { id: 'vendor-user', email: 'vendor@example.com', fullName: 'Demo Vendor', role: UserRole.VENDOR, tenantId: 'tenant-1', active: true };
    const tx: any = { tenant: { create: jest.fn().mockResolvedValue({ id: 'tenant-1' }) }, vendorOutlet: { create: jest.fn().mockResolvedValue({ id: 'outlet-1' }) }, user: { create: jest.fn().mockResolvedValue(user) }, vendorProfile: { create: jest.fn().mockResolvedValue({}) }, publicIdentifierSequence: { upsert: jest.fn().mockResolvedValue({ lastValue: 1 }) } };
    const prisma: any = { user: { findUnique: jest.fn().mockResolvedValue(null) }, $transaction: jest.fn((callback: any) => callback(tx)) };
    const service = new AdminService(prisma, { write: jest.fn() } as any, { enqueue: jest.fn() } as any);
    const result = await service.createVendor(actor, { vendorName: 'Demo Vendor', ownerName: 'Demo Owner', cityName: 'Malvan', mobile: '+919422018833', supplierType: 'DIRECT_OPERATOR', email: 'Vendor@example.com', commercialModel: 'COMMISSIONABLE', commissionPercent: 18, accountManagerName: 'Ops One' });
    expect(tx.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ email: 'vendor@example.com', fullName: 'Demo Owner', role: UserRole.VENDOR, passwordHash: expect.any(String), mustChangePassword: true }) }));
    expect(tx.vendorProfile.create).toHaveBeenCalledWith({ data: expect.objectContaining({ legalBusinessName: 'Demo Vendor', operatingCity: 'Malvan', registrationMobile: '+919422018833', supplierType: 'DIRECT_OPERATOR', accountManagerName: 'Ops One', defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: 18, voucherShortCode: 'AAA' }) });
    expect(result).toMatchObject({ email: 'vendor@example.com', inviteRequired: true, vendorName: 'Demo Vendor' });
    expect(result).not.toHaveProperty('temporaryPassword');
  });

  it('requires a valid default commission for commission-based vendor setup', async () => {
    const service = new AdminService({} as any, {} as any, {} as any);
    await expect(service.createVendor(actor, { vendorName: 'Commission Vendor', email: 'vendor@example.com', commercialModel: 'COMMISSIONABLE' })).rejects.toThrow('Commission percent is required');
    await expect(service.createVendor(actor, { vendorName: 'Commission Vendor', email: 'vendor@example.com', commercialModel: 'NET_RATE', commissionPercent: 120 })).rejects.toThrow('Commission must be between 0 and 100');
  });

  it('shows vendor onboarding commercial defaults until rate-plan terms take over', async () => {
    const prisma: any = {
      tenant: { findMany: jest.fn().mockResolvedValue([{
        id: 'tenant-1', name: 'Demo Vendor', createdAt: new Date('2026-12-01T00:00:00Z'),
        vendorProfile: { verificationStatus: 'PENDING', defaultSupplierModel: 'NET_RATE', defaultSupplierCommissionPercent: 12.5 },
        products: [], _count: { products: 0 }, auditLogs: [], vendorDocuments: [],
        vendorOnboarding: { status: 'UNDER_REVIEW', currentStep: 1, submittedAt: null },
      }]) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
      vendorReview: { groupBy: jest.fn().mockResolvedValue([]) },
      booking: { groupBy: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const service = new AdminService(prisma, {} as any, {} as any);

    const [vendor] = await service.vendors();

    expect(vendor).toMatchObject({ commercialModel: 'NET_RATE', commissionPercent: 12.5, stage: 'DOCUMENTS',
      onboardingTarget: { dueAt: new Date('2026-12-15T00:00:00Z') } });
    expect(prisma.tenant.findMany).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ vendorProfile: expect.objectContaining({ select: expect.objectContaining({ defaultSupplierModel: true, defaultSupplierCommissionPercent: true }) }) }) }));
  });

  it('does not average vendor commissions across different effective contracts', async () => {
    const prisma: any = {
      tenant: { findMany: jest.fn().mockResolvedValue([{
        id: 'tenant-mixed', name: 'Mixed Vendor', createdAt: new Date('2026-12-01T00:00:00Z'),
        vendorProfile: { verificationStatus: 'VERIFIED', defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: 18 },
        products: [{ variants: [{ ratePlans: [
          { commercialVersions: [{ supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: 18 }] },
          { commercialVersions: [{ supplierModel: 'NET_RATE', supplierCommissionPercent: null }] },
        ] }] }],
        _count: { products: 1 }, auditLogs: [],
      }]) },
      publicIdentifier: { findMany: jest.fn().mockResolvedValue([]) },
      vendorReview: { groupBy: jest.fn().mockResolvedValue([]) },
      booking: { groupBy: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const service = new AdminService(prisma, {} as any, {} as any);

    const [vendor] = await service.vendors();

    expect(vendor).toMatchObject({ commercialModel: 'MIXED', commissionPercent: null, commissionVaries: true, commissionValues: [18],
      onboardingTarget: null });
    const versionsWhere = prisma.tenant.findMany.mock.calls[0][0].select.products.select.variants.select.ratePlans.select.commercialVersions.where;
    expect(versionsWhere).toMatchObject({ status: 'ACTIVE', effectiveFrom: { lte: expect.any(Date) } });
    expect(versionsWhere.OR).toHaveLength(2);
  });

  it('requires a different Admin to approve a vendor commercial change and persists only after approval', async () => {
    const request = { id: 'change-1', tenantId: 'tenant-1', proposedSupplierModel: 'COMMISSIONABLE', proposedCommissionPercent: 18, requestReason: 'Updated agreement', status: 'PENDING', createdById: 'admin-1' };
    const tx: any = {
      $queryRaw: jest.fn(),
      vendorCommercialChangeRequest: { findFirst: jest.fn().mockResolvedValue(request), update: jest.fn().mockResolvedValue({ ...request, status: 'APPROVED', reviewedById: 'admin-2' }) },
      vendorProfile: { findUniqueOrThrow: jest.fn().mockResolvedValue({ defaultSupplierCommissionPercent: 14 }), update: jest.fn().mockResolvedValue({ tenantId: 'tenant-1' }) },
    };
    const prisma: any = { $transaction: jest.fn((callback: any) => callback(tx)) };
    const service = new AdminService(prisma, { write: jest.fn() } as any, { enqueue: jest.fn() } as any);

    await expect(service.reviewVendorCommercialChange({ ...actor, role: UserRole.SUPER_ADMIN }, 'tenant-1', 'change-1', 'APPROVED')).rejects.toThrow('A different Admin must review');
    await expect(service.reviewVendorCommercialChange({ ...actor, sub: 'admin-2', role: UserRole.ADMIN, staffRole: 'REVENUE' }, 'tenant-1', 'change-1', 'APPROVED')).resolves.toMatchObject({ status: 'APPROVED' });
    expect(tx.vendorProfile.update).toHaveBeenCalledWith({ where: { tenantId: 'tenant-1' }, data: { defaultSupplierModel: 'COMMISSIONABLE', defaultSupplierCommissionPercent: 18 } });
  });

  it('rejects unsupported vendor verification transitions', async () => {
    const tx = { $queryRaw: jest.fn(), vendorProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'profile-1', verificationStatus: VendorVerificationStatus.PENDING }) } };
    const prisma: any = { $transaction: (run: (client: typeof tx) => unknown) => run(tx) };
    const service = new AdminService(prisma, {} as any, {} as any);
    await expect(service.verification(actor, 't1', VendorVerificationStatus.PENDING)).rejects.toMatchObject({ status: 409 });
    await expect(service.verification(actor, 't1', VendorVerificationStatus.VERIFIED, undefined, VendorVerificationStatus.SUSPENDED))
      .rejects.toThrow('Vendor verification changed');
  });

  it('reviews only the latest document version', async () => {
    const latest = { id: 'v2', versionNumber: 2 };
    const tx: any = { vendorDocumentVersion: { findFirst: jest.fn().mockResolvedValue({ id: 'v1', versionNumber: 1, status: DocumentReviewStatus.PENDING, vendorDocumentId: 'd1', vendorDocument: { versions: [latest] } }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) }, vendorDocument: { update: jest.fn() } };
    const prisma: any = {
      $transaction: jest.fn(async (callback: any) => callback(tx)),
      tenant: { findFirst: jest.fn().mockResolvedValue({ products: [] }) },
      booking: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new AdminService(prisma, { write: jest.fn() } as any, { enqueue: jest.fn() } as any);
    await expect(service.document(actor, 't1', 'v1', DocumentReviewStatus.VERIFIED)).rejects.toMatchObject({ status: 409 });
    tx.vendorDocumentVersion.findFirst.mockResolvedValue({ id: 'v2', versionNumber: 2, status: DocumentReviewStatus.PENDING, vendorDocumentId: 'd1', vendorDocument: { versions: [latest] } });
    await expect(service.document(actor, 't1', 'v2', DocumentReviewStatus.VERIFIED)).resolves.toBeDefined();
    expect(tx.vendorDocument.update).toHaveBeenCalledWith({ where: { id: 'd1' }, data: { currentStatus: DocumentReviewStatus.VERIFIED } });
  });

  it('archives only live products and records the lifecycle event', async () => {
    const tx: any = { $queryRaw: jest.fn(), product: { findFirst: jest.fn().mockResolvedValue({ id: 'p1', tenantId: 't1', status: ProductStatus.LIVE, currentRevisionId: 'r1' }), update: jest.fn().mockResolvedValue({ id: 'p1', status: ProductStatus.ARCHIVED }) } };
    const prisma: any = { $transaction: jest.fn((callback: any) => callback(tx)) };
    const audit = { write: jest.fn() };
    const outbox = { enqueue: jest.fn() };
    const service = new AdminService(prisma, audit as any, outbox as any);
    await expect(service.archiveProduct(actor, 'p1')).resolves.toMatchObject({ status: ProductStatus.ARCHIVED });
    expect(tx.product.update).toHaveBeenCalledWith({ where: { id: 'p1' }, data: { status: ProductStatus.ARCHIVED } });
    expect(audit.write).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'PRODUCT_ARCHIVED' }));
    expect(outbox.enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventType: 'PRODUCT_ARCHIVED' }));
  });
});

describe('Admin catalogue usage', () => {
  it('counts live catalogue usage and includes a verified vendor with no listings', async () => {
    const revision = { countryName: 'IN', stateName: ' Kerala ', cityName: 'Cochin', category: 'Adventure',
      subCategory: 'KAYAKING | River Kayaking | CAMPING', guideLanguages: ['English | Kannada', ' ENGLISH '],
      sourcePayload: { prototype: { guideLanguages: ['French'] } } };
    const findMany = jest.fn().mockResolvedValue([
      { tenantId: 'v1', currentRevision: revision },
      { tenantId: 'v1', currentRevision: { ...revision, cityName: 'kochi', guideLanguages: [],
        sourcePayload: { prototype: { subCategories: ['KAYAKING'], guideLanguages: 'Hindi | English | hindi' } } } },
      { tenantId: 'v2', currentRevision: null },
    ]);
    const vendorFindMany = jest.fn().mockResolvedValue([
      { tenantId: 'v1', operatingCity: 'Cochin', operatingRegion: 'Kerala' },
      { tenantId: 'v2', operatingCity: 'Munnar', operatingRegion: 'Kerala' },
      { tenantId: 'v3', operatingCity: 'Springfield', operatingRegion: 'Example Region' },
    ]);
    const tx = {
      product: { findMany }, vendorProfile: { findMany: vendorFindMany },
      activityCategory: { findMany: async () => [{ code: 'ADVENTURE', name: 'Adventure',
        subcategories: [{ code: 'KAYAKING', name: 'River Kayaking', id: 'kayak' }, { code: 'CAMPING', name: 'Camping', id: 'camping' }] }] },
    };
    const destinations = { list: async () => [
      { country: 'India', state: 'Kerala', city: 'Cochin' },
      { country: 'India', state: 'Kerala', city: 'Kochi' },
      { country: 'India', state: 'Kerala', city: 'Munnar' },
      ...['Country 1', 'Country 2'].map(country => ({ country, state: 'Example Region', city: 'Springfield' })),
    ] };
    const service = new AdminService({ $transaction: (run: (db: typeof tx) => unknown) => run(tx) } as never,
      {} as never, {} as never, undefined, undefined, undefined, destinations as never);
    await expect(service.catalogueUsage()).resolves.toEqual({
      categories: { ADVENTURE: 2 },
      subcategories: { kayak: 2, camping: 2 },
      languages: { english: 2, kannada: 1, hindi: 1 },
      destinations: [
        { country: 'India', state: 'Kerala', city: 'Kochi', products: 2, vendors: 1 },
        { country: 'India', state: 'Kerala', city: 'Munnar', products: 0, vendors: 1 },
      ],
    });
    expect(findMany.mock.calls[0][0].where).toEqual({
      status: ProductStatus.LIVE, isTestData: false, deletedAt: null,
      currentRevision: { status: 'PUBLISHED' }, outlet: { status: 'ACTIVE' },
      tenant: { kind: 'VENDOR', vendorProfile: { verificationStatus: 'VERIFIED' } },
    });
    expect(vendorFindMany.mock.calls[0][0].where).toEqual({
      verificationStatus: 'VERIFIED', tenant: { kind: 'VENDOR' },
    });
  });
});
