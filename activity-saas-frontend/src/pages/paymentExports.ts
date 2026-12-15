import { api } from '../api';
import { batchActivityDates, paymentDetails, statement, type Batch } from './paymentModel';
import { period, reportTitle, type Access, type Export } from './reportModel';

export function savePaymentFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export async function monthlyReport(type: string, signal: AbortSignal) {
  const access = await api.request<Access>('/vendor/report-capabilities');
  if (signal.aborted) return;
  if (!access.allowedTypes.includes(type)) throw new Error('You do not have permission to download this report.');
  const dates = period('THIS_MONTH');
  let job = await api.request<Export>('/vendor/reports',{method:'POST',body:JSON.stringify({type,format:'XLSX',...dates})});
  for (let n=0;n<35 && ['PENDING','PROCESSING'].includes(job.status);n++) {
    await new Promise(resolve=>window.setTimeout(resolve,1300));
    if (signal.aborted) return;
    const jobs = await api.request<Export[]>('/vendor/reports');
    job = jobs.find(item=>item.id===job.id) || job;
  }
  if (signal.aborted) return;
  if (job.status!=='READY') throw new Error(job.error || 'Your file is still being prepared. Check download history in Reports.');
  const blob = await api.blob(job.downloadUrl.replace(/^\/api/,''));
  if (signal.aborted) return;
  savePaymentFile(blob,type.toLowerCase().replaceAll('_','-')+'-'+dates.from.slice(0,7)+'.xlsx');
  return reportTitle(type)+' report downloaded for '+dates.from+' – '+dates.to+(job.rowCount===0?' · No records for this period.':'');
}

export async function bookingWorkbook(batch: Batch) {
  const x = await import('xlsx');
  const book = x.utils.book_new();
  const detail = statement(batch);
  const summary = x.utils.aoa_to_sheet([
    ['Voya • Settlement statement',batch.batchCode],[batchActivityDates(batch),paymentDetails(batch)],
    ['Item',batch.currency,'Details'],...detail.rows.map(r=>[r.label,r.amount,r.note]),
  ]);
  summary['!cols'] = [{wch:32},{wch:36},{wch:64}];
  x.utils.book_append_sheet(book,summary,'Statement');
  const numeric = (n: string|number|null|undefined)=>n==null?null:Number(n);
  const sheet = x.utils.aoa_to_sheet([
    ['Settlement','Booking','Type','Currency','Guest sales','Vendor base','Markup','Commission','GST on commission','TDS 194-O','GST TCS','Adjustments','Net before holds'],
    ...(batch.lines || []).map(l=>[batch.batchCode,l.bookingCode || '—',l.components?.adjustmentKind || l.lineType || 'Booking',batch.currency,
      Number(l.grossBookingValue),Number(l.vendorPayableBase),numeric(l.markup),numeric(l.components?.supplierCommission),
      numeric(l.gstOnCommissionAmount),numeric(l.tds194OAmount),numeric(l.gstTcsAmount),Number(l.adjustmentAmount),Number(l.netVendorPayable)]),
  ]);
  sheet['!cols'] = [32,26,24,12,16,16,14,16,22,16,16,16,20].map(wch=>({wch}));
  sheet['!autofilter'] = {ref:sheet['!ref']!};
  x.utils.book_append_sheet(book,sheet,'Booking lines');
  return new Blob([x.write(book,{type:'array',bookType:'xlsx'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

export async function statementPdf(batch: Batch) {
  const {PDFDocument,StandardFonts,rgb} = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const body = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(.09,.18,.17), teal = rgb(.03,.40,.35), muted = rgb(.31,.40,.39);
  const clean = (s:string)=>s.replaceAll('₹','INR ').replace(/[^\x20-\x7e\xa0-\xff–—•]/g,' ');
  let page = pdf.addPage([595,842]);
  let y = 793;
  function line(text:string,size:number,emphasis=false,color=ink,amount='') {
    const font = emphasis ? bold : body;
    let remaining = clean(text);
    do {
      if (y<50) {page=pdf.addPage([595,842]);y=790;}
      let n = Math.min(remaining.length,115);
      while (n>1 && font.widthOfTextAtSize(remaining.slice(0,n),size)>(amount?320:505)) n--;
      if (n<remaining.length && remaining.lastIndexOf(' ',n)>n/2) n=remaining.lastIndexOf(' ',n);
      page.drawText(remaining.slice(0,n),{x:44,y,font,size,color});
      if (amount) page.drawText(amount,{x:551-bold.widthOfTextAtSize(amount,size),y,font:bold,size,color});
      remaining=remaining.slice(n).trimStart(); amount=''; y-=size+5;
    } while(remaining);
  }
  line('VOYA    /    VENDOR PAYMENTS',11,true,teal); y-=13;
  line('Statement · '+batchActivityDates(batch),19,true);
  line(paymentDetails(batch),10,false,muted); y-=21;
  for (const row of statement(batch).rows) {
    if (y<88) {page=pdf.addPage([595,842]);y=790;}
    page.drawLine({start:{x:44,y:y+17},end:{x:551,y:y+17},color:rgb(.84,.89,.88),thickness:.7});
    line(row.label,12,true,row.label==='You receive'?teal:ink,row.amount==null?'—':batch.currency+' '+row.amount.toFixed(2));
    line(row.note,10,false,muted);y-=15;
  }
  line('A dash means that the amount was not recorded separately.',10,false,muted);
  line('This statement summarises settlement records. It is not a tax invoice or bank confirmation.',10,false,muted);
  return new Blob([new Uint8Array(await pdf.save())],{type:'application/pdf'});
}
