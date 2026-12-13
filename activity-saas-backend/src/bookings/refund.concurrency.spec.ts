import { CancellationFinancialState, FinancialEventStatus, RefundFunder, RefundReviewDecision, RefundStatus, UserRole } from '@prisma/client';
import { CancellationService } from './cancellation.service';

const admin: any = { sub: 'admin-1', email: 'admin@test.local', role: UserRole.SUPER_ADMIN, tenantId: null, organizationRole: 'OWNER' };
const pending = (status: RefundStatus = RefundStatus.PENDING, externalReference: string | null = null): any => ({ id: 'refund-1', bookingId: 'booking-1', cancellationId: 'cancel-1', amount: '100.00', currency: 'INR', status, externalReference, version: 1, cancellation: { id: 'cancel-1', financialState: CancellationFinancialState.REFUND_PENDING }, booking: { id: 'booking-1', vendorTenantId: 'vendor-1' } });

function serviceWith(refund: any) {
  const tx: any = {
    $queryRawUnsafe: jest.fn().mockResolvedValue([{ id: 'refund-1' }]),
    refund: { findUniqueOrThrow: jest.fn().mockResolvedValue(refund), update: jest.fn().mockResolvedValue({ ...refund, status: RefundStatus.CONFIRMED }) },
    bookingCancellation: { update: jest.fn() },
    financialEvent: { upsert: jest.fn() },
    bookingEvent: { create: jest.fn() },
  };
  const prisma: any = { $transaction: jest.fn((callback: any) => callback(tx)) };
  const audit = { write: jest.fn() };
  const outbox = { enqueue: jest.fn() };
  const service = new CancellationService(prisma, audit as any, outbox as any, {} as any);
  return { service, tx, audit, outbox };
}

describe('Refund transition locking and evidence safety', () => {
  it('locks the Refund row before reading its status and writes one terminal event', async () => {
    const { service, tx } = serviceWith({ ...pending(), reviewDecision: RefundReviewDecision.APPROVED });
    await service.confirmRefund(admin, 'refund-1', { externalReference: 'bank-ref-1', funder: RefundFunder.VOYA });
    expect(tx.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('Refund'), 'refund-1');
    expect(tx.refund.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ funder: RefundFunder.VOYA }) }));
    expect(tx.financialEvent.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({
      status: FinancialEventStatus.POSTED, components: expect.objectContaining({ funder: RefundFunder.VOYA }),
    }) }));
  });

  it('blocks manual refund evidence before Finance approves the refund', async () => {
    const { service, tx } = serviceWith(pending());
    await expect(service.confirmRefund(admin, 'refund-1', { externalReference: 'premature-ref' })).rejects.toThrow('Finance must approve');
    await expect(service.failRefund(admin, 'refund-1', { reason: 'processor failure' })).rejects.toThrow('Finance must approve');
    expect(tx.refund.update).not.toHaveBeenCalled();
    expect(tx.financialEvent.upsert).not.toHaveBeenCalled();
  });

  it('accepts the same confirmation reference idempotently', async () => {
    const row = pending(RefundStatus.CONFIRMED, 'bank-ref-1'); const { service, tx } = serviceWith(row);
    await expect(service.confirmRefund(admin, 'refund-1', { externalReference: 'bank-ref-1' })).resolves.toEqual(row);
    expect(tx.refund.update).not.toHaveBeenCalled();
  });

  it('rejects a conflicting confirmation reference', async () => {
    const { service } = serviceWith(pending(RefundStatus.CONFIRMED, 'bank-ref-1'));
    await expect(service.confirmRefund(admin, 'refund-1', { externalReference: 'bank-ref-2' })).rejects.toThrow('REFUND_ALREADY_CONFIRMED_DIFFERENT_REFERENCE');
  });

  it('records missing funder evidence for an already confirmed refund without posting a second refund event', async () => {
    const row = pending(RefundStatus.CONFIRMED, 'saved-reference');
    const { service, tx, audit, outbox } = serviceWith(row);
    await service.confirmRefund(admin, row.id, { externalReference: 'saved-reference', funder: RefundFunder.TRAVEL_AGENT, note: 'Verified agency receipt' });
    expect(tx.refund.update).toHaveBeenCalledWith({ where: { id: row.id }, data: { funder: RefundFunder.TRAVEL_AGENT, version: { increment: 1 } } });
    expect(audit.write).toHaveBeenCalledWith(tx, expect.objectContaining({
      action: 'REFUND_FUNDER_RECORDED', reason: 'Verified agency receipt', afterState: { funder: RefundFunder.TRAVEL_AGENT },
    }));
    expect(tx.financialEvent.upsert).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it('preserves existing funding evidence under confirmation retries', async () => {
    const row = { ...pending(RefundStatus.CONFIRMED, 'saved-ref'), funder: RefundFunder.CHANNEL_PARTNER };
    const { service, tx } = serviceWith(row);
    await expect(service.confirmRefund(admin, row.id, { externalReference: 'saved-ref', funder: RefundFunder.CHANNEL_PARTNER })).resolves.toEqual(row);
    await expect(service.confirmRefund(admin, row.id, { externalReference: 'saved-ref', funder: RefundFunder.VOYA })).rejects.toThrow('already been recorded');
    expect(tx.refund.update).not.toHaveBeenCalled();
  });

  it('attributes an automatically confirmed vendor website refund to the merchant', async () => {
    const row = pending();
    row.booking.channel = 'VENDOR_WEBSITE';
    row.websiteAttemptedAt = new Date();
    const { service, tx } = serviceWith(row);
    await service.resolveWebsiteRefund(row.id, 'processor-refund', false);
    expect(tx.refund.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ funder: RefundFunder.VENDOR }) }));
  });

  it('rejects a loser that observes the terminal state after the lock', async () => {
    const { service } = serviceWith(pending(RefundStatus.CONFIRMED, 'bank-ref-1'));
    await expect(service.failRefund(admin, 'refund-1', { reason: 'processor failure' })).rejects.toThrow('REFUND_CONFIRMED');
  });
});
