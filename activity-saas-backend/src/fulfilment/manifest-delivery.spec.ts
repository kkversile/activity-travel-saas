import { FulfilmentService } from './fulfilment.service';
import { demoHost } from '../bookings/payment-flow';

const original = process.env;
const owner: any = { role: 'VENDOR', organizationRole: 'OWNER', tenantId: 'vendor', sub: 'actor' };
const filters = { outletId: 'outlet', sessionId: 'departure' };

function setup() {
  const findMany = jest.fn().mockResolvedValue([{ id: 'staff', fullName: 'Asha' }]);
  const prisma: any = { user: { findMany } };
  const write = jest.fn().mockResolvedValue({ id: 'receipt' });
  const access: any = { resolve: jest.fn().mockResolvedValue({ outletIds: ['outlet'] }) };
  const service = new FulfilmentService(prisma, null!, { write } as any, null!, null!, null!, access);
  const pdf = jest.spyOn(service, 'manifestPdf').mockResolvedValue(Buffer.from('%PDF'));
  const network = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('No network expected'));
  return { service, write, findMany, pdf, network };
}

beforeEach(() => {
  process.env = { ...original, VOYA_NEW_PUBLIC_URL: demoHost, VENDOR_PORTAL_URL: demoHost,
    VENDOR_REPORT_SCHEDULER_ENABLED: 'false', VENDOR_REPORT_WHATSAPP_STAFF: '{}' };
});
afterEach(() => { process.env = original; jest.restoreAllMocks(); });

it('limits demo recipients to authorized staff and creates a simulated receipt without sending the PDF', async () => {
  const { service, write, findMany, pdf, network } = setup();
  await expect(service.shareManifest(owner, '2026-12-15', filters, 'staff', true)).resolves.toEqual(
    { sent: false, simulated: true, receiptId: 'receipt', bytes: 4 });
  expect(findMany.mock.calls[0][0].where).toMatchObject({ tenantId: 'vendor', active: true, role: 'VENDOR',
    OR: [{ organizationRole: 'OWNER' }, { organizationRole: 'OPERATIONS', outletAccess: { some: { active: true, outletId: 'outlet' } } }] });
  expect(pdf).toHaveBeenCalledWith(owner, '2026-12-15', filters);
  expect(write.mock.calls[0][1]).toMatchObject({ action: 'GUEST_LIST_WHATSAPP_SIMULATED', entityId: 'outlet',
    metadata: { sessionId: 'departure', date: '2026-12-15', staffId: 'staff', bytes: 4 } });
  expect(network).not.toHaveBeenCalled();
});

it('rejects an unlisted recipient and mismatched delivery mode before generating a PDF', async () => {
  const { service, pdf, write, network } = setup();
  await expect(service.shareManifest(owner, '2026-12-15', filters, 'other', true)).rejects.toThrow('authorized');
  await expect(service.shareManifest(owner, '2026-12-15', filters, 'staff', false)).rejects.toThrow('mode changed');
  process.env.VOYA_NEW_PUBLIC_URL = 'https://example.org';
  await expect(service.recipients(owner, 'outlet')).resolves.toEqual([]);
  Object.assign(process.env, { VENDOR_REPORT_SCHEDULER_ENABLED: 'true', VENDOR_REPORT_WHATSAPP_TOKEN: 'fixture',
    VENDOR_REPORT_WHATSAPP_MESSAGES_URL: 'https://graph.facebook.com/v23.0/123/messages',
    VENDOR_REPORT_WHATSAPP_TEMPLATE: 'manifest', VENDOR_REPORT_WHATSAPP_STAFF: '{"staff":"+12025550123"}' });
  await expect(service.shareManifest(owner, '2026-12-15', filters, 'staff', true)).rejects.toThrow('mode changed');
  expect(pdf).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});
