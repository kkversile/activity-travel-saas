import { describe, expect, it } from 'vitest';
import { statement, statusText, type Batch } from './paymentModel';
import { bookingWorkbook, statementPdf } from './paymentExports';
import { PDFDocument } from 'pdf-lib';
import { read, utils } from 'xlsx';

const batch: Batch = {
  id:'1',batchCode:'SET-1',status:'RECONCILED',currency:'INR',netPayable:'175',createdAt:'2026-12-15',
  payout:{id:'p',amount:'175',status:'RECONCILED',dueDate:'2026-12-16',reference:'REF-123',releasedAt:'2026-12-15'},
  lines:[
    {bookingId:'1',bookingCode:'BK-1',grossBookingValue:'935',markup:'85',vendorPayableBase:'850',netVendorPayable:'850',
      adjustmentAmount:'0',components:{supplierCommission:0},taxInformational:'0'},
    {grossBookingValue:'0',vendorPayableBase:'0',adjustmentAmount:'-675',components:{adjustmentKind:'VENDOR_RECOVERY'},
      netVendorPayable:'-675',taxInformational:'0'},
  ],
};

describe('payment statements',()=>{
  it('separates markup and recoveries from commission and never invents tax',()=>{
    const detail=statement(batch);
    expect(detail).toMatchObject({gross:935,deductions:760,payable:175});
    expect(detail.rows.map(r=>r.amount)).toEqual([935,-85,0,null,null,null,-675,175]);
    expect(statusText(batch)).toMatch(/Reconciled · 15 Dec/);
    expect(batch.netPayable).toBe('175');
  });
  it('keeps an earlier partial payout separate from funds later carried forward',()=>{
    const detail=statement({...batch,netPayable:'850',lines:batch.lines!.slice(0,1),releasedHolds:[{amount:'675',note:'BK-1'}]});
    expect(detail.payable).toBe(175);
    expect(detail.rows.at(-2)).toMatchObject({label:'Held then released',amount:-675});
  });
  it('creates a readable PDF and a workbook with numeric amounts and public booking codes',async()=>{
    const pdf=await PDFDocument.load(new Uint8Array(await (await statementPdf(batch)).arrayBuffer()));
    expect(pdf.getPageCount()).toBe(1);
    const book=read(await (await bookingWorkbook(batch)).arrayBuffer(),{type:'array'});
    expect(book.SheetNames).toEqual(['Statement','Booking lines']);
    expect(utils.sheet_to_json(book.Sheets['Booking lines'])[0]).toMatchObject({Booking:'BK-1',Markup:85,Commission:0,'Guest sales':935});
  });
});
