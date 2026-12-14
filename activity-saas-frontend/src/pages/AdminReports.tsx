import { SharedDatePicker } from '../components/SharedDatePicker';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from '../components/Ui';

type Report = { id: string; name: string; description: string };
type Schedule = { reportId: string; format: 'CSV' | 'XLSX'; enabled: boolean; nextRunAt: string; lastRunAt?: string; lastStatus?: string };
type ScheduleState = { deliveryAvailable: boolean; items: Schedule[] };
const scheduleTime = (value: string) => new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
}).format(new Date(value));
type ExportData = { columns: string[]; rows: Array<Array<string | number | null>>; asOf?: string; gapCount?: number };
type Period = 'Last 30 days' | 'This month' | 'Last month' | 'FY to date' | 'Custom';
const periods: Period[] = ['Last 30 days', 'This month', 'Last month', 'FY to date', 'Custom'];
const iso = (d: Date) => d.toISOString().slice(0, 10);

function dates(period: Period) {
  const today = new Date();
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const first = period === 'This month' ? Date.UTC(y, m, 1) : period === 'Last month' ? Date.UTC(y, m - 1, 1)
    : period === 'FY to date' ? Date.UTC(y - (m < 3 ? 1 : 0), 3, 1) : Date.UTC(y, m, today.getUTCDate() - 29);
  return { from: iso(new Date(first)), to: iso(period === 'Last month' ? new Date(Date.UTC(y, m, 0)) : today) };
}

