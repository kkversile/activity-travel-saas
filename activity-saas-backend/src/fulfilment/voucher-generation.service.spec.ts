import { VoucherGenerationService } from './voucher-generation.service';
import { PDFDocument, PDFPage } from 'pdf-lib';
import { toBuffer } from 'qrcode';

describe('VoucherGenerationService', () => {
  afterEach(() => jest.restoreAllMocks());
  const voucher = () => ({ voucherCode: 'VOY-ABCD-EFGH', bookingCode: 'BOOKING-1', productName: 'Munnar sunset walk', variantName: 'Shared walk', serviceDate: new Date('2026-11-16T00:00:00Z'), localStartTime: '16:00', timezone: 'Asia/Kolkata', pax: 2, travellerSummary: { ADULT: 2 }, evidence: [], howToRedeem: [], voucherVersion: 1, generatedAt: '2026-11-15T00:00:00Z' });
  it.each([
    [{ publicCode: 'AG-26010042' }, 'AG-26010042'],
    [null, 'BOOKING-1'],
  ])('prints the booking reference for public identifier %j', async (identifier, expected) => {
    const draw = jest.spyOn(PDFPage.prototype, 'drawText');
    const embed = jest.spyOn(PDFDocument.prototype, 'embedPng');
    const drawImage = jest.spyOn(PDFPage.prototype, 'drawImage');
    const findUnique = jest.fn().mockResolvedValue(identifier);
    const storage = { save: jest.fn().mockResolvedValue({ storageKey: 'voucher.pdf', sizeBytes: 512 }) };
    const service = new VoucherGenerationService({ publicIdentifier: { findUnique } } as any, storage as any, {} as any, {} as any, {} as any);
    jest.spyOn(service as any, 'claim').mockResolvedValue({
      id: 'fulfilment-1', bookingId: 'booking-1', booking: voucher(),
      targetVoucherCode: 'VOY-ABCD-EFGH', targetVersionNumber: 1, evidence: [],
    });
    jest.spyOn(service as any, 'finalize').mockResolvedValue({ stale: false, status: 'VOUCHER_READY' });

    await expect(service.processNext()).resolves.toMatchObject({ status: 'VOUCHER_READY' });
    expect(findUnique).toHaveBeenCalledWith({ where: { entityType_entityId: { entityType: 'BOOKING', entityId: 'booking-1' } } });
    expect(draw).toHaveBeenCalledWith(`Booking ${expected}`, expect.anything());
    // Both legacy and public booking references must encode the printed admission code.
    const code = voucher().voucherCode;
    expect(draw).toHaveBeenCalledWith('Voucher ' + code, expect.anything());
    expect(embed).toHaveBeenCalledWith(await toBuffer(code, { margin: 2, width: 256 }));
    expect(drawImage).toHaveBeenCalledWith(await embed.mock.results[0].value, expect.anything());
    if (identifier) expect(draw).not.toHaveBeenCalledWith('Booking BOOKING-1', expect.anything());
  });
  it('prints complete redemption instructions within the page and keeps an unambiguous service date', async () => {
    const draw = jest.spyOn(PDFPage.prototype, 'drawText');
    const service = new VoucherGenerationService({} as any, {} as any, {} as any, {} as any, {} as any);
    const instructions = 'Meet at the tea estate entrance by 15:45. ' + 'Follow the guide on the maintained paths and bring drinking water. '.repeat(8) + 'Return to the original meeting point at 18:00.';
    const bytes = await (service as any).pdf({ ...voucher(), howToRedeem: [instructions] });
    const text = draw.mock.calls.map(([value]) => value).join(' ');
    expect(text).toContain('Return to the original meeting point at 18:00.');
    expect(text).toContain(instructions.replace(/\s+/g, ' ').trim());
    expect(text).toContain('Service date: 2026-11-16 16:00 Asia/Kolkata');
    expect(text).toContain('Travellers: 2 (2 adult)');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
    for (const [value, options] of draw.mock.calls) {
      expect(options!.font!.widthOfTextAtSize(value, options!.size!)).toBeLessThanOrEqual(499);
      expect(options!.y).toBeGreaterThanOrEqual(48);
    }
  });
  it.each(['10:00', '15:00'])('prints %s as the departure in place of the legacy pickup default', async (time) => {
    const draw = jest.spyOn(PDFPage.prototype, 'drawText');
    const service = new VoucherGenerationService({} as any, {} as any, {} as any, {} as any, {} as any);
    const payload = service.buildPayload({
      ...voucher(),
      operationalSnapshot: {
        sessionSnapshot: { localStartTime: time, timezone: 'Asia/Kolkata' },
        pickupSnapshot: { configured: { pickupIncluded: false } },
        fulfilmentPolicySnapshot: {
          voucherInstructions: 'Show this voucher to the guide at pickup. Keep your phone reachable from 08:00; the driver will call 15 minutes before arrival.',
        },
      },
    }, {});
    await (service as any).pdf(payload);
    const printed = draw.mock.calls.map(([value]) => value).join(' ');
    expect(printed).toContain('Show this voucher at your meeting point.');
    expect(printed).toContain(`Your scheduled departure is at ${time} (Asia/Kolkata).`);
    expect(printed).not.toContain('08:00');
    expect(printed).not.toContain('driver will call');
  });

  it('preserves explicit pickup times and leaves date-only defaults free of invented times', () => {
    const service = new VoucherGenerationService({} as any, {} as any, {} as any, {} as any, {} as any);
    const pickup = { configured: { pickupIncluded: true } };
    const explicit = 'Meet the driver at 08:00 in the hotel lobby.';
    const custom = service.buildPayload({
      ...voucher(),
      operationalSnapshot: {
        sessionSnapshot: { localStartTime: '15:00', timezone: 'Asia/Kolkata' },
        pickupSnapshot: pickup,
        fulfilmentPolicySnapshot: { voucherInstructions: explicit },
      },
    }, {});
    const dateOnly = service.buildPayload({
      ...voucher(),
      operationalSnapshot: { pickupSnapshot: pickup, fulfilmentPolicySnapshot: { howToRedeem: ['Show this voucher at your meeting point.', 'Bring photo ID.'] } },
    }, {});
    expect(custom.howToRedeem).toEqual([explicit]);
    expect(dateOnly.howToRedeem).toEqual(['Show this voucher at your agreed pickup point.', 'Bring photo ID.']);
  });

  it('paginates long instructions and wraps unbroken references without truncation', async () => {
    const draw = jest.spyOn(PDFPage.prototype, 'drawText');
    const service = new VoucherGenerationService({} as any, {} as any, {} as any, {} as any, {} as any);
    const bytes = await (service as any).pdf({ ...voucher(), howToRedeem: ['Traveller instruction sentence. '.repeat(800), 'X'.repeat(350) + ' LAST-INSTRUCTION'] });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
    expect(draw.mock.calls.map(([value]) => value).join(' ')).toContain('LAST-INSTRUCTION');
    for (const [value, options] of draw.mock.calls) expect(options!.font!.widthOfTextAtSize(value, options!.size!)).toBeLessThanOrEqual(499);
  });
  it('builds a traveller-safe preview payload with the vendor-prefixed voucher format', () => { const service = new VoucherGenerationService({} as any, {} as any, {} as any, {} as any, {} as any); const payload: any = service.buildPayload({ bookingCode: 'BK-1', vendorTenant: { vendorProfile: { voucherShortCode: 'BMA' } }, serviceDate: new Date(), pax: 1, serviceTimezone: 'UTC', operationalSnapshot: { productSnapshot: { productName: 'Demo' }, variantSnapshot: { name: 'Standard' }, fulfilmentPolicySnapshot: {} }, travellers: [] }, { evidence: [{ kind: 'PNR_REFERENCE', status: 'CURRENT', referenceValue: 'PRIVATE', travellerVisible: false, versionNumber: 1 }, { kind: 'TICKET_FILE', status: 'CURRENT', referenceValue: null, fileAssetId: 'file-1', travellerVisible: true, versionNumber: 1 }] }); expect(payload.voucherVersion).toBe(1); expect(payload.voucherCode).toMatch(/^BMA-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/); expect(payload.evidence).toEqual([{ kind: 'TICKET_FILE', referenceValue: null, fileAssetId: 'file-1', versionNumber: 1 }]); expect(JSON.stringify(payload)).not.toContain('PRIVATE'); });
});
