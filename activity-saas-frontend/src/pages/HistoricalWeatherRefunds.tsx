import { useEffect, useState } from 'react';
import { api } from '../api';
import { money } from '../components/Ui';

type Case = {
  id:string; version:number; bookingCode:string; refundCode:string; amount:string; currency:string;
  vendorAmount?:string; weatherReason:string; payment:string; reason:string;
  evidence:'BLOCKED'|'SIMULATE'|'CAPTURED';
};

export default function HistoricalWeatherRefunds({onQueued}:{onQueued:(id:string)=>void}) {
  const [rows,setRows] = useState<Case[]>();
  const [selected,select] = useState<Case>();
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
    if (busy || row.evidence==='BLOCKED') return;
    setBusy(true);
    fail('');
    try {
      await api.request('/admin/refunds/'+row.id+'/reconcile-weather',{
        method:'POST',body:JSON.stringify({expectedVersion:row.version,evidence:row.evidence}),
      });
      onQueued(row.id);
    } catch(e) {
      fail((e as Error).message);
      select(undefined);
      refresh(r=>r+1);
    } finally {setBusy(false);}
  }
  return <section aria-label="Historical weather reconciliation">
    <div className="booking-pay">
      <div className="bp-row"><strong>Historical weather refunds</strong><span className="bp-tag">Demo only</span></div>
      <p>Only pending choices from the earlier weather flow appear here. No money moves.</p>
      {error && <p role="alert">{error}</p>}
      {!rows && !error && <p role="status">Checking original payments…</p>}
      {rows && <div className="bp-row">
        <span>Pending {rows.length}</span>
        <span>Missing payment {rows.filter(r=>r.payment==='Missing').length}</span>
        <span>Verified capture {rows.filter(r=>r.evidence==='CAPTURED').length}</span>
        <span>Eligible for simulation {rows.filter(r=>r.evidence==='SIMULATE').length}</span>
      </div>}
    </div>
    {rows && rows.length>0 && <div className="table-wrap"><table>
      <thead><tr><th>Booking</th><th>Refund</th><th>Amount</th><th>Original payment</th><th>Eligibility</th><th>Action</th></tr></thead>
      <tbody>{rows.map(row=><tr key={row.id}>
        <td className="mono">{row.bookingCode}</td><td>{row.refundCode}</td>
        <td>{money(row.amount,row.currency)}</td><td>{row.payment}</td>
        <td>{row.evidence==='SIMULATE'?'Verified QA fixture':row.evidence==='CAPTURED'?'Captured':'Manual review'}</td>
        <td><button className="btn small" disabled={busy} onClick={()=>{fail('');select(row);}}>View details</button></td>
      </tr>)}</tbody></table></div>}
    {selected && <div className="booking-pay" aria-label="Historical refund details" role="region">
      <div className="bp-row"><strong>{selected.bookingCode} · {selected.refundCode}</strong>
        <button className="btn small" disabled={busy} onClick={()=>select(undefined)}>Close details</button>
      </div>
      <p>{selected.weatherReason}</p><p>{selected.reason}</p>
      {selected.evidence!=='BLOCKED' && <>
        <p>Guest chose a full refund of {money(selected.amount,selected.currency)}.
          Vendor adjustment {money(-Number(selected.vendorAmount),selected.currency)}. Final payable {money(0,selected.currency)}.</p>
        {selected.evidence==='SIMULATE' && <p>This records a synthetic payment now, marks the booking as test data and queues the existing refund. No original charge is implied.</p>}
        <button type="button" className="btn primary" disabled={busy} onClick={()=>void submit(selected)}>
          {busy?'Checking payment…':selected.evidence==='SIMULATE'?'Simulate historical payment and auto-refund':'Queue verified test refund'}
        </button>
      </>}
    </div>}
  </section>;
}
