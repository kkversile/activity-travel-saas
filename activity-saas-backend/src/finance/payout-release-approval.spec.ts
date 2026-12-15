import { PaymentCollectionMode, PayoutRecordType, PayoutReleaseApprovalStatus, PayoutStatus, UserRole } from '@prisma/client';
import { FinanceService } from './finance.service';

const maker: any = { sub: 'admin-maker', role: UserRole.ADMIN };
const checker: any = { sub: 'admin-checker', role: UserRole.ADMIN };

function service(payoutReleaseApprovalRequest: any, payout: any = {}) {
  const tx: any = {
    $queryRawUnsafe: jest.fn(),
    payout: { findUnique: jest.fn().mockResolvedValue({ id: 'payout-1', tenantId: 'vendor-1', outletId: 'outlet-1', bankAccountId: 'bank-1', beneficiarySnapshot: { bankAccountId: 'bank-1' }, settlementBatchId: 'batch-1', amount: '1250', currency: 'INR', recordType: PayoutRecordType.CANONICAL, status: PayoutStatus.READY_TO_RELEASE, ...payout }), findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({ id: 'payout-1', status: PayoutStatus.RELEASED }) },
    vendorBankAccount: { findFirst: jest.fn().mockResolvedValue({ id: 'bank-1' }) },
    vendorOutlet: { findFirst: jest.fn().mockResolvedValue({ bankAccountId: 'bank-1' }) },
    tenant: { findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Sample vendor' }) },
    payoutAttempt: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'attempt-1' }) },
    settlementBatch: { update: jest.fn(), findUnique: jest.fn().mockResolvedValue({ id: 'batch-1', vendorTenantId: 'vendor-1', netPayable: '1250', lines: [{ id: 'line-1', bookingId: 'booking-1', netVendorPayable: '1250', vendorPayableBase: '1250', adjustmentAmount: '0', allocations: [{ financialEventId: 'event-1', financialEvent: { amount: '1250', vendorAmount: '1250' } }] }] }) },
    settlementEventAllocation: { updateMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    settlementHold: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), update: jest.fn() },
    financialEvent: { create: jest.fn() },
    financeConfiguration: { findUnique: jest.fn().mockResolvedValue({ paymentCollectionMode: PaymentCollectionMode.VOYA_COLLECTS }) },
    payoutReleaseApprovalRequest,
  };
  const prisma: any = { $transaction: jest.fn((work: any) => work(tx)), payoutReleaseApprovalRequest: { findUnique: jest.fn().mockResolvedValue({ payoutId: 'payout-1' }) } };
  const audit: any = { write: jest.fn() };
  const outbox: any = { enqueue: jest.fn() };
  return { service: new FinanceService(prisma, audit, outbox), prisma, tx, audit, outbox };
}

