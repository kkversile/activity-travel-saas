import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { ErrorBox } from '../components/Ui';
import { TimePicker } from '../components/TimePicker';
import { SharedDatePicker } from '../components/SharedDatePicker';
import { initialManifest, reportTitle, weekdays, type Delivery, type Manifest, type Schedule } from './reportModel';

export function ReportDialog({ title, close, busy, children }: { title:string; close:()=>void; busy:boolean; children:ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current!;
    if (!element.showModal) { element.setAttribute('open',''); return; }
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={ref} aria-label={title} className="rp-dialog" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <div className="rp-line"><h2>{title}</h2><button className="btn" type="button" disabled={busy} onClick={close} aria-label="Dismiss">×</button></div>
    {children}
  </dialog>;
}

export function Formats({ format, setFormat }: { format:string; setFormat:(v:string)=>void }) {
  return <select aria-label="Report format" value={format} onChange={e => setFormat(e.target.value)}>
    <option value="XLSX">Excel</option><option>CSV</option><option>PDF</option>
  </select>;
}

export function ReportDates({ from, to, change }: { from:string; to:string; change:(from:string,to:string)=>void }) {
  const prefix = useId();
  return <>
    <div className="rp-date"><label htmlFor={prefix + '-from'}>From</label>
      <SharedDatePicker id={prefix + '-from'} clearable aria-label="Report date from" placeholder="From" value={from} onChange={v => change(v,to)} />
    </div>
    <div className="rp-date"><label htmlFor={prefix + '-to'}>To</label>
      <SharedDatePicker id={prefix + '-to'} clearable aria-label="Report date to" placeholder="To" value={to} onChange={v => change(from,v)} />
    </div>
  </>;
}

export function ManifestFields({ value, update }: { value:Manifest; update:(v:Manifest)=>void }) {
  const [slots,setSlots] = useState<string[]>();
  const [error,setError] = useState('');
  useEffect(() => {
    let live = true;
    api.request<string[]>('/vendor/report-slots').then(rows => { if (live) setSlots(rows); }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, []);
  return <>
    <label>Departure time (local)<select aria-label="Departure time" value={value.slot} onChange={e => update({ ...value, slot:e.target.value })}>
      <option value="">All slots</option>{slots?.map(time => <option key={time}>{time}</option>)}
    </select></label>
    <label className="rp-check"><input type="checkbox" checked={value.includeCancelled} onChange={e => update({ ...value, includeCancelled:e.target.checked })} />Include cancelled bookings</label>
    {error && <ErrorBox error={error} />}
  </>;
}

export function ScheduleDialog({ type, delivery, format, close, saved }: {
  type:string; delivery:Delivery; format:string; close:()=>void; saved:(s:Schedule)=>void;
}) {
  const guest = type === 'GUEST_MANIFEST';
  const [frequency,setFrequency] = useState(guest ? 'DAILY' : 'WEEKLY');
  const [weekday,setWeekday] = useState('Mon');
  const [runTime,setTime] = useState(guest ? '20:00' : '09:00');
  const [channel,setChannel] = useState('EMAIL');
  const [recipient,setRecipient] = useState('');
  const [staffId,setStaffId] = useState('');
  const [name,setName] = useState(reportTitle(type));
  const [file,setFile] = useState(format);
  const [tomorrow,setTomorrow] = useState(guest);
  const [manifest,setManifest] = useState(initialManifest);
  const [paused,setPaused] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const whatsapp = channel === 'WHATSAPP';
  const available = whatsapp ? delivery.whatsappAvailable && !!delivery.staff.find(s => s.id === staffId)?.connected : delivery.deliveryAvailable;
  const dailyGuest = guest && frequency === 'DAILY';
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const schedule = await api.request<Schedule>('/vendor/report-schedules', { method:'POST', body:JSON.stringify({
        reportType:type, reportName:name.trim(), frequency, weekday, runTime, channel, format:whatsapp ? 'PDF' : file,
        coverage:dailyGuest && tomorrow ? 'NEXT_DAY' : 'PREVIOUS', paused:paused || !available,
        ...(whatsapp ? { staffId } : { recipient:recipient.trim() }), ...(guest ? manifest : {})
      }) });
      saved(schedule);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <ReportDialog title={'Schedule · ' + reportTitle(type)} close={close} busy={busy}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }}>
      <fieldset disabled={busy}>
        <label>Report name<input required maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>
        <div className="rp-fields">
          <label>Frequency<select value={frequency} onChange={e => setFrequency(e.target.value)}>
            <option value="DAILY">Daily</option><option value="WEEKLY">Weekly</option><option value="MONTHLY">Monthly</option>
          </select></label>
          {frequency === 'WEEKLY' && <label>Weekday<select value={weekday} onChange={e => setWeekday(e.target.value)}>
            {weekdays.map(day => <option key={day} value={day.slice(0,3)}>{day}</option>)}</select></label>}
          {dailyGuest && <label>Activity dates<select value={tomorrow ? 'NEXT_DAY' : 'PREVIOUS'} onChange={e => setTomorrow(e.target.value === 'NEXT_DAY')}>
            <option value="NEXT_DAY">Next day</option><option value="PREVIOUS">Previous day</option></select></label>}
          <TimePicker label="Send time (IST)" required value={runTime} onChange={setTime} />
        </div>
        {guest && <ManifestFields value={manifest} update={setManifest} />}
        <div className="rp-fields">
          {guest && <label>Delivery<select value={channel} onChange={e => setChannel(e.target.value)}><option value="EMAIL">Email</option><option value="WHATSAPP">WhatsApp</option></select></label>}
          {whatsapp ? <label>File format<input value="PDF" readOnly /></label> : <label>File format<Formats format={file} setFormat={setFile} /></label>}
        </div>
        {whatsapp ? <label>Check-in team member<select required value={staffId} onChange={e => setStaffId(e.target.value)}>
          <option value="">Select a team member</option>{delivery.staff.map(s => <option key={s.id} value={s.id}>{s.fullName}{s.connected ? '' : ' · Not connected'}</option>)}
        </select></label> : <label>Send to<input type="email" required placeholder="Email address" value={recipient} onChange={e => setRecipient(e.target.value)} /></label>}
        <p>{frequency === 'MONTHLY' ? 'Runs on the first day of each month. ' : ''}{type === 'PRODUCTS' ? 'Includes the full product catalogue.' :
          dailyGuest && tomorrow ? 'Includes the following day’s guests.' : 'Includes the previous ' + (frequency === 'MONTHLY' ? 'calendar month.' : frequency === 'WEEKLY' ? 'seven complete days.' : 'calendar day.')}</p>
        {!available ? <div className="rp-warn" role="status">{whatsapp ? 'WhatsApp requires a connected staff number and an approved template.' : 'Scheduled email delivery is disabled here.'} Save paused and preview the file without sending it.</div>
          : <label className="rp-check"><input type="checkbox" checked={paused} onChange={e => setPaused(e.target.checked)} />Start paused</label>}
        {error && <ErrorBox error={error} />}
        <div className="rp-actions"><button className="btn primary" disabled={!name.trim()}>{busy ? 'Saving…' : paused || !available ? 'Save paused' : 'Schedule report'}</button>
          <button type="button" className="btn" onClick={close}>Cancel</button></div>
      </fieldset>
    </form>
  </ReportDialog>;
}
