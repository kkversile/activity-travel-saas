import { useEffect, useState } from 'react';
import { api } from '../api';
import { money, shortDate } from '../components/Ui';
import './recoveries.css';

const cash=(n:number|string)=>money(n,'INR');
const labels={recoveryReminderDays:'First reminder',secondNoticeDays:'Second reminder',finalNoticeDays:'Final warning',
  recoveryOverdueDays:'Finance case',restrictDays:'Restrict listings',suspensionReviewDays:'Suspension review',
  writeOffReviewDays:'Write-off review',repeatDays:'Repeat after overdue'};
type Days={ [K in keyof typeof labels]:number };
type Post=(path:string,body:object,success:string)=>Promise<void>;
type Terms={percent:number;days:number};
type Outlet={id:string;name:string;tenant:{name:string};reserveTerms?:Terms;securityFunds:{
  kind:string;amount:string;remaining:string;returned:string;createdAt:string;fundedAt?:string;releaseAt?:string;returnedAt?:string
}[]};
export type Case={paused:boolean;age:number;band:string;stage:string;risk:string;request?:string;requestNote?:string;decisionNote?:string;
  extension?:string;version:number;writtenOff:string;canSuspend:boolean;canWriteOff:boolean;suspended:boolean;restricted:boolean;
  notices?:{at:string;message:string;channels:string[]}[]};
type Row=Case&{booking:string;id:string;vendor:string;balance:string;closed?:string;reserved:string;escalated?:string};
export type CollectionsData={policy:Days;outlets:Outlet[];manage:boolean};
type Result=Case&{balance:string;scenario:string;caseOpen:boolean;recovered:string;pool:string;remaining:string;
  reminder?:{channels:string[];message:string}};
const errorText=(e:unknown)=>e instanceof Error?e.message:'Could not load this scenario.';

