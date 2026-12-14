import { PDFDocument } from 'pdf-lib';
import nodemailer from 'nodemailer';
import { coverageDates, nextRun, sendManifest, manifestOptions } from './report-delivery';
import { reportPdf, reportPages } from './report-output';
import { VendorToolsService } from './vendor-tools.service';

describe('Vendor Reports', () => {
  const owner = { role:'VENDOR', organizationRole:'OWNER', tenantId:'t' } as any;
  const now = new Date('2026-12-15T14:30:00Z');
  const env = { ...process.env };
  const fetch = global.fetch;
  afterEach(() => { process.env = { ...env }; global.fetch = fetch; jest.restoreAllMocks(); jest.useRealTimers(); });

  it('uses complete service days, selected weekdays and calendar months in India', () => {
    expect(coverageDates({ coverage:'NEXT_DAY', frequency:'DAILY' }, new Date('2026-12-31T19:00Z'))).toEqual({ from:'2027-01-02', to:'2027-01-02' });
    expect(coverageDates({ coverage:'PREVIOUS', frequency:'MONTHLY' }, new Date('2028-03-01T02:30Z'))).toEqual({ from:'2028-02-01', to:'2028-02-29' });
    expect(nextRun({ frequency:'WEEKLY', weekday:'Tue', runTime:'20:00', lastRunAt:now }, now).toISOString()).toBe('2026-12-22T14:30:00.000Z');
    expect(() => manifestOptions({ slot:'25:00' }, 'GUEST_MANIFEST')).toThrow();
  });

  it('excludes cancelled guests by default and filters by selected local slot', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const svc = new VendorToolsService({ booking:{ findMany } } as any);
    await svc.createReport({ ...owner, sub:'report-export-worker' }, { type:'GUEST_MANIFEST', slot:'21:30', outletId:'out' }, false);
    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ vendorTenantId:'t', outletId:{ in:['out'] }, session:{ localStartTime:'21:30' } });
    expect(where.status.in).not.toContain('CANCELLED');
  });

  it('includes promotion funding by currency and limits results to the selected vendor and outlet', async () => {
    const query = jest.fn().mockResolvedValue([{ name:'Walk', product:'P', currency:'INR', bookings:3n, funded:'450', id:'p' }]);
    const svc = new VendorToolsService({ $queryRaw:query } as any);
    const r = await svc.createReport({ ...owner, sub:'report-export-worker' }, { type:'PROMOTIONS', from:'2026-12-01', to:'2026-12-15', outletId:'out' }, false);
    expect(r.rows[1]).toEqual(['Walk','P','INR','3','450','p']);
    expect(query.mock.calls[0]).toContain('t');
    expect(query.mock.calls[0].some((part:any) => Array.isArray(part?.values) && part.values.includes('out'))).toBe(true);
  });

  it('paginates beyond the old cap and wraps long PDF rows across pages', async () => {
    const data = Array.from({ length:1005 }, (_, i) => ({ id:String(i) }));
    const result: string[] = [];
    for await (const row of reportPages(async ({ take, cursor }) => {
      const index = cursor ? Number(cursor.id) + 1 : 0;
      return data.slice(index, index + take);
    })) result.push(row.id);
    expect(result).toEqual(data.map(r => r.id));
    const bytes = await reportPdf({ name:'Test', createdAt:now.toISOString(), rows:[['Guest','Pickup'], ['Example', 'A long pickup description ₹ '.repeat(800)]] });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });

  it('allows only eligible outlet staff for WhatsApp and saves disconnected recipients paused', async () => {
    process.env.VENDOR_REPORT_SCHEDULER_ENABLED = 'false';
    const create = jest.fn().mockImplementation(({data}) => data);
    const findMany = jest.fn().mockResolvedValue([{ id:'a', fullName:'Check-in' }]);
    const svc = new VendorToolsService({ reportSchedule:{ create }, user:{ findMany } } as any);
    const data = { outletId:'outlet', reportName:'Guest list', reportType:'GUEST_MANIFEST', channel:'WHATSAPP', frequency:'DAILY',
      format:'PDF', runTime:'20:00', coverage:'NEXT_DAY' };
    await expect(svc.createReportSchedule(owner,{ ...data, staffId:'foreign' })).rejects.toThrow();
    await expect(svc.createReportSchedule(owner,{ ...data, staffId:'a' })).resolves.toMatchObject({ recipient:'Check-in', status:'PAUSED' });
    expect(findMany.mock.calls[0][0].where).toMatchObject({ tenantId:'t', active:true });
    expect(create).toHaveBeenCalledTimes(1);
    await expect(svc.removeSchedule({ ...owner, organizationRole:'OPERATIONS' },'id')).rejects.toThrow();
  });

  it('dispatches a weekly Excel attachment once to a test mail transport', async () => {
    Object.assign(process.env, { VENDOR_REPORT_SCHEDULER_ENABLED:'true', SMTP_HOST:'smtp.invalid', SMTP_USER:'reports@example.invalid', SMTP_PASSWORD:'fixture' });
    jest.useFakeTimers({ now, doNotFake:['nextTick','setImmediate'] });
    const mail = jest.fn().mockResolvedValue({});
    jest.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail:mail } as any);
    const schedule = { id:'a', tenantId:'t', runTime:'20:00', status:'ACTIVE', frequency:'WEEKLY', weekday:'Tue', format:'XLSX', channel:'EMAIL',
      reportType:'BOOKINGS', reportName:'Weekly', recipient:'qa@example.invalid', coverage:'PREVIOUS', lastRunAt:null };
    let saved: any;
    const db:any = { $transaction:(fn:any) => fn(db), $queryRaw:jest.fn().mockResolvedValue([{ claimed:true }]),
      reportSchedule:{ findMany:async () => [schedule], findUnique:async () => schedule, update:({data}:any) => Object.assign(schedule,data) },
      booking:{ findMany:jest.fn().mockResolvedValue([]) },
      vendorReportExport:{ upsert:({ create }:any) => { saved={ ...create,createdAt:now }; }, findFirst:() => saved } };
    const service = new VendorToolsService(db);
    await service.dispatchScheduledReports();
    await service.dispatchScheduledReports();
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail.mock.calls[0][0].attachments[0].content.subarray(0,2).toString()).toBe('PK');
    expect(saved.fromDate.toISOString().slice(0,10)).toBe('2026-12-08');
  });

  it('sends a template with the uploaded PDF only for an approved WhatsApp mapping', async () => {
    Object.assign(process.env, { VENDOR_REPORT_SCHEDULER_ENABLED:'true', VENDOR_REPORT_WHATSAPP_MESSAGES_URL:'https://graph.facebook.com/v23.0/123/messages',
      VENDOR_REPORT_WHATSAPP_STAFF:'{"staff":"+12025550123"}', VENDOR_REPORT_WHATSAPP_TEMPLATE:'manifest', VENDOR_REPORT_WHATSAPP_TOKEN:'test' });
    const mock = jest.fn().mockResolvedValue({ ok:true, json:async () => ({ id:'media' }) });
    global.fetch = mock;
    await expect(sendManifest('other',Buffer.from('pdf'),'2026-12-16')).rejects.toThrow();
    expect(mock).not.toHaveBeenCalled();
    await sendManifest('staff',Buffer.from('pdf'),'2026-12-16');
    expect(mock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(mock.mock.calls[1][1].body).template.components[0].parameters[0].document.id).toBe('media');
  });
});
