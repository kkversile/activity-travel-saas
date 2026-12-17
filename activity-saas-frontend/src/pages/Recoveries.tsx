import { Ageing, CaseTools, Protection, Schedule, Simulator, type Case, type CollectionsData } from './Collections';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Panel, money, shortDate } from '../components/Ui';
import './recoveries.css';

export const demoGateway = window.location.origin === 'https://demo.dhisoft.in';
type Entry={amount:string;date:string;applied?:string;reference:string;net?:string;state:string};
type Debt=Case&{id:string;booking:string;vendor:string;outlet:string;reason:string;cancelled:string;refundCode:string;
  refund:string;original:string;final:string;payout:string;amount:string;recovered:string;reserved:string;balance:string;
  created:string;reminded?:string;escalated?:string;closed?:string;entries:Entry[]};
type Run={id:string;code:string;status:string;bookings:string[];amount:string;adjustment:string;approval:string;request:string;maker:boolean};
type Report=CollectionsData&{rows:Debt[];runs:Run[];canRepay:boolean;reminder:number;overdue:number};
const cash=(v:string|number)=>money(v,'INR');
const reason=(v:Debt)=>v.reason==='WEATHER'?'Weather':Number(v.final)>0?'Customer · Partial':'Customer · Full';
const status=(v:Debt)=>v.closed?(Number(v.writtenOff)?'Written off':'Recovered'):v.escalated?'Overdue':Number(v.recovered)>0?'Partial':'Outstanding';
const free=(v:Debt)=>Math.max(0,Math.round((Number(v.balance)-Number(v.reserved))*100)/100);
const filters=['All','Outstanding','Partial','Recovered','Overdue','Written off'];
const message=(e:unknown)=>e instanceof Error?e.message:'Could not load recoveries.';