export function Simulator({policy}:{policy:Days}){
  const [day,setDay]=useState(0),[scenario,choose]=useState('OPEN'),[value,set]=useState<Result>(),[error,fail]=useState('');
  const points=[0,...Object.keys(labels).filter(k=>k!=='repeatDays').map(k=>policy[k as keyof Days])];
  const signature=points.join('-')+policy.repeatDays;
  useEffect(()=>{
    let current=true;
    set(undefined);fail('');
    api.request<Result>('/admin/recoveries/simulate',{method:'POST',body:JSON.stringify({age:day,scenario})})
      .then(r=>{if(current)set(r)}).catch(e=>{if(current)fail(errorText(e))});
    return ()=>{current=false};
  },[day,scenario,signature]);
  function move(d:number){choose('OPEN');setDay(d)}
  const v=value;
  return <section className="collection-sim">
    <div className="collection-heading"><h3>Simulate ageing</h3><span className="recovery-state">Preview only · No changes saved</span></div>
    <p>₹850 outstanding · No future bookings · Each day starts with the original balance.</p>
    <div className="collection-days">{points.map(d=><button className="chip" key={d} aria-pressed={d===day} onClick={()=>move(d)}>Day {d}</button>)}</div>
    {error&&<p role="alert">{error}</p>}
    {v&&<div aria-live="polite">
      <div className="collection-heading"><h3>Day {day} · {v.stage}</h3><b>{cash(v.balance)} due</b></div>
      <div className="recovery-grid">
        <div><span>Vendor risk</span><strong>{v.risk}</strong></div>
        <div><span>Finance case</span><strong>{v.caseOpen?'Open':v.risk==='Clear'?'Cleared':'None'}</strong></div>
        <div><span>Products & promotions</span><strong>{v.restricted?'Restricted':'Allowed'}</strong></div>
        <div><span>New bookings</span><strong>{v.suspended?'Paused':'Allowed'}</strong></div>
      </div>
      <div className="collection-note">
        {Number(v.pool)>0?<><b>{scenario==='RESERVE'?'10% of ₹10,000 held for 30 days':'Security deposit'} · {cash(v.pool)}</b>
          <p>{cash(v.recovered)} applied to this recovery · {cash(v.remaining)} left in protection</p></>:
        v.risk==='Clear'?<b>{Number(v.writtenOff)>0?cash(v.writtenOff)+' written off by Super Admin · ₹0 collected':cash(v.recovered)+' repaid · Restrictions lifted'}</b>:
        v.paused?<b>{v.request==='DISPUTE'?'Finance reviews the dispute. Deductions pause.':'14 extra days approved. Deductions and escalation pause.'}</b>:
        v.reminder?<><b>{v.reminder.channels.join(' · ')}</b><p>{v.reminder.message}</p></>:<b>Next reminder on day {policy.recoveryReminderDays}</b>}
        <small>{v.canWriteOff?'Write-off requires a Super Admin decision and reason. ':v.canSuspend?'Suspension requires Super Admin approval. ':''}Confirmed bookings remain valid.</small>
      </div>
      <div className="recovery-tools">
        {scenario==='SUSPEND'&&<button className="btn primary" onClick={()=>choose('PAID')}>Repay in full</button>}
        {scenario!=='OPEN'?<button className="btn" onClick={()=>choose('OPEN')}>Reset scenario</button>:<>
          {v.canSuspend&&<button className="btn primary" onClick={()=>choose('SUSPEND')}>Preview suspension</button>}
          {v.canWriteOff&&<button className="btn" onClick={()=>choose('WRITE_OFF')}>Preview write-off</button>}
          <button className="btn" onClick={()=>choose('DISPUTE')}>Dispute</button>
          <button className="btn" onClick={()=>choose('EXTEND')}>Approve extension</button>
          <button className="btn" onClick={()=>choose('DEPOSIT')}>Apply deposit</button>
          <button className="btn" onClick={()=>choose('RESERVE')}>Apply reserve</button>
          <button className="btn" onClick={()=>choose('PAID')}>Repay in full</button>
        </>}
      </div>
    </div>}
    <form className="recovery-tools" onSubmit={e=>{e.preventDefault();move(Number(new FormData(e.currentTarget).get('age')))}}><label>Custom age in days
      <input type="number" name="age" required min="0" max="1000" defaultValue={31}/></label><button className="btn small" type="submit">Preview day</button></form>
  </section>
}

export function Ageing({rows,open}:{rows:Row[];open:(id:string)=>void}){
  const [band,pick]=useState('All');
  const active=rows.filter(r=>!r.closed).sort((a,b)=>b.age-a.age);
  const visible=active.filter(r=>band==='All'||band===r.band);
  const written=rows.reduce((n,r)=>n+Number(r.writtenOff||0),0);
  return <>
    <div className="collection-heading"><h3>Ageing in days</h3><span>{cash(written)} written off · {active.filter(r=>r.escalated).length} Finance cases</span></div>
    <div className="collection-days">{['All','0–7','8–15','16–30','31–60','61+'].map(k=>{
      const group=active.filter(r=>k==='All'||k===r.band);
      return <button key={k} aria-pressed={band===k} onClick={()=>pick(k)}>{k} · {group.length}<strong>{cash(group.reduce((s,r)=>s+Number(r.balance),0))}</strong></button>
    })}</div>
    {!visible.length?<p>No outstanding recoveries in this range.</p>:<div className="table-wrap"><table>
      <thead><tr><th>Booking</th><th>Vendor</th><th>Days</th><th>Risk</th><th>Finance case</th><th>Balance</th><th>Action</th></tr></thead>
      <tbody>{visible.map(r=><tr key={r.id}><td>{r.booking}</td><td>{r.vendor}</td><td>{r.age}</td><td>{r.risk}</td>
        <td>{r.escalated?'Open · ':''}{r.request==='REQUEST_PLAN'?'Plan requested':r.stage}</td><td>{cash(r.balance)}</td>
        <td><button className="btn small" onClick={()=>open(r.id)}>Review</button></td></tr>)}</tbody></table></div>}
  </>
}

