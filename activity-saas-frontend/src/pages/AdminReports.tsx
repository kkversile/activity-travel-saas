import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from '../components/Ui';

type Report = { id: string; name: string; description: string };
type ExportData = { columns: string[]; rows: Array<Array<string | number | null>> };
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
  const range = period === 'Custom' ? custom : dates(period);
  useEffect(() => {
    let active = true;
    api.request<Report[]>('/admin/reports').then(rows => { if (active) setReports(rows); })
      .catch(e => { if (active) { setReports([]); setError(e.message); } });
    return () => { active = false; };
  }, []);

  async function download(report: Report) {
    if (!range.from || !range.to || range.from > range.to) {
      setError('Select a start date on or before the end date.'); return;
    }
    setBusy(report.id); setError(''); setMessage('');
    try {
      const params = new URLSearchParams(range);
      const data = await api.request<ExportData>(`/admin/reports/${report.id}?${params}`);
      const XLSX = await import('xlsx');
      const safeCell = (value: string | number | null) =>
        format === 'csv' && typeof value === 'string' && /^\s*[=+@-]/.test(value) ? "'" + value : value;
      const sheet = XLSX.utils.aoa_to_sheet([data.columns, ...data.rows.map(row => row.map(safeCell))]);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, 'Report');
      const suffix = report.id === 'supply' ? iso(new Date()) : range.from + '_' + range.to;
      XLSX.writeFile(workbook, `voya-${report.id}-${suffix}.${format}`, { bookType: format === 'csv' ? 'csv' : 'xlsx' });
      setMessage(`${report.name} downloaded with ${data.rows.length} data rows.`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(''); }
  }

  return <section>
    <div className="admin-hero"><div><h2>Reports</h2><p className="muted">Download marketplace reports in Excel or CSV. Scheduled delivery is unavailable.</p></div></div>
    <div className="admin-report-controls">
      <select aria-label="Reporting period" value={period} onChange={e => setPeriod(e.target.value as Period)}>{periods.map(p => <option key={p}>{p}</option>)}</select>
      {period === 'Custom' && <><label>From <input type="date" value={custom.from} onChange={e => setCustom({ ...custom, from: e.target.value })} /></label>
        <label>To <input type="date" value={custom.to} onChange={e => setCustom({ ...custom, to: e.target.value })} /></label></>}
      <select aria-label="Download format" value={format} onChange={e => setFormat(e.target.value)}><option value="xlsx">Excel</option><option value="csv">CSV</option></select>
    </div>
    {error && <ErrorBox error={error} />}{message && <p role="status">{message}</p>}
    {!reports ? <Loading /> : <div className="admin-report-grid">{reports.map(report =>
      <article className="overview-card" key={report.id}><h3>{report.name}</h3><p className="muted">{report.description}</p>
        <button type="button" className="btn small" disabled={Boolean(busy)} aria-label={'Download '+report.name} onClick={() => void download(report)}>{busy === report.id ? 'Preparing…' : 'Download'}</button>
      </article>)}</div>}
    {reports?.length === 0 && !error && <p>No reports are available for your role.</p>}
  </section>;
}
