import { SharedDatePicker } from '../components/SharedDatePicker';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox, Field, Loading, Panel } from '../components/Ui';

const path = '/admin/finance/reconciliation';
const sources = {
  GATEWAY: { title: 'Payment gateway settlements vs bookings',
    help: 'Use each gateway payment ID and its gross captured amount before fees or refunds. Group website payments by booking confirmation month in India. Voya excludes test and simulated bookings.' },
  MMT: { title: 'MMT invoice vs bookings',
    help: 'Use Voya booking codes and gross booking values for confirmed or completed MakeMyTrip bookings in the selected service month. Voya excludes test and simulated bookings.' },
  WALLET: { title: 'Agent wallet ledger vs bank',
    help: 'Use bank transaction references and INR amounts for deposits credited to agent wallets in the selected month. Include UPI, NEFT, IMPS, bank transfers and cheques.' },
} as const;
type Source = keyof typeof sources;
type Line = { reference: string; amount: string; currency: string };
type Summary = { id: string; source: Source; period: string; statementRows: number; voyaRows: number; matchedRows: number; differenceCount: number; createdAt: string };
type Difference = {
  reference: string | null; records: string[]; type: keyof typeof differences;
  statement: Array<Omit<Line, 'reference'>>; voya: Array<Omit<Line, 'reference'>>;
  statementCount: number; voyaCount: number; bookingDifference?: Omit<Line, 'reference'>;
};
type Comparison = Summary & { differences: Difference[] };
const differences = {
  ONLY_STATEMENT: 'Missing in Voya', ONLY_VOYA: 'Missing from statement', AMOUNT: 'Amount differs',
  CURRENCY: 'Currency differs', DUPLICATE: 'Duplicate reference', NO_REFERENCE: 'Voya reference missing',
  INTERNAL: 'Gateway and booking amounts or currencies differ',
};
const fieldNames = ['reference', 'amount', 'currency'];
const validPeriod = /^\d{4}-(0[1-9]|1[0-2])$/;
const pageSize = 50;

function previousMonth() {
  const date = new Date(Date.now() + 330 * 60_000);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
}

async function statementRows(file: File) {
  if (!file.name.toLowerCase().endsWith('.csv') || file.size > 1_500_000)
    throw new Error('Choose a CSV file no larger than 1.5 MB.');
  const xlsx = await import('xlsx');
  const workbook = xlsx.read(await file.text(), { type: 'string', raw: true, sheetRows: 10_002 });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const [header, ...data] = sheet ? xlsx.utils.sheet_to_json<string[]>(sheet, { header: 1, blankrows: false, raw: true, defval: '' }) : [];
  if (!header || header.length !== fieldNames.length || fieldNames.some((field, index) => String(header[index]).trim().toLowerCase() !== field))
    throw new Error('Use the CSV template with reference, amount and currency as the three columns.');
  if (data.length > 10_000) throw new Error('The statement exceeds 10,000 rows.');
  return data.map((row, index) => {
    if (row.length !== 3 || row.some(cell => !String(cell).trim()))
      throw new Error(`Complete all three columns in row ${index + 2}.`);
    const [reference, amount, currency] = row.map(cell => String(cell).trim());
    return { reference, amount, currency };
  });
}

function amounts(lines: Array<Omit<Line, 'reference'>>, total = lines.length) {
  const values = lines.map(({ amount, currency }) => amount + ' ' + currency);
  if (total > lines.length) values.push(`+${total - lines.length} more`);
  return values.join(' · ') || '—';
}