describe('payout release maker-checker', () => {
  it.each([
    { product: { isTestData: true } },
    { operationalSnapshot: { productSnapshot: { qaOnlyTestFixture: true } } },
  ])('blocks new bank release work on a QA booking marked by %j', async booking => {
    const requests = {
      findUnique: jest.fn().mockResolvedValue({ status: 'PENDING', requestedById: maker.sub }),
      findFirst: jest.fn(), create: jest.fn(), update: jest.fn(),
    };
    const s = service(requests);
    s.tx.settlementBatch.findUnique.mockResolvedValueOnce({ lines: [{ booking }] })
      .mockResolvedValueOnce({ lines: [{ booking }] })
      .mockResolvedValueOnce({ lines: [{ booking }] });
    await expect(s.service.requestRelease(maker, 'payout-1', {})).rejects.toThrow('PAYOUT_TEST_BOOKING');
    await expect(s.service.approveRelease(checker, 'request-1')).rejects.toThrow('PAYOUT_TEST_BOOKING');
    await expect(s.service.prepareBankHandoff(maker, 'payout-1')).rejects.toThrow('PAYOUT_TEST_BOOKING');
    expect(requests.create).not.toHaveBeenCalled();
    expect(requests.update).not.toHaveBeenCalled();
  });

  it('rejects a weekly selection containing a test transfer before approving any payout', async () => {
    const requests = { findMany: jest.fn().mockResolvedValue([{ id: 'real-review', payoutId: 'real' }, { id: 'test-review', payoutId: 'test' }]), update: jest.fn() };
    const s = service(requests);
    s.tx.$queryRaw = jest.fn();
    s.tx.payout.findMany.mockResolvedValue([
      { id: 'real', dueDate: new Date('2031-03-11'), mockTransfer: false },
      { id: 'test', dueDate: new Date('2031-03-11'), mockTransfer: true },
    ]);
    const selection = { weekStart: '2031-03-10', approvalIds: ['real-review', 'test-review'] };
    await expect(s.service.approvePayoutWeek(checker, selection)).rejects.toThrow('PAYOUT_WEEK_TEST_TRANSFER');
    await expect(s.service.preparePayoutWeekHandoff(checker, selection)).rejects.toThrow('PAYOUT_WEEK_TEST_TRANSFER');
    expect(requests.update).not.toHaveBeenCalled();
    expect(s.audit.write).not.toHaveBeenCalled();
  });

  it('blocks an unattributed historical canonical payout before creating a release request', async () => {
    const create = jest.fn();
    const s = service({ findFirst: jest.fn().mockResolvedValue(null), create }, { outletId: null });
    await expect(s.service.requestRelease(maker, 'payout-1', { externalReference: 'bank-ref-1' } as any))
      .rejects.toThrow('PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED');
    expect(create).not.toHaveBeenCalled();
    expect(s.tx.payout.update).not.toHaveBeenCalled();
    expect(s.tx.financialEvent.create).not.toHaveBeenCalled();
  });

  it('rechecks unattributed historical payouts at approval without posting finance records', async () => {
    const s = service({ findUnique: jest.fn().mockResolvedValue({ id: 'request-1', payoutId: 'payout-1', requestedById: maker.sub, status: PayoutReleaseApprovalStatus.PENDING, requestedAmount: '1250' }) }, { outletId: null });
    await expect(s.service.approveRelease(checker, 'request-1'))
      .rejects.toThrow('PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED');
    expect(s.tx.payout.update).not.toHaveBeenCalled();
    expect(s.tx.payoutAttempt.create).not.toHaveBeenCalled();
    expect(s.tx.financialEvent.create).not.toHaveBeenCalled();
  });

  it('cannot approve evidence superseded by a failed attempt after retry', async () => {
    const s = service({ findUnique: jest.fn().mockResolvedValue({ id: 'request-1', payoutId: 'payout-1', requestedById: maker.sub, status: PayoutReleaseApprovalStatus.REJECTED }) });
    await expect(s.service.approveRelease(checker, 'request-1')).rejects.toThrow('PAYOUT_RELEASE_REQUEST_NOT_PENDING');
    expect(s.tx.payout.update).not.toHaveBeenCalled();
    expect(s.tx.payoutAttempt.create).not.toHaveBeenCalled();
  });
  it('requests approval before accepting bank evidence or changing payout status', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'request-1', status: PayoutReleaseApprovalStatus.PENDING });
    const s = service({ findFirst: jest.fn().mockResolvedValue(null), create });
    await expect(s.service.requestRelease(maker, 'payout-1', { note: 'Scheduled batch' })).resolves.toMatchObject({ status: PayoutReleaseApprovalStatus.PENDING });
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ payoutId: 'payout-1', requestedById: maker.sub,
      authorization: { fingerprint: expect.any(String), heldAmount: '0', holdIds: [] } }) });
    expect(create.mock.calls[0][0].data.externalReference).toBeUndefined();
    expect(s.tx.payout.update).not.toHaveBeenCalled();
    expect(s.audit.write).toHaveBeenCalledWith(s.tx, expect.objectContaining({ action: 'PAYOUT_HANDOFF_REQUESTED' }));
  });

  it('requires independent approval before issuing a handoff and records the release only after a bank reference', async () => {
    const requests = { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() };
    const s = service(requests, { beneficiarySnapshot: { bankAccountId: 'bank-1', bankName: 'Sample bank', accountNumberMasked: '••••4321' } });
    requests.create.mockImplementation(async ({ data }) => ({ id: 'request-1', status: 'PENDING', ...data }));
    await expect(s.service.prepareBankHandoff(maker, 'payout-1')).rejects.toThrow('PAYOUT_HANDOFF_APPROVAL_REQUIRED');
    await expect(s.service.recordRelease(maker, 'payout-1', { externalReference: 'UTR-1' })).rejects.toThrow('PAYOUT_HANDOFF_APPROVAL_REQUIRED');
    let current = await s.service.requestRelease(maker, 'payout-1', {});
    requests.findUnique.mockImplementation(async () => current);
    requests.findFirst.mockImplementation(async () => current.status === 'APPROVED' ? current : null);
    requests.update.mockImplementation(async ({ data }) => (current = { ...current, ...data }));
    await expect(s.service.approveRelease(maker, 'request-1')).rejects.toThrow('PAYOUT_RELEASE_MAKER_CANNOT_APPROVE');
    await expect(s.service.approveRelease(checker, 'request-1')).resolves.toMatchObject({ status: 'APPROVED' });
    expect(s.tx.financialEvent.create).not.toHaveBeenCalled();
    await expect(s.service.recordRelease(maker, 'payout-1', { externalReference: 'UTR-1' })).rejects.toThrow('PAYOUT_HANDOFF_REQUIRED');
    s.tx.vendorBankAccount.findFirst.mockResolvedValueOnce({ id: 'bank-1', updatedAt: new Date('2026-12-13') });
    await expect(s.service.prepareBankHandoff(maker, 'payout-1')).rejects.toThrow('PAYOUT_AUTHORIZATION_CHANGED');
    s.tx.vendorOutlet.findFirst.mockResolvedValueOnce({ bankAccountId: 'bank-2' });
    await expect(s.service.prepareBankHandoff(maker, 'payout-1')).rejects.toThrow('PAYOUT_BLOCKED_BANK_ACCOUNT_NOT_VERIFIED');
    await expect(s.service.prepareBankHandoff(maker, 'payout-1')).resolves.toMatchObject({ amount: '1250', maskedAccount: '••••4321', authorization: 'request-1' });
    await s.service.prepareBankHandoff(maker, 'payout-1');
    expect(s.audit.write.mock.calls.filter(([, event]: any) => event.action === 'PAYOUT_BANK_HANDOFF_PREPARED')).toHaveLength(1);
    expect(s.tx.financialEvent.create).not.toHaveBeenCalled();
    await expect(s.service.rejectRelease(checker, 'request-1', 'Outdated authorization')).rejects.toThrow('PAYOUT_RELEASE_REQUEST_NOT_PENDING');
    s.tx.settlementHold.findMany.mockResolvedValue([
      { id: 'new-hold', scope: 'FINANCIAL_EVENT', vendorTenantId: 'vendor-1', financialEventId: 'event-1' },
    ]);
    await expect(s.service.prepareBankHandoff(maker, 'payout-1')).rejects.toThrow('PAYOUT_AMOUNT_FULLY_HELD');
    await expect(s.service.recordRelease(maker, 'payout-1', { externalReference: 'UTR-1' })).resolves.toMatchObject({ status: 'RELEASED' });
    expect(s.tx.financialEvent.create).toHaveBeenCalledTimes(1);
    const recorded = s.tx.financialEvent.create.mock.calls[0][0].data;
    expect(recorded.amount.toString()).toBe('1250');
    expect(requests.update).toHaveBeenLastCalledWith({ where: { id: 'request-1' }, data: { externalReference: 'UTR-1' } });
  });

  it('prevents the maker from approving their own payout release request', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'request-1', payoutId: 'payout-1', requestedById: maker.sub, status: PayoutReleaseApprovalStatus.PENDING });
    const s = service({ findUnique });
    await expect(s.service.approveRelease(maker, 'request-1')).rejects.toThrow('PAYOUT_RELEASE_MAKER_CANNOT_APPROVE');
    expect(s.tx.payout.update).not.toHaveBeenCalled();
  });

  it('allows a different Admin to pass the maker-checker boundary', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'request-1', payoutId: 'payout-1', requestedById: maker.sub, status: PayoutReleaseApprovalStatus.PENDING, externalReference: 'bank-ref-1', requestedAmount: '1250', note: null });
    const update = jest.fn().mockResolvedValue({ status: PayoutReleaseApprovalStatus.APPROVED });
    const s = service({ findUnique, update });
    await expect(s.service.approveRelease(checker, 'request-1')).resolves.toMatchObject({ status: PayoutStatus.RELEASED });
    expect(update).toHaveBeenCalledWith({ where: { id: 'request-1' }, data: expect.objectContaining({ status: PayoutReleaseApprovalStatus.APPROVED, reviewedById: checker.sub }) });
    expect(s.tx.payout.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: PayoutStatus.RELEASED, releasedById: checker.sub }) }));
  });

  it('deducts active event holds from the maker-checker requested payout amount', async () => {
    const createRequest = jest.fn();
    const s = service({ findFirst: jest.fn().mockResolvedValue(null), create: createRequest });
    s.tx.settlementBatch.findUnique.mockResolvedValue({ id: 'batch-1', vendorTenantId: 'vendor-1', netPayable: '1250', lines: [{ id: 'line-1', bookingId: 'booking-1', netVendorPayable: '1250', vendorPayableBase: '1250', adjustmentAmount: '0', allocations: [{ financialEventId: 'event-1', financialEvent: { amount: '1000', vendorAmount: '1000' } }] }] });
    s.tx.settlementHold.findMany.mockResolvedValue([
      { id: 'hold-1', scope: 'FINANCIAL_EVENT', vendorTenantId: 'vendor-1', bookingId: null, financialEventId: 'event-1' },
    ]);

    createRequest.mockResolvedValue({ id: 'request-1', status: PayoutReleaseApprovalStatus.PENDING });
    await expect(s.service.requestRelease(maker, 'payout-1', { externalReference: 'bank-ref-1' } as any))
      .resolves.toMatchObject({ status: PayoutReleaseApprovalStatus.PENDING });
    expect(createRequest.mock.calls[0][0].data.requestedAmount.toString()).toBe('250');
    expect(s.tx.payout.update).not.toHaveBeenCalled();
  });

  it('records only the unheld balance on payout release and carries the hold forward', async () => {
    const s = service({
      findUnique: jest.fn().mockResolvedValue({ id: 'request-1', payoutId: 'payout-1', requestedById: maker.sub, status: PayoutReleaseApprovalStatus.PENDING, externalReference: 'bank-ref-1', requestedAmount: '250', note: null }),
      update: jest.fn().mockResolvedValue({ status: PayoutReleaseApprovalStatus.APPROVED }),
    });
    s.tx.settlementBatch.findUnique.mockResolvedValue({ id: 'batch-1', vendorTenantId: 'vendor-1', netPayable: '1250', lines: [{ id: 'line-1', bookingId: 'booking-1', netVendorPayable: '1250', vendorPayableBase: '1250', adjustmentAmount: '0', allocations: [{ financialEventId: 'event-1', financialEvent: { amount: '1000', vendorAmount: '1000' } }] }] });
    s.tx.settlementHold.findMany.mockResolvedValue([
      { id: 'hold-1', scope: 'FINANCIAL_EVENT', vendorTenantId: 'vendor-1', bookingId: null, financialEventId: 'event-1' },
    ]);

    await expect(s.service.approveRelease(checker, 'request-1')).resolves.toMatchObject({ status: PayoutStatus.RELEASED });

    const payoutUpdate = s.tx.payout.update.mock.calls[0][0].data;
    expect(payoutUpdate.amount.toString()).toBe('250');
    expect(payoutUpdate.heldAmount.toString()).toBe('1000');
    expect(payoutUpdate.heldHoldIds).toEqual(['hold-1']);
    const releaseEvent = s.tx.financialEvent.create.mock.calls[0][0].data;
    expect(releaseEvent.type).toBe('PAYOUT_RELEASED');
    expect(releaseEvent.amount.toString()).toBe('250');
  });

  it('rechecks active holds when a checker approves a previously requested payout', async () => {
    const s = service({
      findUnique: jest.fn().mockResolvedValue({ id: 'request-1', payoutId: 'payout-1', requestedById: maker.sub, status: PayoutReleaseApprovalStatus.PENDING, requestedAmount: '1250' }),
    });
    s.tx.settlementBatch.findUnique.mockResolvedValue({ id: 'batch-1', vendorTenantId: 'vendor-1', netPayable: '1250', lines: [{ id: 'line-1', bookingId: 'booking-1', netVendorPayable: '1250', vendorPayableBase: '1250', adjustmentAmount: '0', allocations: [{ financialEventId: 'event-1', financialEvent: { amount: '1000', vendorAmount: '1000' } }] }] });
    s.tx.settlementHold.findMany.mockResolvedValue([
      { scope: 'FINANCIAL_EVENT', vendorTenantId: 'vendor-1', bookingId: null, financialEventId: 'event-1' },
    ]);

    await expect(s.service.approveRelease(checker, 'request-1'))
      .rejects.toThrow('PAYOUT_RELEASE_AMOUNT_CHANGED');
    expect(s.tx.payout.update).not.toHaveBeenCalled();
    expect(s.tx.financialEvent.create).not.toHaveBeenCalled();
  });

  it('returns the withheld amount to settlement once the hold is released after a partial payout', async () => {
    const releasedHold = { id: 'hold-1', scope: 'FINANCIAL_EVENT', vendorTenantId: 'vendor-1', bookingId: 'booking-1', financialEventId: 'event-1', status: 'RELEASED', releasedById: checker.sub, releaseReason: 'Dispute resolved', reference: 'case-22' };
    const batch = { id: 'batch-1', vendorTenantId: 'vendor-1', netPayable: '1000', lines: [{ id: 'line-1', bookingId: 'booking-1', netVendorPayable: '100', vendorPayableBase: '100', adjustmentAmount: '0', allocations: [{ financialEventId: 'event-1', financialEvent: { amount: '100', vendorAmount: '100' } }] }] };
    const payoutRow = { id: 'payout-1', tenantId: 'vendor-1', settlementBatchId: 'batch-1', amount: '900', heldAmount: '100', heldHoldIds: ['hold-1'], currency: 'INR', status: PayoutStatus.RELEASED, settlementBatch: batch };
    const s = service({ findUnique: jest.fn().mockResolvedValue({ id: 'request-1' }) });
    s.tx.settlementHold.findUnique.mockResolvedValue({ id: 'hold-1', status: 'ACTIVE' });
    s.tx.settlementHold.update.mockResolvedValue(releasedHold);
    s.tx.payout.findMany.mockResolvedValue([payoutRow]);
    s.tx.payout.findUnique.mockResolvedValue(payoutRow);
    s.tx.settlementHold.findMany.mockResolvedValue([releasedHold]);

    await s.service.releaseHold(checker, 'hold-1', 'Dispute resolved');

    const adjustment = s.tx.financialEvent.create.mock.calls[0][0].data;
    expect(adjustment).toEqual(expect.objectContaining({
      eventKey: 'payout-hold-release:payout-1:hold-1:line-1',
      type: 'VENDOR_ADJUSTMENT',
      components: expect.objectContaining({ kind: 'PAYOUT_HOLD_RELEASE', holdId: 'hold-1' }),
    }));
    expect(adjustment.amount.toString()).toBe('100');
    expect(adjustment.vendorAmount.toString()).toBe('100');
    const payoutUpdate = s.tx.payout.update.mock.calls[0][0];
    expect(payoutUpdate.data.heldAmount.toString()).toBe('0');
    expect(payoutUpdate.data.heldHoldIds).toEqual([]);
  });
});