export function Schedule({policy,post,busy}:{policy:Days;post:Post;busy:boolean}){
  const [draft,edit]=useState(policy);
  return <><h3>Recovery rules</h3><p>Days from the recovery date. In-app reminders include email and WhatsApp previews. External delivery is off.</p>
    <div className="collection-fields">{(Object.keys(labels) as (keyof Days)[]).map(k=><label key={k}>{labels[k]}
      <input type="number" min="1" max={k==='repeatDays'?90:730} value={draft[k]||''} onChange={e=>edit({...draft,[k]:Number(e.target.value)})}/></label>)}</div>
    <p>Changes also apply to open balances. The worker checks every 15 minutes. Suspension and write-off always require review.</p>
    <button className="btn primary" disabled={busy} onClick={()=>void post('/admin/recoveries/schedule',draft,'Recovery rules saved')}>Save recovery rules</button></>
}

export function CaseTools({row,admin,configure,manage,post,busy}:{row:Row;admin:boolean;configure:boolean;manage:boolean;post:Post;busy:boolean}){
  const [note,edit]=useState(''),[days,extend]=useState('14'),[action,choose]=useState('');
  const options:{[k:string]:string}=admin?{
    ...(row.request?{...(!row.suspended?{EXTEND:'Approve payment extension'}:{}),DECLINE:'Decline request'}:{}),
    ...(configure&&row.canSuspend?{SUSPEND:'Suspend new bookings'}:{}),
    ...(configure&&row.suspended?{RESTORE:'Restore new bookings'}:{}),
    ...(configure&&row.canWriteOff&&!Number(row.reserved)?{WRITE_OFF:'Write off '+cash(row.balance)}:{})
  }:!row.requestNote&&!Number(row.reserved)?{DISPUTE:'Dispute balance',REQUEST_PLAN:'Request payment arrangement'}:{};
  return <div>
    <p><b>{row.stage}</b> · Day {row.age} · {row.risk} risk {row.escalated&&' · Finance case opened '+shortDate(row.escalated)}</p>
    {admin&&row.suspended&&row.request&&<p>A Super Admin must restore bookings before an extension can be granted.</p>}
    {row.requestNote&&<p>Vendor request · {row.requestNote} {row.request&&' · Awaiting Finance'}</p>}
    {row.decisionNote&&<p>Decision · {row.decisionNote}</p>}
    {row.extension&&<p>Payment extension until {shortDate(row.extension)}</p>}
    {Number(row.writtenOff)>0&&<p>Written off {cash(row.writtenOff)} · Excluded from recovered totals</p>}
    {row.notices?.map(n=><details key={n.at}><summary>{shortDate(n.at)} · {n.channels.join(' · ')}</summary>{n.message}</details>)}
    {!row.closed&&manage&&<div className="recovery-tools">
      {Object.entries(options).map(([k,label])=><button className="btn" key={k} onClick={()=>{choose(k);edit('')}}>{label}</button>)}
      {options[action]&&<><label>Reason or proposed terms<input maxLength={500} value={note} onChange={e=>edit(e.target.value)}/></label>
        {action==='EXTEND'&&<label>Extra days<input type="number" min="1" max="90" value={days} onChange={e=>extend(e.target.value)}/></label>}
        <button className="btn primary" disabled={busy||note.trim().length<5} onClick={()=>void post(
          (admin?'/admin':'/settlements')+'/recoveries/'+row.id+(admin?'/decision':'/request'),
          {version:row.version,action,note,...(action==='EXTEND'?{days:Number(days)}:{})},'Case updated')}>Confirm · {options[action]}</button></>}
    </div>}
  </div>
}

