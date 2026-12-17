import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, shortDate } from '../components/Ui';
import { Formats, ManifestFields, ReportDates, ReportDialog, ScheduleDialog } from './ReportDialog';
import { formatLabel, initialManifest, period, prettyRun, reports, reportTitle, titleCase, weekdays,
  type Access, type Delivery, type Export, type Schedule } from './reportModel';
import './partnerReports.css';

const emptyDelivery: Delivery = { items:[], deliveryAvailable:false, whatsappAvailable:false, staff:[] };
const preparing = (r:Export) => ['PENDING','PROCESSING'].includes(r.status);
const rangeLabel = (r:Export) => r.type === 'PRODUCTS' ? 'All products' : r.fromDate && r.toDate
  ? [r.fromDate.slice(0,10), r.toDate.slice(0,10)].filter((s,i,a) => a.indexOf(s) === i).join(' – ') + (r.slot ? ' · ' + r.slot : '') : '';
const anchorFor = (type:string) => type === 'COMMISSION_INVOICES' ? 'commission-invoices' : type === 'TDS_TCS_CERTIFICATES' ? 'tax-certificates' : undefined;
const rowsLabel = (r:Export) => r.rowCount == null ? '' : ' · ' + r.rowCount + (r.rowCount === 1 ? ' row' : ' rows');

