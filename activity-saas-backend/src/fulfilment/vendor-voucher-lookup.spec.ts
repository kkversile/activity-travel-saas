import { FulfilmentService } from './fulfilment.service';

describe('Vendor voucher lookup', () => {
  beforeEach(() => { jest.useFakeTimers().setSystemTime(new Date('2026-11-16T05:00:00Z')); });
  afterEach(() => { jest.useRealTimers(); });
  const vendor: any = { sub: 'vendor-user', tenantId: 'supplier-1', role: 'VENDOR' };
  function setup(status = 'CURRENT', bookingStatus = 'CONFIRMED') {
    const booking = { id: 'booking-1', bookingCode: 'VY-1', status: bookingStatus, customerName: 'Arun Menon', serviceDate: new Date('2026-11-16'), redemption: null, product: { currentRevision: { productName: 'Sunset walk' } } };
    const findFirst = jest.fn().mockResolvedValue({ status, booking });
    const service = new FulfilmentService({ voucherVersion: { findFirst } } as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    return { service, findFirst };
  }
  it('looks up current vouchers within the authenticated supplier only', async () => {
    const { service, findFirst } = setup();
    await expect(service.lookupVendorVoucher(vendor, ' VOY-1 ')).resolves.toMatchObject({ bookingId: 'booking-1', status: 'CONFIRMED', redeemed: false });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { voucherCode: 'VOY-1', booking: { vendorTenantId: 'supplier-1', recordType: 'CANONICAL' } } }));
  });
  it('retains the local check-in timestamp when a redeemed service was completed', async () => {
    const { service, findFirst } = setup();
    const redeemedAt = new Date('2026-11-15T09:20:00Z');
    findFirst.mockResolvedValueOnce({ status: 'CURRENT', booking: {
      id: 'finished', bookingCode: 'VY-2', status: 'COMPLETED', serviceTimezone: 'Asia/Kolkata',
      serviceDate: new Date('2026-11-15'), redemption: { id: 'entry', redeemedAt },
    } });
    await expect(service.lookupVendorVoucher(vendor, 'VOY-2')).resolves.toMatchObject({
      status: 'COMPLETED', redeemed: true, redeemedAt, serviceTimezone: 'Asia/Kolkata',
    });
  });
  it('explains that a cancelled booking cannot be used for entry', async () => {
    const { service } = setup('VOID', 'CANCELLED');
    await expect(service.lookupVendorVoucher(vendor, 'VOY-1')).rejects.toThrow('This booking was cancelled. Its voucher is void and cannot be used for entry.');
  });
  it('requires the latest voucher after replacement', async () => {
    const { service } = setup('SUPERSEDED');
    await expect(service.lookupVendorVoucher(vendor, 'VOY-1')).rejects.toThrow('Ask the guest for their latest voucher.');
  });
  it('blocks void vouchers even when the booking is not cancelled', async () => {
    const { service } = setup('VOID');
    await expect(service.lookupVendorVoucher(vendor, 'VOY-1')).rejects.toThrow('This voucher is void and cannot be used for entry.');
  });
  it('looks up a public reference without widening staff scope or disclosing the admission code', async () => {
    const findFirst = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({
      status: 'CURRENT', voucherCode: 'SECRET', booking: {
        id: 'booking-1', bookingCode: 'VY-1', status: 'CONFIRMED', serviceDate: new Date('2026-11-16'),
        paxBreakdown: { ADULT: 1, CHILD: 2 }, operationalSnapshot: {
          productSnapshot: { productName: 'Booked name' }, sessionSnapshot: { localStartTime: '09:30' },
        },
      },
    });
    const findMany = jest.fn().mockResolvedValue([{ entityId: 'booking-1', publicCode: 'AG-1' }]);
    const service = new FulfilmentService({ voucherVersion: { findFirst }, publicIdentifier: { findMany } } as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    const result = await service.lookupVendorVoucher({ ...vendor, organizationRole: 'CHECK_IN' }, 'ag-1');
    expect(result).toMatchObject({ requiresVoucherCode: true, ticketMix: '1 adult, 2 children', localStartTime: '09:30', productName: 'Booked name' });
    expect(result).not.toHaveProperty('voucherCode');
    expect(findFirst.mock.calls[1][0].where).toMatchObject({ status: 'CURRENT', booking: {
      vendorTenantId: vendor.tenantId, OR: expect.any(Array), outlet: { userAccess: { some: { userId: vendor.sub } } },
      AND: [{ OR: [{ bookingCode: 'AG-1' }, { id: 'booking-1' }] }],
    } });
  });
  it('does not disclose vouchers absent from the supplier-scoped lookup', async () => {
    const { service, findFirst } = setup(); findFirst.mockResolvedValue(null);
    await expect(service.lookupVendorVoucher(vendor, 'OTHER-SUPPLIER')).rejects.toThrow('Voucher not found for this supplier account');
  });
});
