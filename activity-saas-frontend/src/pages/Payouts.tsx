import { CollectionBanner } from './Collections';
import Recoveries, { demoGateway } from './Recoveries';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import './booking-payment.css';
import PayoutAttemptHistory from '../components/PayoutAttemptHistory';
import { Badge, ErrorBox, Loading, Panel, money, shortDate } from '../components/Ui';

import { batchActivityDates, cycleText, paymentDetails, statement, statusText, uniqueBookingCount, type Batch, type Payout, type SettlementSummary } from './paymentModel';
import { bookingWorkbook, monthlyReport, savePaymentFile, statementPdf } from './paymentExports';
import './payments.css';

type Tab = 'recoveries' | 'settlements' | 'releases' | 'legacy';
const VENDOR_BASE = import.meta.env.BASE_URL === '/' ? '' : import.meta.env.BASE_URL.replace(/\/$/, '');

function StatementDrawer({batch,close}:{batch:Batch; close:()=>void}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy,setBusy] = useState('');
  const [message,setMessage] = useState('');
  useEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  async function download(format:'pdf'|'xlsx'|'csv') {
    setBusy(format);
    setMessage('');
    try {
      const blob = format==='csv' ? await api.blob('/settlements/'+batch.id+'/statement.csv')
        : format==='xlsx' ? await bookingWorkbook(batch) : await statementPdf(batch);
      if (!ref.current) return;
      savePaymentFile(blob,batch.batchCode+'-statement.'+format);
      setMessage(format.toUpperCase()+' download started.');
    } catch (e) {setMessage((e as Error).message);}
    finally {setBusy('');}
  }
  return <dialog className="pay-drawer" ref={ref} aria-labelledby="pay-title" onCancel={close}
    onClick={e=>{if(e.target===ref.current)close();}}>
    <div className="pay-inside">
      <button type="button" className="pay-close" aria-label="Close statement" onClick={close}>×</button>
      <h3 id="pay-title">Statement · {batchActivityDates(batch)}</h3>
      <p>{paymentDetails(batch)}</p>
      <div className="pay-sums">
        {statement(batch).rows.map((r,index)=><div key={index}>
          <span>{r.label}<small>{r.note}</small></span>
          <span>{r.amount===null?'—':money(r.amount,batch.currency)}</span>
        </div>)}
      </div>
      <p>A dash means the amount was not recorded separately.</p>
      <div className="pay-actions">
        <button className="btn" disabled={!!busy} onClick={()=>download('pdf')}>Download PDF</button>
        <button className="btn" disabled={!!busy} onClick={()=>download('xlsx')}>Booking-wise lines (.xlsx)</button>
        <button className="btn" disabled={!!busy} onClick={()=>download('csv')}>CSV</button>
      </div>
      <p role="status">{busy?'Preparing '+busy.toUpperCase()+'…':message}</p>
    </div>
  </dialog>;
}

function SettlementTable({batches}:{batches:Batch[]}) {
  const [current,setCurrent] = useState<Batch>();
  if (!batches.length) return <div className="empty">No settlements yet. Your statements will appear here.</div>;
  return <>
    <div className="pay-table"><table aria-label="Settlement history">
      <thead><tr>{['Activity week','Bookings','Guest sales','Deductions','You receive','Status'].map(title=><th key={title}>{title}</th>)}<th aria-label="Statement"/></tr></thead>
      <tbody>{batches.map(batch=>{
        const totals = statement(batch);
        const tone = batch.held || /BLOCKED|FAILED|REQUIRED/.test(batch.status) ? 'hold' :
          /RECONCILED|PAID|RELEASED/.test(batch.status) ? 'paid' : '';
        return <tr key={batch.id}>
          <td><b>{batchActivityDates(batch)}</b><small>{batch.batchCode}</small></td>
          <td data-label="Bookings">{uniqueBookingCount(batch)}</td>
          <td data-label="Guest sales">{money(totals.gross,batch.currency)}</td>
          <td data-label="Deductions">{totals.deductions<0?'+':''}{money(-totals.deductions || 0,batch.currency)}</td>
          <td data-label="You receive"><b>{money(totals.payable,batch.currency)}</b></td>
          <td><span className={'pay-tag '+tone}>{statusText(batch)}</span>
            {!!batch.held && <small>{money(batch.held,batch.currency)} held · {batch.holdReasons?.[0] || 'Awaiting release'}</small>}
          </td>
          <td><button className="btn small" onClick={()=>setCurrent(batch)}>Statement</button></td>
        </tr>;
      })}</tbody>
    </table></div>
    {current && <StatementDrawer batch={current} close={()=>setCurrent(undefined)}/>}
  </>;
}