export function PartnerReportsPage({ readOnly = false }: { readOnly?:boolean }) {
  const [access,setAccess] = useState<Access>();
  const [history,setHistory] = useState<Export[]>([]);
  const [delivery,setDelivery] = useState<Delivery>(emptyDelivery);
  const [range,setRange] = useState('THIS_MONTH');
  const [dates,setDates] = useState(() => period('THIS_MONTH'));
  const [format,setFormat] = useState('XLSX');
  const [manifest,setManifest] = useState(initialManifest);
  const [guest,setGuest] = useState(false);
  const [scheduling,setScheduling] = useState('');
  const [removing,setRemoving] = useState<Schedule>();
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [pending,setPending] = useState('');
  const alive = useRef(false);
  const allowed = (list:Export[], rights:Access) => list.filter(r => rights.allowedTypes.includes(r.type));
  const invalid = !dates.from || !dates.to || dates.from > dates.to;
  const canSchedule = access?.canSchedule && !readOnly;
  useEffect(() => {
    alive.current = true;
    let current = true;
    async function load() {
      const rights = await api.request<Access>('/vendor/report-capabilities');
      const [exports,schedules] = await Promise.all([api.request<Export[]>('/vendor/reports'),
        rights.canSchedule ? api.request<Delivery>('/vendor/report-schedules') : emptyDelivery]);
      if (!current) return;
      setAccess(rights);
      setHistory(allowed(exports,rights));
      setDelivery({ ...emptyDelivery, ...schedules });
    }
    void load().catch(e => { if (current) setError(e.message); });
    return () => { current = false; alive.current = false; };
  }, []);
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (access && ['tax-certificates','commission-invoices'].includes(id)) {
      const card = document.getElementById(id);
      card?.scrollIntoView?.({ block:'start' });
      card?.focus({ preventScroll:true });
    }
  }, [access]);

  async function download(r:Export, preview = false) {
    try {
      const blob = await api.blob(r.downloadUrl.replace(/^\/api/, ''));
      if (!alive.current) return;
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = r.type.toLowerCase().replaceAll('_','-') + '-' + r.id.slice(0,8) + '.' + r.format.toLowerCase();
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice((preview ? 'Preview downloaded · ' : 'Download started · ') + reportTitle(r.type) + ' · ' + formatLabel(r.format) + rowsLabel(r) +
        (rangeLabel(r) ? ' · ' + rangeLabel(r) : '') + (preview ? ' · No message sent.' : ''));
    } catch (e) { setError((e as Error).message); }
  }
  const previewing = busy.startsWith('preview-');
  useEffect(() => {
    if (!access || (!pending && !history.some(preparing))) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const result = allowed(await api.request<Export[]>('/vendor/reports'),access);
        if (cancelled) return;
        setHistory(result);
        const job = result.find(r => r.id === pending);
        if (pending && (!job || !preparing(job))) {
          setPending('');
          setNotice('');
          if (job?.status === 'READY') await download(job,previewing);
          else setError(job?.error || 'Check download history for this export.');
          setBusy('');
        }
      } catch (e) {
        if (!cancelled) { setPending(''); setNotice(''); setBusy(''); setError((e as Error).message); }
      }
    }, 1300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [history,access,pending,previewing]);

  async function generate(type:string, schedule?:Schedule) {
    if (busy || readOnly || !access?.allowedTypes.includes(type)) return;
    setError('');
    setBusy(schedule ? 'preview-' + schedule.id : type);
    setGuest(false);
    setNotice('Preparing ' + reportTitle(type) + '… Your download will start automatically.');
    try {
      const r = schedule
        ? await api.request<Export>('/vendor/report-schedules/' + schedule.id + '/preview', { method:'POST' })
        : await api.request<Export>('/vendor/reports', { method:'POST', body:JSON.stringify({
          type, format, ...(type === 'PRODUCTS' ? {} : dates), ...(type === 'GUEST_MANIFEST' ? manifest : {})
        }) });
      if (!alive.current) return;
      setHistory(old => [r, ...old.filter(row => row.id !== r.id)].slice(0,20));
      if (preparing(r)) { setPending(r.id); return; }
      if (r.status !== 'READY') throw new Error(r.error || 'Export failed.');
      await download(r,!!schedule);
    } catch (e) { setError((e as Error).message); setNotice(''); }
    setBusy('');
  }
  async function refreshSchedules(message:string) {
    setNotice(message);
    setError('');
    try { setDelivery(await api.request<Delivery>('/vendor/report-schedules')); }
    catch (e) { setError((e as Error).message); }
  }
  async function manage(s:Schedule, remove = false) {
    if (!canSchedule || busy) return;
    setBusy(s.id);
    setRemoving(undefined);
    const status = s.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    try {
      await api.request('/vendor/report-schedules/' + s.id, remove ? { method:'DELETE' } : { method:'PATCH', body:JSON.stringify({ status }) });
      await refreshSchedules(s.reportName + (remove ? ' schedule removed.' : status === 'ACTIVE' ? ' resumed.' : ' paused.'));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }
  function setDatesFromInputs(from:string,to:string) { setDates({ from,to }); setRange('CUSTOM'); }
  function cards(start:number,end:number) {
    return reports.slice(start,end).filter(([type]) => access?.allowedTypes.includes(type)).map(([type,title,hint]) =>
      <article className="rp-box rp-card" id={anchorFor(type)} tabIndex={-1} key={type}>
        <h3>{title}</h3><p>{hint}</p>
        <div className="rp-actions">
          <button type="button" className="btn" aria-label={'Download ' + title}
            disabled={!!busy || readOnly || (invalid && type !== 'PRODUCTS')}
            onClick={() => type === 'GUEST_MANIFEST' ? setGuest(true) : void generate(type)}>
            {busy === type ? 'Preparing…' : 'Download'}
          </button>
          {canSchedule && <button type="button" className="btn" aria-label={'Schedule ' + title} disabled={!!busy} onClick={() => setScheduling(type)}>Schedule</button>}
        </div>
      </article>);
  }
  const extras = cards(8,reports.length);
  return <div className="rp">
    <header className="partner-page-header"><div><h1>Reports</h1>
      <p>Download a report for a date range or schedule regular delivery.</p></div></header>
    {readOnly && <div className="alert info" role="status">Admin support sessions are read-only. Existing files are available in download history.</div>}
    {error && <ErrorBox error={error} />}
    {!access && !error && <Loading text="Loading reports…" />}
    {access && <>
      <div className="rp-filters">
        <select aria-label="Date range" value={range} onChange={e => { setRange(e.target.value); if (e.target.value !== 'CUSTOM') setDates(period(e.target.value)); setNotice(''); }}>
          <option value="THIS_MONTH">This month</option><option value="LAST_7_DAYS">Last 7 days</option>
          <option value="LAST_MONTH">Last month</option><option value="LAST_3_MONTHS">Last 3 months</option>
          <option value="FY_TO_DATE">Financial year to date</option><option value="CUSTOM">Custom dates</option>
        </select>
        {range === 'CUSTOM' && <ReportDates {...dates} change={setDatesFromInputs} />}
        <Formats format={format} setFormat={setFormat} />
        {invalid && <span role="alert">Choose a valid start and end date.</span>}
      </div>
      {notice && <div className="rp-notice" role="status">{notice}</div>}
      <section className="rp-grid" aria-label="Reports">{cards(0,8)}</section>
      {access.canSchedule && <section className="rp-box rp-scheduled">
        <div className="rp-line"><h2>Scheduled</h2><small>All times in IST</small></div>
        {!delivery.deliveryAvailable && <p className="rp-warn">Scheduled email delivery is disabled here. New email schedules will be saved paused.</p>}
        {delivery.items.length ? <div className="rp-table"><table><thead><tr><th>Report</th><th>Frequency</th><th>Send to</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{delivery.items.map(s => <tr key={s.id}>
            <td><b>{s.reportName}</b><small>{reportTitle(s.reportType)} · {formatLabel(s.format)}{s.slot && ' · ' + s.slot}</small></td>
            <td>{titleCase(s.frequency)}{s.frequency === 'WEEKLY' ? ', ' + weekdays.find(d => d.startsWith(s.weekday)) : s.frequency === 'MONTHLY' ? ', day 1' : ''} · {s.runTime}
              <small>{s.coverage === 'NEXT_DAY' ? 'Next day' : s.coverage === 'TODAY' ? 'Same day' : s.reportType === 'PRODUCTS' ? 'Full catalogue' : s.frequency === 'DAILY' ? 'Previous day' : s.frequency === 'WEEKLY' ? 'Previous 7 days' : 'Previous month'}
                {s.nextRun && (s.status === 'ACTIVE' ? ' · Next ' : ' · Preview for run on ') + prettyRun(s.nextRun)}</small></td>
            <td>{s.recipient}<small>{s.channel === 'WHATSAPP' ? 'WhatsApp' : 'Email'}</small></td>
            <td><Badge value={s.status} />{!s.available && <small>Delivery unavailable</small>}</td>
            <td><div className="rp-actions">
              {canSchedule && <>
                <button type="button" className="btn" disabled={!!busy} onClick={() => void generate(s.reportType,s)}>{busy === 'preview-' + s.id ? 'Preparing…' : 'Preview'}</button>
                {s.teamKey ? <small>Managed in Team &amp; settings</small> : <><button type="button" className="btn" disabled={!!busy || (s.status !== 'ACTIVE' && !s.available)} onClick={() => void manage(s)}>{s.status === 'ACTIVE' ? 'Pause' : 'Resume'}</button>
                <button type="button" className="btn" disabled={!!busy} onClick={() => setRemoving(s)}>Remove</button></>}
              </>}
            </div></td>
          </tr>)}</tbody></table></div> : <p>No scheduled reports yet. Choose Schedule on a report to get started.</p>}
      </section>}
      {!!extras.length && <details className="rp-box"><summary>More reports</summary><section className="rp-grid">{extras}</section></details>}
      <details className="rp-box"><summary>Download history ({history.length})</summary>
        {history.length ? <div className="rp-table"><table><thead><tr><th>Report</th><th>Period</th><th>Created</th><th>Status</th><th>File</th></tr></thead>
          <tbody>{history.map(r => <tr key={r.id}><td>{reportTitle(r.type)}<small>{formatLabel(r.format)}{rowsLabel(r)}</small></td>
            <td>{rangeLabel(r)}</td><td>{shortDate(r.createdAt)}</td><td><Badge value={r.status} />{r.error && <small>{r.error}</small>}</td>
            <td><button type="button" className="btn" disabled={r.status !== 'READY'} onClick={() => void download(r)}>{preparing(r) ? 'Preparing…' : r.status === 'READY' ? 'Download' : 'Unavailable'}</button></td>
          </tr>)}</tbody></table></div> : <p>No generated reports yet.</p>}
      </details>
    </>}
    {guest && <ReportDialog title="Download guest list" close={() => setGuest(false)} busy={!!busy}>
      <div className="rp-fields"><ReportDates {...dates} change={setDatesFromInputs} /></div>
      <ManifestFields value={manifest} update={setManifest} />
      <p>Confirmed guests and completed visits are included. Select the same date twice for one day.</p>
      <div className="rp-actions"><button className="btn primary" disabled={invalid || !!busy} onClick={() => void generate('GUEST_MANIFEST')}>Download {formatLabel(format)}</button>
        <button className="btn" onClick={() => setGuest(false)}>Cancel</button></div>
    </ReportDialog>}
    {scheduling && canSchedule && <ScheduleDialog type={scheduling} delivery={delivery} format={format} close={() => setScheduling('')}
      saved={s => { setScheduling(''); void refreshSchedules(s.reportName + (s.status === 'ACTIVE' ? ' scheduled.' : ' saved paused. Preview downloads a file without sending it.')); }} />}
    {removing && <ReportDialog title="Remove schedule?" busy={!!busy} close={() => setRemoving(undefined)}>
      <p>Stop future deliveries of {removing.reportName} to {removing.recipient}? Existing files will remain in your history.</p>
      <div className="rp-actions"><button className="btn primary" onClick={() => void manage(removing,true)}>Remove schedule</button>
        <button className="btn" onClick={() => setRemoving(undefined)}>Cancel</button></div>
    </ReportDialog>}
  </div>;
}