function OutletProtection({outlet,owner,post,busy}:{outlet:Outlet;owner:boolean;post:Post;busy:boolean}){
  const [terms,set]=useState(outlet.reserveTerms??{percent:0,days:30}),[amount,edit]=useState('');
  const [key,changeKey]=useState(()=>crypto.randomUUID());
  const send=(action:string)=>post('/settlements/recoveries/protection',
    {action,key,outletId:outlet.id,...terms,amount:action==='DEPOSIT'?amount:'0'},'Protection updated').then(()=>edit(''));
  const funds=outlet.securityFunds;
  return <section className="recovery-callout">
    <h3>{outlet.tenant.name} · {outlet.name}</h3>
    <p>Reserve {outlet.reserveTerms?.percent?outlet.reserveTerms.percent+'% for '+outlet.reserveTerms.days+' days':'off'} ·
      Available {cash(funds.reduce((n,f)=>n+(f.fundedAt?Number(f.remaining):0),0))}</p>
    {owner&&<>
      <div className="recovery-tools">
        <label>Reserve % (0 to disable)<input type="number" min="0" max="30" value={terms.percent} onChange={e=>set({...terms,percent:Number(e.target.value)})}/></label>
        <label>Hold days<input type="number" min="1" max="180" value={terms.days} onChange={e=>set({...terms,days:Number(e.target.value)})}/></label>
        <button disabled={busy} className="btn" onClick={()=>void send('TERMS')}>Accept reserve terms</button>
      </div>
      <div className="recovery-tools"><label>Security deposit (₹)<input min="0.01" step="0.01" type="number" value={amount} onChange={e=>{edit(e.target.value);changeKey(crypto.randomUUID())}}/></label>
        <button className="btn" disabled={busy||!(Number(amount)>0)} onClick={()=>void send('DEPOSIT')}>Add test deposit</button>
        {funds.some(f=>f.kind==='DEPOSIT'&&Number(f.remaining)>0)&&<button className="btn" disabled={busy} onClick={()=>void send('RETURN')}>Return unused test deposit</button>}
      </div>
    </>}
    {funds.map((f,i)=><p key={i}>{shortDate(f.createdAt)} · {f.kind} {cash(f.amount)} · {!f.fundedAt?'Awaiting payout':f.returnedAt?
      'Test return '+cash(f.returned)+' on '+shortDate(f.returnedAt):'Remaining '+cash(f.remaining)+(f.releaseAt&&Number(f.remaining)?' · Release due '+shortDate(f.releaseAt):'')}</p>)}
  </section>
}
export function Protection({outlets,owner,post,busy}:{outlets:Outlet[];owner:boolean;post:Post;busy:boolean}){
  return <><h3>Reserve & security deposits</h3>
    <p>Demo only · No bank debit. Each outlet covers its own INR recoveries, oldest first. New test payouts hold the agreed percentage after deductions.</p>
    <p>Unused reserves return automatically after the hold period once balances clear. The owner can then reclaim unused deposits.</p>
    {!outlets.length&&<p>No protection agreements or funds yet.</p>}
    {outlets.map(o=><OutletProtection key={o.id} outlet={o} owner={owner} post={post} busy={busy}/>)}
  </>
}
export function CollectionBanner(){
  const [row,set]=useState<Row>();
  useEffect(()=>{
    if(window.location.origin!=='https://demo.dhisoft.in')return;
    let current=true;
    const refresh=()=>api.request<{rows:Row[]}>('/settlements/recoveries').then(r=>{
      if(current)set(r.rows.filter(x=>!x.closed).sort((a,b)=>Number(b.suspended)-Number(a.suspended)||b.age-a.age)[0]);
    }).catch(()=>{if(current)set(undefined)});
    void refresh();const id=setInterval(()=>{if(!document.hidden)void refresh()},30000);
    return ()=>{current=false;clearInterval(id)};
  },[]);
  return row?<div className="recovery-callout" role="status"><b>{row.stage} · {row.booking} · {cash(row.balance)} due</b>
    <p>{row.suspended?'New bookings paused. Confirmed bookings remain valid.':row.restricted?'New products and promotions paused.':row.notices?.[0]?.message??'Open Payments to review your recovery.'}</p>
    <a className="btn small" href={import.meta.env.BASE_URL.replace(/\/$/,'')+'/vendor/payouts?tab=recoveries'}>Review recoveries</a></div>:null;
}