export default function AdminStatementReconciliation() {
  const [period, setPeriod] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('month') ?? '';
    return validPeriod.test(requested) ? requested : previousMonth();
  });
  const [summaries, setSummaries] = useState<Summary[]>([]);
  const [source, setSource] = useState<Source>();
  const [file, setFile] = useState<File>();
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState<Comparison>();
  const [offset, setOffset] = useState(0);
  const attempt = useRef<string>(null);
  const linkedSource = useRef(new URLSearchParams(window.location.search).get('source'));

  useEffect(() => {
    let active = true;
    setSummaries([]);
    setReading(true);
    setReadError('');
    api.request<Summary[]>(path + '?' + new URLSearchParams({ period }))
      .then(async rows => {
        if (!active) return;
        setSummaries(rows);
        const linked = rows.find(row => row.source === linkedSource.current && row.differenceCount > 0);
        if (linked) {
          const result = await api.request<Comparison>(path + '/' + encodeURIComponent(linked.id));
          if (active) setCurrent(result);
        }
        if (active) linkedSource.current = null;
      })
      .catch(cause => { if (active) setReadError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (active) setReading(false); });
    return () => { active = false; };
  }, [period]);

  function choose(next?: Source) {
    setSource(next);
    setFile(undefined);
    setError('');
    attempt.current = null;
  }

  async function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !source || busy || reading) return;
    setBusy(true);
    setError('');
    try {
      const rows = await statementRows(file);
      attempt.current ??= crypto.randomUUID();
      const result = await api.request<Summary>(path, {
        method: 'POST', body: JSON.stringify({ source, period, requestId: attempt.current, rows }),
      });
      setSummaries(previous => [...previous.filter(row => row.source !== result.source), result]);
      setCurrent(undefined);
      choose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function openDetails(id: string, start = 0) {
    setBusy(true);
    setError('');
    try {
      const result = await api.request<Comparison>(`${path}/${encodeURIComponent(id)}?offset=${start}`);
      setCurrent(result);
      setOffset(start);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return <Panel title="Reconciliation checks" className="statement-checks">
    <Field label="Statement month"><SharedDatePicker ariaLabel="Statement month" placeholder="Statement month" monthOnly required value={period} disabled={busy}
      onChange={nextDate => {
        if (!validPeriod.test(nextDate)) return;
        setPeriod(nextDate);
        setCurrent(undefined);
        choose();
      }} /></Field>
    {error && <ErrorBox error={error} />}
    {reading ? <Loading text="Loading statement checks…" /> : readError ? <ErrorBox error={readError} /> : <div className="table-wrap"><table aria-label="Statement checks">
      <thead><tr><th>Comparison</th><th>Status</th><th>Rows compared</th><th>Actions</th></tr></thead>
      <tbody>{(Object.keys(sources) as Source[]).map(key => {
        const result = summaries.find(row => row.source === key);
        const status = result?.differenceCount ? `${result.differenceCount} ${result.differenceCount === 1 ? 'difference' : 'differences'}`
          : result?.matchedRows ? 'Matched' : result ? 'No transactions' : 'Awaiting statement';
        return <tr key={key}>
          <td><strong>{sources[key].title}</strong></td>
          <td><span className={'badge ' + (result?.differenceCount ? 'statement-attention' : result?.matchedRows ? 'statement-matched' : '')}>{status}</span>
            {result && <small>{new Date(result.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</small>}</td>
          <td>{result ? `${result.statementRows} statement · ${result.voyaRows} Voya` : '—'}</td>
          <td><div className="row-actions">
            <button className="btn small" type="button" onClick={() => choose(source === key ? undefined : key)} aria-expanded={source === key} disabled={busy}>
              {source === key ? 'Close upload' : 'Compare CSV'}<span className="sr-only"> · {sources[key].title}</span>
            </button>
            {!!result?.differenceCount && <button className="btn small" type="button" onClick={() => void openDetails(result.id)} disabled={busy}>
              Review differences<span className="sr-only"> · {sources[key].title}</span>
            </button>}
          </div></td>
        </tr>;
      })}</tbody>
    </table></div>}
    {source && <form key={source} onSubmit={event => void compare(event)} className="overview-card">
      <h4>{sources[source].title}</h4>
      <p>{sources[source].help}</p>
      <a href="data:text/csv;charset=utf-8,reference%2Camount%2Ccurrency%0A" download="voya-statement-template.csv">Download CSV template</a>
      <Field label="Statement CSV"><input type="file" accept=".csv,text/csv" required disabled={busy}
        onChange={event => { setFile(event.target.files?.[0]); attempt.current = null; }} /></Field>
      <button className="btn primary" type="submit" disabled={!file || busy}>{busy ? 'Comparing…' : 'Compare statement'}</button>
    </form>}
    {current && <section aria-label="Statement differences" className="overview-card">
      <div className="row-actions"><h4>{sources[current.source].title} · {current.period}</h4>
        <button className="btn small" type="button" onClick={() => setCurrent(undefined)} disabled={busy}>Close differences</button></div>
      <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Voya record</th><th>Difference</th><th>Statement amount</th><th>Voya amount</th></tr></thead>
        <tbody>{current.differences.map((row, index) => <tr key={row.reference ?? (offset + index)}>
          <td className="mono">{row.reference || '—'}</td>
          <td>{row.records.join(' · ') || '—'}</td><td>{differences[row.type]}</td>
          <td>{amounts(row.statement, row.statementCount)}</td>
          <td>{amounts(row.voya, row.voyaCount)}{row.bookingDifference && <small> · Booking {amounts([row.bookingDifference])}</small>}</td>
        </tr>)}</tbody></table></div>
      {current.differenceCount > pageSize && <div className="row-actions"><small>{offset + 1}–{offset + current.differences.length} of {current.differenceCount}</small>
        <button className="btn small" type="button" disabled={busy || offset === 0}
          onClick={() => void openDetails(current.id, offset - pageSize)}>Previous</button>
        <button className="btn small" type="button" disabled={busy || offset + pageSize >= current.differenceCount}
          onClick={() => void openDetails(current.id, offset + pageSize)}>Next</button></div>}
    </section>}
  </Panel>;
}
