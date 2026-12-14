import { useEffect, useState } from 'react';
import { api } from '../api';
import { money } from '../components/Ui';

type Case = {
  id:string; version:number; bookingCode:string; refundCode:string; amount:string; currency:string;
  scenario?:'QA_CUSTOMER_PARTIAL'|'QA_WEATHER_FULL'; finalVendor?:string; retained?:string;
  bookingAmount?:string; charge?:string; vendorAmount?:string; weatherReason:string; payment:string; reason:string;
  evidence:'BLOCKED'|'SIMULATE'|'CAPTURED'|'VERIFY_TEST';
};

export default function HistoricalWeatherRefunds({onQueued}:{onQueued:(id:string)=>void}) {
  const [rows,setRows] = useState<Case[]>();
  const [selected,setSelected] = useState<Case>();
  const [confirmed,confirm] = useState(false);
  const [reason,setReason] = useState('');
  function select(row?:Case) {
    setSelected(row);
    confirm(false);
    setReason('');
  }
  const verified = confirmed && reason.trim().length>=10 && reason.length<=300;
  const [error,fail] = useState('');
  const [busy,setBusy] = useState(false);
  const [revision,refresh] = useState(0);
  useEffect(()=>{
    let active = true;
    api.request<Case[]>('/admin/refunds/historical-weather')
      .then(result=>{if(active) setRows(result);})
      .catch(e=>{if(active) fail(e.message);});
    return ()=>{active=false;};
  },[revision]);
  async function submit(row:Case) {
    if (busy || row.evidence==='BLOCKED' || (row.evidence==='VERIFY_TEST' && !verified)) return;
    setBusy(true);
    fail('');
    try {
      await api.request('/admin/refunds/'+row.id+'/reconcile-weather',{
        method:'POST',body:JSON.stringify({expectedVersion:row.version,evidence:row.evidence,
          ...(row.evidence==='VERIFY_TEST' && {confirmTest:true,verificationReason:reason.trim()})}),
      });
      onQueued(row.id);
    } catch(e) {
      fail((e as Error).message);
      select(undefined);
      refresh(r=>r+1);
    } finally {setBusy(false);}
  }
  const partial=selected?.scenario==='QA_CUSTOMER_PARTIAL';
  return <section aria-label="Historical refund reconciliation">
    <div className="booking-pay">
      <div className="bp-row"><strong>Historical refunds</strong><span className="bp-tag">Demo only</span></div>
      <p>Review earlier test bookings and weather cancellations. Simulated payments move no real money.</p>
      {error && <p role="alert">{error}</p>}
      {!rows && !error && <p role="status">Checking original payments…</p>}
      {rows && <div className="bp-row">
        <span>Pending {rows.length}</span>
        <span>Full {rows.filter(r=>Number(r.bookingAmount ?? r.amount)===Number(r.amount)).length}</span>
        <span>Partial {rows.filter(r=>Number(r.bookingAmount)>Number(r.amount)).length}</span>
        <span>Total {money(rows.reduce((sum,r)=>sum+Number(r.amount),0),'INR')}</span>
        <span>Missing payment {rows.filter(r=>r.payment==='Missing').length}</span>
        <span>Verified capture {rows.filter(r=>r.evidence==='CAPTURED').length}</span>
        <span>Needs verification {rows.filter(r=>r.evidence==='VERIFY_TEST').length}</span>
        <span>Eligible for simulation {rows.filter(r=>r.evidence==='SIMULATE').length}</span>
      </div>}
    </div>
    {rows && rows.length>0 && <div className="table-wrap"><table>
      <thead><tr><th>Booking</th><th>Refund</th><th>Policy</th><th>Amount</th><th>Original payment</th><th>Eligibility</th><th>Action</th></tr></thead>
      <tbody>{rows.map(row=><tr key={row.id}>
        <td className="mono">{row.bookingCode}</td><td>{row.refundCode}</td>
        <td>{row.scenario==='QA_CUSTOMER_PARTIAL'?'Customer · 50%':row.scenario==='QA_WEATHER_FULL'?'Weather · 100%':row.evidence==='BLOCKED'?'Review':'Guest choice · 100%'}</td>
        <td>{money(row.amount,row.currency)}</td><td>{row.payment}</td>
        <td>{row.evidence==='SIMULATE'?'Verified QA fixture':row.evidence==='CAPTURED'?'Captured':row.evidence==='VERIFY_TEST'?'Verify test booking':'Manual review'}</td>
        <td><button className="btn small" disabled={busy} onClick={()=>{fail('');select(row);}}>View details</button></td>
      </tr>)}</tbody></table></div>}
    {selected && <div className="booking-pay" aria-label="Historical refund details" role="region">
      <div className="bp-row"><strong>{selected.bookingCode} · {selected.refundCode}</strong>
        <button className="btn small" disabled={busy} onClick={()=>select(undefined)}>Close details</button>
      </div>
      <p>{selected.weatherReason}</p><p>{selected.reason}</p>
      {selected.evidence!=='BLOCKED' && <>
        <div className="bp-row">
          <span>Booking <b>{money(selected.bookingAmount ?? selected.amount,selected.currency)}</b></span>
          <span>Cancellation charge <b>{money(selected.charge ?? 0,selected.currency)}</b></span>
          <span>{partial?'Partial refund':'Full refund'} <b>{money(selected.amount,selected.currency)}</b></span>
        </div>
        <p>Vendor adjustment {money(Number(selected.finalVendor ?? 0)-Number(selected.vendorAmount),selected.currency)} · Final vendor payable {money(selected.finalVendor ?? 0,selected.currency)}
          {partial && <> · Voya retains {money(selected.retained ?? 0,selected.currency)}</>}</p>
        {selected.evidence==='VERIFY_TEST' && <fieldset className="bp-auto" disabled={busy}>
          <legend>Verify historical test booking</legend>
          <p>Cancellation verified against the booked policy. No linked payment, wallet entry or settlement found.</p>
          <label><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>
            I confirm that {selected.bookingCode} is a historical test booking.</label>
          <div className="bp-row">
            <label htmlFor="verification-reason">Reason for verification (10–300 characters)</label>
            <input id="verification-reason" className="input" value={reason} maxLength={300}
              placeholder="Explain the test evidence for the audit log" onChange={e=>setReason(e.target.value)}/>
          </div>
        </fieldset>}
        {selected.evidence!=='CAPTURED' && <p>This records a synthetic payment now, marks the booking as test data and queues the existing refund. No original charge is implied.</p>}
        <button type="button" className="btn primary" disabled={busy || (selected.evidence==='VERIFY_TEST' && !verified)} onClick={()=>void submit(selected)}>
          {busy?'Checking payment…':selected.evidence==='VERIFY_TEST'?
            'Verify test booking and automatically refund '+money(selected.amount,selected.currency):
            selected.evidence==='SIMULATE'?'Simulate historical payment and auto-refund':'Queue verified test refund'}
        </button>
      </>}
    </div>}
  </section>;
}