function Documents({readOnly}:{readOnly:boolean}) {
  const [busy,setBusy] = useState('');
  const [notice,setNotice] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  async function generate(type:string) {
    const controller=new AbortController();
    request.current=controller;
    setBusy(type);setNotice('Preparing this month’s Excel report…');
    try {setNotice(await monthlyReport(type,controller.signal) || '');}
    catch(e){setNotice((e as Error).message);}
    finally{setBusy('');}
  }
  return <div className="pay-docs">
    <div className="pay-actions">
      <button className="btn" title="Download this month’s tax report (.xlsx)" disabled={readOnly||!!busy} onClick={()=>generate('TDS_TCS_CERTIFICATES')}>TDS / TCS certificates</button>
      <button className="btn" title="Download this month’s invoice report (.xlsx)" disabled={readOnly||!!busy} onClick={()=>generate('COMMISSION_INVOICES')}>Commission invoices</button>
    </div>
    {notice && <small role="status">{notice}</small>}
  </div>;
}

export default function Payouts({ readOnly=false }:{readOnly?:boolean}) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [legacy, setLegacy] = useState<Payout[]>([]);
  const [summary, setSummary] = useState<SettlementSummary | null>(null);
  const [tab, setTab] = useState<Tab>(demoGateway&&new URLSearchParams(location.search).get('tab')==='recoveries'?'recoveries':'settlements');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.request<{ batches: Batch[]; payouts: Payout[]; legacyPayouts: Payout[]; summary?: SettlementSummary }>('/settlements')
      .then((result) => { setBatches(result.batches || []); setPayouts(result.payouts || []); setLegacy(result.legacyPayouts || []); setSummary(result.summary || null); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;

  const account = summary?.payoutAccount;
  const next = summary?.nextPayout;
  const month = new Date().toLocaleDateString('en-IN',{month:'long',timeZone:'UTC'});
  const query = api.activeOutletId ? '?outletId='+encodeURIComponent(api.activeOutletId) : '';
  const reports = VENDOR_BASE+'/vendor/reports'+query;
  const count = summary?.paidCount;
  const holds = batches.filter(b=>b.held);
  const choices: [Tab,string][] = [['settlements','Settlement history'],['releases','Payout release history'],['legacy','Earlier payouts']];
  if (demoGateway) choices.push(['recoveries','Recoveries']);
  return <div className="pay-page">
    <header className="partner-page-header">
      <div><h1>Payments</h1><p>{cycleText(summary?.policy)}</p></div>
      <Documents readOnly={readOnly}/>
    </header>
    {tab!=='recoveries'&&<CollectionBanner/>}
    <div className="pay-cards">
      <div>Next payout<strong>{next ? money(next.amount,next.currency) : '—'}</strong>
        <small title={next?.periodFrom && next.periodTo ? shortDate(next.periodFrom)+' – '+shortDate(next.periodTo) : undefined}>
          {next ? (Number(next.heldAmount)>0 ? money(next.heldAmount!,next.currency)+' on hold · ':'')+'Due '+shortDate(next.dueDate)+' · estimate' : 'No upcoming payout'}
        </small>
      </div>
      <div>Paid in {month}<strong>{money(summary?.paidInSelectedMonth || 0)}</strong><small>{count==null?'This month':count+' payout'+(count===1?'':'s')}{summary?.includesTest?' · includes test data':''}</small></div>
      <div>On hold<strong>{money(summary?.onHold || 0)}</strong><small>{!summary?.onHold?'Nothing held right now':holds[0]?.holdReasons?.[0] || 'Check the held statements below'}</small></div>
      <div>Payout account<strong>{account?.masked?[account.bankName,account.masked].filter(Boolean).join(' '):account?.verificationStatus==='OUTLET_SPECIFIC'?'Select an outlet':'Not configured'}</strong>
        <small>{account?.masked && <span className={'pay-tag '+(account.verificationStatus==='VERIFIED'?'paid':'hold')}>{account.verificationStatus==='VERIFIED'?'Verified':account.verificationStatus.toLowerCase()}</span>}{' '}
        {account?.verificationStatus!=='OUTLET_SPECIFIC' && <a href={VENDOR_BASE+'/vendor/onboarding'+query+'#kyc-bank'} title="Bank changes require re-verification">{readOnly?'View':account?.masked?'Change':'Add account'}</a>}</small>
      </div>
    </div>
    <nav className="pay-links" aria-label="Payment views">{choices.map(([key,label])=><button key={key} aria-pressed={tab===key} onClick={()=>setTab(key)}>{label}</button>)}</nav>
    {tab==='settlements' && <>
      <SettlementTable batches={batches}/>
      <p className="pay-hint">Open a statement for deductions and booking details. Tax and invoice shortcuts download this month’s Excel reports. <a href={reports}>All statements</a> · <a href={reports+'#tax-certificates'}>Tax reports</a> · <a href={reports+'#commission-invoices'}>Invoice reports</a></p>
    </>}
    {tab==='recoveries'&&demoGateway&&<Recoveries/>}
    {tab === 'releases' && <Panel title="Payout release history">
      <p className="muted">These rows record payout state and evidence in Voya. They do not represent a connected bank transfer.</p>
      <div className="table-wrap"><table><thead><tr><th>Batch</th><th>Due date</th><th>Amount</th><th>Reference</th><th>Status</th></tr></thead>
        <tbody>{payouts.map((payout) => <tr className="payout-release-row" key={payout.id}><td className="mono">{payout.mockTransfer && <small className="booking-test">Test transfer</small>}{payout.settlementBatch?.batchCode || '—'}</td><td>{shortDate(payout.dueDate)}</td><td>{money(payout.amount, payout.currency)}{Number(payout.heldAmount || 0) > 0 && <div className="muted">Held {money(payout.heldAmount!, payout.currency)}</div>}</td><td className="mono">{payout.reference || '—'}</td><td><Badge value={payout.status === 'READY_TO_RELEASE' && Number(payout.amount) <= 0 && Number(payout.heldAmount || 0) > 0 ? 'ON HOLD' : payout.status} />{payout.status === 'RELEASE_FAILED' && <p className="payout-failure-note">{payout.failureReason || 'Release failed. Our finance team will review the payout.'}</p>}<PayoutAttemptHistory attempts={payout.attempts} /></td></tr>)}</tbody>
      </table></div>
      {!payouts.length && <div className="empty">No payout releases yet.</div>}
    </Panel>}
    {tab === 'legacy' && <Panel title="Earlier payouts">
      <p className="muted">These earlier payouts are kept separately from recent settlements.</p>
      <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Due date</th><th>Amount</th><th>Historical status</th></tr></thead>
        <tbody>{legacy.map((payout) => <tr key={payout.id}><td className="mono">{payout.reference || payout.id}</td><td>{shortDate(payout.dueDate)}</td><td>{money(payout.amount, payout.currency)}</td><td><Badge value={payout.status} /></td></tr>)}</tbody>
      </table></div>
      {!legacy.length && <div className="empty">No earlier payouts.</div>}
    </Panel>}
  </div>;
}