export default function AdminReports() {
  const [reports, setReports] = useState<Report[]>();
  const [period, setPeriod] = useState<Period>('Last 30 days');
  const [custom, setCustom] = useState(() => dates('Last 30 days'));
  const [format, setFormat] = useState('xlsx');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [schedules, setSchedules] = useState<ScheduleState>();
  const [scheduleFor, setScheduleFor] = useState<Report>();
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const scheduleDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (scheduleFor && !scheduleDialog.current?.open) scheduleDialog.current?.showModal();
  }, [scheduleFor]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    let active = true;
    api.request<ScheduleState>('/admin/report-schedules').then(state => { if (active) setSchedules(state); })
      .catch(e => { if (active) setScheduleError(e instanceof Error ? e.message : String(e)); });
    return () => { active = false; };
  }, []);

  async function changeSchedule(report: Report, enable: boolean) {
    const path = '/admin/report-schedules/' + encodeURIComponent(report.id);
    setScheduleBusy(true); setScheduleError(''); setMessage('');
    try {
      if (enable) {
        const item = await api.request<Schedule>(path, { method: 'PUT', body: JSON.stringify({ format: format.toUpperCase() }) });
        setSchedules(current => current && { ...current, items: [...current.items.filter(row => row.reportId !== item.reportId), item] });
        setMessage(`${report.name} will be emailed weekly. Next delivery ${scheduleTime(item.nextRunAt)} IST.`);
      } else {
        await api.request(path + '/pause', { method: 'PATCH' });
        setSchedules(current => current && { ...current, items: current.items.map(row => row.reportId === report.id ? { ...row, enabled: false } : row) });
        setMessage(`Weekly delivery paused for ${report.name}.`);
      }
      setScheduleFor(undefined);
    } catch (e) {
      setScheduleError(e instanceof Error ? e.message : String(e));
    } finally { setScheduleBusy(false); }
  }

  const range = period === 'Custom' ? custom : dates(period);
  useEffect(() => {
    let active = true;
    api.request<Report[]>('/admin/reports').then(rows => { if (active) setReports(rows); })
      .catch(e => { if (active) { setReports([]); setError(e.message); } });
    return () => { active = false; };
  }, []);

  async function download(report: Report) {
    const currentCoverage = report.id === 'supply';
    if (!currentCoverage && (!range.from || !range.to || range.from > range.to)) {
      setError('Select a start date on or before the end date.'); return;
    }
    setBusy(report.id); setError(''); setMessage('');
    try {
      const params = currentCoverage ? '' : '?' + new URLSearchParams(range);
      const data = await api.request<ExportData>(`/admin/reports/${report.id}${params}`);
      const XLSX = await import('xlsx');
      const safeCell = (value: string | number | null) =>
        format === 'csv' && typeof value === 'string' && /^\s*[=+@-]/.test(value) ? "'" + value : value;
      const sheet = XLSX.utils.aoa_to_sheet([data.columns, ...data.rows.map(row => row.map(safeCell))]);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, 'Report');
      const suffix = currentCoverage ? data.asOf?.slice(0, 10) || iso(new Date()) : range.from + '_' + range.to;
      XLSX.writeFile(workbook, `voya-${report.id}-${suffix}.${format}`, { bookType: format === 'csv' ? 'csv' : 'xlsx' });
      if (currentCoverage && data.gapCount !== undefined) {
        const gap = data.gapCount === 1 ? 'gap' : 'gaps';
        setMessage(`${report.name} downloaded with ${data.gapCount} supply ${gap} across ${data.rows.length} city and category pairs.`);
      } else {
        const rows = data.rows.length === 1 ? 'row' : 'rows';
        setMessage(`${report.name} downloaded with ${data.rows.length} data ${rows}.`);
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(''); }
  }

  return <section className="admin-reports">
    <div className="admin-hero"><div><h2>Reports</h2><p className="muted">Download or schedule reports for marketplace activity. Booking totals exclude test data.</p></div></div>
    <div className="admin-report-controls">
      <select aria-label="Reporting period" value={period} onChange={e => setPeriod(e.target.value as Period)}>{periods.map(p => <option key={p}>{p}</option>)}</select>
      {period === 'Custom' && <><label>From <SharedDatePicker ariaLabel="From" placeholder="From" clearable value={custom.from} onChange={nextDate => setCustom({ ...custom, from: nextDate })} /></label>
        <label>To <SharedDatePicker ariaLabel="To" placeholder="To" clearable value={custom.to} onChange={nextDate => setCustom({ ...custom, to: nextDate })} /></label></>}
      <select aria-label="Download format" value={format} onChange={e => setFormat(e.target.value)}><option value="xlsx">Excel</option><option value="csv">CSV</option></select>
    </div>
    {error && <ErrorBox error={error} />}
    <div className="admin-report-announcement" role="status">{message && <p>{message}</p>}</div>
    {schedules && !schedules.deliveryAvailable && <p className="muted">Weekly email delivery is unavailable on this environment.</p>}
    {!scheduleFor && scheduleError && <ErrorBox error={scheduleError} />}
    {!reports ? <Loading /> : <div className="admin-report-grid">{reports.map(report => {
      const schedule = schedules?.items.find(row => row.reportId === report.id);
      return <article className="overview-card" key={report.id}><h3>{report.name}</h3><p className="muted">{report.description}</p>
        {schedule?.enabled && <small>Weekly · {schedule.format === 'CSV' ? 'CSV' : 'Excel'} · {scheduleTime(schedule.nextRunAt)} IST</small>}
        {schedule?.lastStatus === 'FAILED' && <small>Last weekly delivery failed.</small>}
        <div className="row-actions">
          <button type="button" className="btn small" disabled={Boolean(busy)} aria-label={'Download '+report.name} onClick={() => void download(report)}>{busy === report.id ? 'Preparing…' : 'Download'}</button>
          <button type="button" className="btn small" aria-label={(schedule?.enabled ? 'Pause ' : 'Schedule ') + report.name}
            disabled={scheduleBusy || (!schedule?.enabled && !schedules?.deliveryAvailable)}
            onClick={() => { setScheduleError(''); if (schedule?.enabled) void changeSchedule(report, false); else setScheduleFor(report); }}>
            {schedule?.enabled ? 'Pause' : 'Schedule'}
          </button>
        </div>
      </article>;
    })}</div>}
    {scheduleFor && <dialog ref={scheduleDialog} className="modal-card admin-report-schedule-dialog" aria-labelledby="admin-report-schedule-title"
      onCancel={event => { event.preventDefault(); if (!scheduleBusy) setScheduleFor(undefined); }}>
      <div className="modal-head"><h3 id="admin-report-schedule-title">Schedule {scheduleFor.name}</h3></div>
      <div className="modal-body"><p>Email a {format === 'csv' ? 'CSV' : 'spreadsheet'} to your Admin account every Monday at 9:00 am IST.
        {scheduleFor.id === 'supply' ? ' Each delivery shows live supply at the time it is sent.' : ' Each delivery covers the previous Monday through Sunday (UTC).'}</p>
        {scheduleError && <ErrorBox error={scheduleError} />}</div>
      <div className="modal-foot"><button className="btn" autoFocus disabled={scheduleBusy} onClick={() => setScheduleFor(undefined)}>Cancel</button>
        <button className="btn primary" disabled={scheduleBusy} onClick={() => void changeSchedule(scheduleFor, true)}>{scheduleBusy ? 'Saving…' : 'Schedule weekly email'}</button></div>
    </dialog>}
    {reports?.length === 0 && !error && <p>No reports are available for your role.</p>}
  </section>;
}