export default function Recoveries({admin=false,configure=false,onSettlement}:{admin?:boolean;configure?:boolean;onSettlement?:()=>Promise<void>}) {
  const [data,set]=useState<Report>(),[filter,choose]=useState('All'),[search,query]=useState('');
  const [selected,select]=useState(''),[key,setKey]=useState(''),[amount,edit]=useState('');
  const [notice,say]=useState(''),[error,fail]=useState(''),[busy,work]=useState(false);
  const [codes,type]=useState(''),[view,show]=useState('Ledger');
  const endpoint=admin?'/admin/recoveries':'/settlements/recoveries';
  async function load(){
    try{const response=await api.request<Report>(endpoint);set(response);fail('')}
    catch(e){fail(message(e))}
  }
  useEffect(()=>{void load();const timer=setInterval(()=>{if(!document.hidden)void load()},20000);
    return ()=>clearInterval(timer)},[endpoint]);
  async function post(path:string,body:object,success:string){
    work(true);fail('');say('');
    try{
      const result=await api.request<{batch?:string;net?:string;adjustment?:string;reference?:string}>(path,{method:'POST',body:JSON.stringify(body)});
      say(result.batch?result.batch+' · Deductions '+cash(Math.abs(Number(result.adjustment)))+' · Net payout '+cash(result.net??0):
        success+(result.reference?' · '+result.reference:''));
      if(result.batch)type('');
      setKey('');await load();
      if(admin && !path.endsWith('/schedule')) void onSettlement?.();
    }catch(e){fail(message(e))}finally{work(false)}
  }
  const rows=data?.rows??[],active=rows.find(r=>r.id===selected);
  const visible=rows.filter(r=>(filter==='All'||filter===status(r))&&
    [r.booking,r.vendor,r.refundCode,r.payout,r.outlet].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  const sum=(field:'balance'|'reserved'|'recovered',overdue=false)=>rows.reduce((total,r)=>total+(!overdue||status(r)==='Overdue'?Number(r[field]):0),0);
  const alerts=rows.filter(r=>!r.closed&&(r.reminded||r.escalated));
  return <div className="recovery">
    <Panel title={admin?'Vendor recoveries':'Recoveries'} action={<button className="btn small" onClick={()=>void load()}>Refresh recoveries</button>}>
      {data?.policy&&<div className="collection-nav">{['Ledger',...(admin?['Ageing report','Simulate ageing']:[]),'Protection',...(configure?['Recovery rules']:[])].map(v=>
        <button className="chip" key={v} aria-pressed={v===view} onClick={()=>{show(v);say('');fail('');setKey('')}}>{v}</button>)}</div>}
      {data&&view==='Ageing report'&&<Ageing rows={rows} open={id=>{select(id);choose('All');query('');show('Ledger')}}/>}
      {data&&view==='Simulate ageing'&&<Simulator policy={data.policy}/>}
      {data&&view==='Protection'&&<Protection outlets={data.outlets} owner={data.canRepay} post={post} busy={busy}/>}
      {data&&view==='Recovery rules'&&<Schedule policy={data.policy} post={post} busy={busy}/>}
      {view==='Ledger'&&<>
      <p className="muted">Test payments · Voya deducts the oldest balance first from eligible earnings at the same outlet. Reserved deductions settle on payout release.</p>
      {alerts.length>0&&<p role="status" className="recovery-callout">{admin?'Finance follow-up':'Payment reminder'} · {alerts.length} open · {cash(sum('balance',true))} overdue. {admin?'Review the outstanding bookings below.':'Future payouts will cover the balance. You can also repay it here.'}</p>}
      {data&&<><div className="recovery-grid">
        {([['Outstanding',sum('balance')],['Reserved',sum('reserved')],['Recovered',sum('recovered')],['Overdue',sum('balance',true)]] as const)
          .map(([k,v])=><div key={k}><span>{k}</span><strong>{cash(v)}</strong></div>)}
      </div>
      <div className="recovery-tools"><div className="chips">{filters.map(f=><button className={'chip '+(filter===f?'active':'')} aria-pressed={filter===f} key={f} onClick={()=>{choose(f);select('')}}>{f}</button>)}</div>
        <input type="search" aria-label="Find recovery" placeholder="Booking, refund or outlet" value={search} onChange={e=>{query(e.target.value);select('')}}/></div>
      <div className="table-wrap"><table><thead><tr><th>Booking</th><th>{admin?'Vendor':'Outlet'}</th><th>Cancellation</th>
        <th className="r">Due initially</th><th className="r">Recovered</th><th className="r">Reserved</th><th className="r">Balance</th><th>Status</th><th>History</th></tr></thead>
        <tbody>{visible.map(r=><tr key={r.id}><td><b>{r.booking}</b><small>{shortDate(r.created)}</small></td>
          <td>{admin?r.vendor:r.outlet}</td><td>{reason(r)}</td>{[r.amount,r.recovered,r.reserved,r.balance].map((v,i)=><td className="r" key={i}>{cash(v)}</td>)}
          <td><span className="recovery-state">{status(r)}</span></td><td><button className="btn small" aria-label={'Details '+r.booking}
           onClick={()=>{select(selected===r.id?'':r.id);setKey('');say('')}}>{selected===r.id?'Close':'Details'}</button></td></tr>)}</tbody>
      </table></div>{!visible.length&&<p className="empty">No matching recoveries.</p>}
      {active&&<section className="recovery-callout"><h3>{active.booking} · {reason(active)} · {active.outlet}</h3>
        <CaseTools key={active.id+'-'+active.version} row={active} admin={admin} configure={configure} manage={admin?data.manage:data.canRepay} post={post} busy={busy}/>
        <p>Original payout {active.payout} · Vendor share {cash(active.original)} · Revised share {cash(active.final)}</p>
        <p>Cancelled {shortDate(active.cancelled)} · Refund {active.refundCode} · {cash(active.refund)} returned to the customer</p>
        {active.entries.map(e=><p key={e.reference}>{shortDate(e.applied??e.date)} · {e.reference} · {e.state.replaceAll('_',' ')} · {e.applied?'Recovered':'Reserved'} {cash(e.amount)}{e.net!=null?' · Net payout '+cash(e.net):''}</p>)}
        {!active.closed&&!active.entries.length&&!active.paused&&<p>Waiting for the next eligible settlement.</p>}
        {active.closed&&<b>Cleared {shortDate(active.closed)}</b>}
        {data.canRepay&&free(active)>0&&(!key?<button className="btn primary" onClick={()=>{setKey(crypto.randomUUID());edit(free(active).toFixed(2))}}>Pay outstanding balance</button>:
          <div className="recovery-tools"><label>Test repayment (₹)<input value={amount} type="number" min="0.01" step="0.01" max={free(active)} onChange={e=>edit(e.target.value)}/></label>
          <span>Up to {cash(free(active))} · No real debit</span>
          <button className="btn primary" disabled={busy||!(Number(amount)>0&&Number(amount)<=free(active))} onClick={()=>void post(endpoint+'/'+active.id+'/repay',{key,amount},'Test repayment received')}>Simulate successful repayment</button>
          <button className="btn" onClick={()=>setKey('')}>Cancel</button></div>)}
      </section>}
      </>}
      </>}
      {error&&<p role="alert">{error}</p>}{notice&&<p role="status" className="recovery-callout">{notice}</p>}
    </Panel>
    {admin&&data&&view==='Ledger'&&<details className="booking-pay"><summary>Test payouts for confirmed bookings</summary>
      <p>Demo only. Prepare a separate payout for confirmed test bookings at one outlet. This uses confirmation before completion for these bookings only. Existing holds and separate approval still apply.</p>
      <div className="recovery-tools"><label>Test booking IDs<input value={codes} onChange={e=>type(e.target.value)} placeholder="AG-… , AG-…"/></label>
        <button className="btn primary" disabled={busy||!codes.trim()} onClick={()=>void post('/admin/recoveries/test-batches',{codes:codes.trim().toUpperCase().split(/[,\s]+/).filter(Boolean)},'Prepared')}>Prepare test settlement</button>
        <button className="btn" onClick={()=>void load()}>Refresh test payouts</button></div>
      {notice&&<p>{notice}</p>}{error&&<p>{error}</p>}
      {data.runs.length>0&&<div className="table-wrap"><table><thead><tr><th>Payout</th><th>Test bookings</th><th>Deductions</th><th>Net payout</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{data.runs.map(r=><tr key={r.id}><td>{r.code}</td><td>{r.bookings.join(', ')}</td><td>{cash(Math.abs(Number(r.adjustment)))}</td>
          <td>{cash(r.amount)}</td><td>{r.status.replaceAll('_',' ')}</td><td>
            {r.status==='READY_TO_RELEASE'&&r.approval==='PENDING'&&(r.maker?'Awaiting second approval':
              <button className="btn small" disabled={busy} onClick={()=>void post('/admin/payout-release-requests/'+r.request+'/approve',{},'Payout approved')}>Approve test payout</button>)}
            {r.status==='READY_TO_RELEASE'&&r.approval==='APPROVED'&&<button className="btn small" disabled={busy} onClick={()=>void post('/admin/payouts/'+r.id+'/mock-transfer',{},'Test transfer recorded')}>Simulate transfer</button>}
            {r.status==='RELEASED'&&configure&&<button className="btn small" disabled={busy} onClick={()=>void post('/admin/payouts/'+r.id+'/reconcile',{confirmedAmount:r.amount,reconciliationReference:'TEST-'+r.code},'Reconciled')}>Reconcile test transfer</button>}
          </td></tr>)}</tbody></table></div>}
    </details>}
  </div>
}
