import { SharedDatePicker } from '../components/SharedDatePicker';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { downloadCsv } from '../downloadCsv';
import { ErrorBox, Loading } from '../components/Ui';

type Report = { id: string; name: string; description: string };
type ScheduleFormat = 'CSV' | 'XLSX';
type DeliveryStatus = 'PREPARING' | 'SENDING' | 'SENT' | 'FAILED' | 'ACCESS_REVOKED' | 'CANCELLED' | 'UNCONFIRMED';
type Schedule = {
  reportId: string; format: ScheduleFormat; enabled: boolean; nextRunAt: string;
  lastRunAt?: string | null; lastStatus?: DeliveryStatus | null;
  lastAttachmentName?: string | null; lastEmailSubject?: string | null;
  lastRecipientEmail?: string | null;
  lastSmtpAcceptedAt?: string | null; lastMessageId?: string | null;
};
type ScheduleState = { deliveryAvailable: boolean; recipientEmail?: string; items: Schedule[] };
const scheduleTime = (value: string) => new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
}).format(new Date(value));
const deliveryLabels: Record<DeliveryStatus, string> = {
  PREPARING: 'Preparing attachment',
  SENDING: 'Sending',
  SENT: 'Accepted by the mail server',
  FAILED: 'Delivery failed',
  ACCESS_REVOKED: 'Schedule disabled because report access changed',
  CANCELLED: 'Stopped before sending',
  UNCONFIRMED: 'Mail server acceptance unconfirmed',
};
type ExportData = {
  columns: string[]; rows: Array<Array<string | number | null>>; asOf?: string; gapCount?: number;
  revenueCoverage?: { recorded: number; bookings: number };
};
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
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [schedules, setSchedules] = useState<ScheduleState>();
  const [scheduleFor, setScheduleFor] = useState<Report>();
  const [scheduleFormat, setScheduleFormat] = useState<ScheduleFormat>('XLSX');
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleReadError, setScheduleReadError] = useState('');
  const [refreshingSchedules, setRefreshingSchedules] = useState(true);
  const [scheduleReadVersion, setScheduleReadVersion] = useState(0);
  const scheduleDialog = useRef<HTMLDialogElement>(null);
  const selectedSchedule = schedules?.items.find(row => row.reportId === scheduleFor?.id);
  const editingSchedule = selectedSchedule?.enabled ? selectedSchedule : undefined;
  useEffect(() => {
    if (scheduleFor && !scheduleDialog.current?.open) scheduleDialog.current?.showModal();
  }, [scheduleFor]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 5000);
    return () => window.clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const request = new AbortController();
    api.request<ScheduleState>('/admin/report-schedules', { signal: request.signal })
      .then(state => { if (!request.signal.aborted) setSchedules(state); })
      .catch(e => { if (!request.signal.aborted) setScheduleReadError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!request.signal.aborted) setRefreshingSchedules(false); });
    return () => request.abort();
  }, [scheduleReadVersion]);

  function refreshDeliveryStatus() {
    setScheduleReadError('');
    setRefreshingSchedules(true);
    setScheduleReadVersion(version => version + 1);
  }

  async function changeSchedule(report: Report, enable: boolean) {
    if (scheduleBusy || refreshingSchedules) return;
    const path = '/admin/report-schedules/' + encodeURIComponent(report.id);
    setScheduleBusy(true); setScheduleError(''); setMessage('');
    try {
      if (enable) {
        const item = await api.request<Schedule>(path, { method: 'PUT', body: JSON.stringify({ format: scheduleFormat }) });
        setSchedules(current => current && { ...current, items: [...current.items.filter(row => row.reportId !== item.reportId), item] });
        const status = editingSchedule ? 'Weekly delivery updated for ' + report.name
          : selectedSchedule ? 'Weekly delivery resumed for ' + report.name : report.name + ' will be emailed weekly';
        setMessage(`${status}. Next delivery ${scheduleTime(item.nextRunAt)} IST.`);
      } else {
        await api.request(path + '/pause', { method: 'PATCH' });
        setSchedules(current => current && { ...current, items: current.items.map(row => row.reportId === report.id ? { ...row, enabled: false } : row) });
        refreshDeliveryStatus();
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
      const suffix = currentCoverage ? data.asOf?.slice(0, 10) || iso(new Date()) : range.from + '_' + range.to;
      const filename = `voya-${report.id}-${suffix}.${format}`;
      const rows = [data.columns, ...data.rows];
      if (format === 'csv') downloadCsv(filename, rows);
      else {
        const XLSX = await import('xlsx');
        const sheet = XLSX.utils.aoa_to_sheet(rows);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, sheet, 'Report');
        XLSX.writeFile(workbook, filename, { bookType: 'xlsx' });
      }
      if (currentCoverage && data.gapCount !== undefined) {
        const gap = data.gapCount === 1 ? 'gap' : 'gaps';
        setMessage(`${report.name} downloaded with ${data.gapCount} supply ${gap} across ${data.rows.length} city and category pairs.`);
      } else if (data.revenueCoverage?.bookings) {
        const { bookings, recorded } = data.revenueCoverage;
        const label = bookings === 1 ? 'booking' : 'bookings';
        setMessage(`${report.name} downloaded. Revenue was recorded for ${recorded.toLocaleString('en-IN')} of ${bookings.toLocaleString('en-IN')} ${label}.`);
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
      <select aria-label="Download format" value={format} onChange={e => setFormat(e.target.value as typeof format)}><option value="xlsx">Excel</option><option value="csv">CSV</option></select>
    </div>
    {error && <ErrorBox error={error} />}
    <div className="admin-report-announcement" role="status">{message && <p>{message}</p>}</div>
    {schedules && !schedules.deliveryAvailable && <p className="muted">Weekly email delivery is unavailable on this environment.</p>}
    {!scheduleFor && scheduleReadError && <div>
      <p className="alert error" role="alert">{scheduleReadError}</p>
      <button type="button" className="btn small" disabled={refreshingSchedules} onClick={refreshDeliveryStatus}>Retry delivery status</button>
    </div>}
    {!scheduleFor && scheduleError && <ErrorBox error={scheduleError} />}
    {!reports ? <Loading /> : <div className="admin-report-grid">{reports.map(report => {
      const schedule = schedules?.items.find(row => row.reportId === report.id);
      return <article className="overview-card" key={report.id}><h3>{report.name}</h3><p className="muted">{report.description}</p>
        {schedule?.enabled && <small>Weekly · {schedule.format === 'CSV' ? 'CSV' : 'Excel'} · {scheduleTime(schedule.nextRunAt)} IST</small>}
        {schedule && !schedule.enabled && <small>{schedule.lastStatus === 'ACCESS_REVOKED' ? 'Weekly delivery disabled.' : 'Weekly delivery paused.'}</small>}
        {schedule?.lastStatus === 'FAILED' && <small>Last weekly delivery failed.</small>}
        {schedule?.lastStatus === 'UNCONFIRMED' && <small>Last weekly delivery unconfirmed.</small>}
        <div className="row-actions">
          <button type="button" className="btn small" disabled={Boolean(busy)} aria-label={'Download '+report.name} onClick={() => void download(report)}>{busy === report.id ? 'Preparing…' : 'Download'}</button>
          <button type="button" className="btn small" aria-label={(schedule ? 'Manage schedule for ' : 'Schedule ') + report.name}
            disabled={scheduleBusy || refreshingSchedules || (!schedule && !schedules?.deliveryAvailable)}
            onClick={() => { setScheduleError(''); setScheduleFormat(schedule?.format ?? (format === 'csv' ? 'CSV' : 'XLSX')); setScheduleFor(report); }}>
            {schedule ? 'Manage schedule' : 'Schedule'}
          </button>
        </div>
      </article>;
    })}</div>}
    {scheduleFor && <dialog ref={scheduleDialog} className="modal-card admin-report-schedule-dialog" aria-labelledby="admin-report-schedule-title"
      onCancel={event => { event.preventDefault(); if (!scheduleBusy) setScheduleFor(undefined); }}>
      <div className="modal-head"><h3 id="admin-report-schedule-title">{selectedSchedule ? 'Manage schedule for' : 'Schedule'} {scheduleFor.name}</h3></div>
      <div className="modal-body"><p>Reports are emailed to your Admin account every Monday at 9:00 am IST.
        {scheduleFor.id === 'supply' ? ' Each delivery shows live supply at the time it is sent.' : ' Each delivery covers the previous Monday through Sunday (UTC).'}</p>
        {schedules?.recipientEmail && <dl className="platform-settings-facts" aria-label="Scheduled email destination">
          <div><dt>Send to</dt><dd>{schedules.recipientEmail}</dd></div>
        </dl>}
        {selectedSchedule && <div>
          {editingSchedule && <p>Next delivery {scheduleTime(editingSchedule.nextRunAt)} IST.</p>}
          <p><strong>Last delivery attempt</strong><br />
            {selectedSchedule.lastRunAt && <><time dateTime={selectedSchedule.lastRunAt}>
              {scheduleTime(selectedSchedule.lastRunAt)} IST</time>{' · '}</>}
            {selectedSchedule.lastStatus ? deliveryLabels[selectedSchedule.lastStatus]
              : selectedSchedule.lastRunAt ? 'No outcome recorded' : 'No delivery attempts yet'}
          </p>
          {selectedSchedule.lastAttachmentName && <dl className="platform-settings-facts" aria-label="Last attempt email details">
            {selectedSchedule.lastRecipientEmail && <div><dt>Recipient</dt><dd>{selectedSchedule.lastRecipientEmail}</dd></div>}
            <div><dt>Attachment</dt><dd>{selectedSchedule.lastAttachmentName}</dd></div>
            {selectedSchedule.lastEmailSubject && <div><dt>Email subject</dt><dd>{selectedSchedule.lastEmailSubject}</dd></div>}
            {selectedSchedule.lastSmtpAcceptedAt && <div><dt>Accepted at</dt><dd><time dateTime={selectedSchedule.lastSmtpAcceptedAt}>
              {scheduleTime(selectedSchedule.lastSmtpAcceptedAt)} IST</time></dd></div>}
            {selectedSchedule.lastMessageId && <div><dt>Message ID</dt><dd>{selectedSchedule.lastMessageId}</dd></div>}
          </dl>}
          <button type="button" className="btn small" disabled={refreshingSchedules || scheduleBusy} onClick={refreshDeliveryStatus}>
            {refreshingSchedules ? 'Checking delivery status…' : 'Refresh delivery status'}
          </button>
        </div>}
        <label>Attachment format
          <select value={scheduleFormat} disabled={scheduleBusy || refreshingSchedules || !schedules?.deliveryAvailable}
            onChange={e => setScheduleFormat(e.target.value as ScheduleFormat)}><option value="XLSX">Excel</option><option value="CSV">CSV</option></select>
        </label>
        {scheduleReadError && <p className="alert error" role="alert">{scheduleReadError}</p>}
        {scheduleError && <ErrorBox error={scheduleError} />}</div>
      <div className="modal-foot"><button className="btn" autoFocus disabled={scheduleBusy} onClick={() => setScheduleFor(undefined)}>Cancel</button>
        {editingSchedule && <button className="btn" disabled={scheduleBusy || refreshingSchedules} onClick={() => void changeSchedule(scheduleFor, false)}>Pause weekly email</button>}
        <button className="btn primary" disabled={scheduleBusy || refreshingSchedules || !schedules?.deliveryAvailable || editingSchedule?.format === scheduleFormat}
          onClick={() => void changeSchedule(scheduleFor, true)}>{editingSchedule ? 'Save attachment format' : selectedSchedule ? 'Resume weekly email' : 'Schedule weekly email'}</button></div>
    </dialog>}
    {reports?.length === 0 && !error && <p>No reports are available for your role.</p>}
  </section>;
}
