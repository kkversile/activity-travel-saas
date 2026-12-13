import { SharedDatePicker } from './SharedDatePicker';
import { useEffect, useState } from 'react';
import { csvCell } from '../../../activity-saas-backend/src/common/csv';
import { api } from '../api';
import { money } from './Ui';

type Cell = string | number | null;
type Report = { columns: string[]; rows: Cell[][] };
type Invoice = { invoiceNumber: string; issuedAt?: string | null; currency: string; gstOnCommissionAmount: string | number; commissionSubtotal: string | number; totalAmount: string | number; vendorLegalName: string };

export function downloadFinanceCsv(filename: string, rows: Cell[][]) {
  const csv = rows.map(row => row.map(value => csvCell(value)).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function total(rows: Array<{ currency: string; amount: Cell }>) {
  const sums = new Map<string, number>();
  let missing = 0;
  for (const { currency, amount } of rows) {
    if (amount == null || amount === '' || !Number.isFinite(Number(amount))) { missing++; continue; }
    sums.set(currency, (sums.get(currency) ?? 0) + Number(amount));
  }
  const recorded = [...sums].map(([currency, amount]) => money(amount, currency)).join(' · ');
  return [recorded, missing ? `${missing} amounts unavailable` : ''].filter(Boolean).join(' · ') || 'No records';
}

export default function FinanceTaxReports() {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [report, setReport] = useState<Report | null>(null);
  const [issued, setIssued] = useState<Invoice[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError(''); setReport(null); setIssued(null);
    if (!/^\d{4}-(0[1-9]|1[012])$/.test(month)) return;
    const [year, index] = month.split('-').map(Number);
    const to = new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
    Promise.all([
      api.request<Report>(`/admin/reports/tax?from=${month}-01&to=${to}`),
      api.request<Invoice[]>(`/admin/finance/issued-invoices?month=${month}`),
    ]).then(([data, issuedRows]) => {
      if (!Array.isArray(data?.rows) || !['Booking', 'Currency', 'TDS 194-O', 'GST TCS'].every(col => data.columns?.includes(col))) throw new Error('Tax report unavailable.');
      if (!Array.isArray(issuedRows)) throw new Error('Invoice report unavailable.');
      if (active) { setReport(data); setIssued(issuedRows); }
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Tax report unavailable.'); });
    return () => { active = false; };
  }, [month, retry]);
  const pending = error ? 'Unavailable' : month ? 'Loading…' : 'Select a month';
  return <section aria-label="Monthly finance reports">
    <label>Report month <SharedDatePicker placeholder="Report month" clearable aria-label="Report month" monthOnly value={month} onChange={nextDate => setMonth(nextDate)} /></label>
    {error && <p role="alert">{error} <button className="btn small" onClick={() => setRetry(n => n + 1)}>Retry tax report</button></p>}
    <div className="finance-tax-cards">
      <div className="overview-card"><h3>Commission invoices</h3><p>{issued ? `${issued.length} issued · GST ${total(issued.map(i => ({ currency: i.currency, amount: i.gstOnCommissionAmount })))}` : pending}</p>
        <button className="btn small" disabled={!issued} onClick={() => downloadFinanceCsv(`commission-invoices-${month}.csv`, [
          ['Invoice', 'Issued at', 'Vendor', 'Currency', 'Commission', 'GST', 'Total'],
          ...(issued ?? []).map(i => [i.invoiceNumber, i.issuedAt!, i.vendorLegalName, i.currency, i.commissionSubtotal, i.gstOnCommissionAmount, i.totalAmount]),
        ])}>Download invoices</button></div>
      {['TDS 194-O', 'GST TCS'].map(name => {
        const index = (column: string) => report?.columns.indexOf(column) ?? -1;
        const values = report?.rows.map(row => [row[index('Booking')], row[index('Currency')], row[index(name)]]) ?? [];
        return <div className="overview-card" key={name}><h3>{name}</h3><p>{report ? total(values.map(row => ({ currency: String(row[1]), amount: row[2] }))) : pending}</p>
          <button className="btn small" disabled={!report} onClick={() => downloadFinanceCsv(`${name.replaceAll(' ', '-')}-${month}.csv`, [['Booking', 'Currency', name], ...values])}>Download {name}</button></div>;
      })}
    </div>
  </section>;
}
