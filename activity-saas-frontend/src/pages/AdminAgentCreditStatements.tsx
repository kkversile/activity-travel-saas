import { SharedDatePicker } from '../components/SharedDatePicker';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { downloadFinanceCsv } from '../components/FinanceTaxReports';
import { Badge, ErrorBox, Field, Loading, Panel } from '../components/Ui';
import { creditStatementDate, money, type AgentCreditAccount } from './admin-agent-data';

type Agency = AgentCreditAccount & { id: string; name: string; agentProfile?: { legalBusinessName?: string | null } | null };
type Invoice = { reference: string; issuedOn: string; dueOn: string; amount: string; outstanding: string; paidOn?: string };
type Statement = {
  id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED'; reference: string; statementDate: string;
  priorBalance: string; proposedBalance: string; undatedBalance: string;
  submittedById: string; submittedBy: { fullName: string }; reviewedBy?: { fullName: string } | null; reviewReason?: string | null;
};
const columns = ['invoice_reference', 'issued_on', 'due_on', 'invoice_amount', 'amount_outstanding', 'paid_in_full_on'];
const statusLabels = { PENDING: 'Awaiting review', APPROVED: 'Approved', REJECTED: 'Rejected' };
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

async function readInvoices(file?: File) {
  if (!file || !file.name.toLowerCase().endsWith('.csv') || file.size > 250_000) {
    throw new Error('Choose an invoice CSV file no larger than 250 KB.');
  }
  const xlsx = await import('xlsx');
  const workbook = xlsx.read(await file.text(), { type: 'string', raw: true, sheetRows: 502 });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const [header, ...rows] = sheet ? xlsx.utils.sheet_to_json<string[]>(sheet, { header: 1, blankrows: false, raw: true, defval: '' }) : [];
  if (!header || header.length !== columns.length || columns.some((name, index) => String(header[index]).trim().toLowerCase() !== name)) {
    throw new Error('Use the six columns in the invoice CSV template.');
  }
  if (rows.length > 500) throw new Error('Use up to 500 invoices per statement.');
  return rows.map((row, index): Invoice => {
    const [reference, issuedOn, dueOn, amount, outstanding, paidOn] = columns.map((_, index) => String(row[index] ?? '').trim());
    if (row.length > columns.length || !reference || !issuedOn || !dueOn || !amount || !outstanding) {
      throw new Error(`Complete the required invoice fields in CSV row ${index + 2}.`);
    }
    return { reference, issuedOn, dueOn, amount, outstanding, ...(paidOn ? { paidOn } : {}) };
  });
}

export default function AdminAgentCreditStatements({ agencies, currentUserId, refreshAccounts, initialAgencyId = '' }: {
  agencies: Agency[]; currentUserId: string; refreshAccounts: () => Promise<void>; initialAgencyId?: string;
}) {
  const [agencyId, setAgencyId] = useState(initialAgencyId);
  const agency = agencies.find(item => item.id === agencyId);
  const pending = agencies.filter(item => item.creditStatementPending).length;
  return <Panel title="Agent credit statements">
    {pending > 0 && <p>{pending} {pending === 1 ? 'agency has a statement' : 'agencies have statements'} awaiting independent review.</p>}
    <Field label="Credit statement agency">
      <select value={agencyId} onChange={event => setAgencyId(event.target.value)}>
        <option value="">Choose an agency</option>
        {[...agencies].sort((a, b) => (a.agentProfile?.legalBusinessName || a.name).localeCompare(b.agentProfile?.legalBusinessName || b.name))
          .map(item => <option value={item.id} key={item.id}>
            {item.agentProfile?.legalBusinessName || item.name}{item.creditStatementPending ? ' · awaiting review' : ''}
          </option>)}
      </select>
    </Field>
    {agency && <AgencyStatements key={agency.id} agency={agency}
      initialStatementId={agency.id === initialAgencyId ? new URLSearchParams(window.location.search).get('creditStatement') : null}
      currentUserId={currentUserId} refreshAccounts={refreshAccounts} />}
  </Panel>;
}

function AgencyStatements({ agency, currentUserId, refreshAccounts, initialStatementId }: {
  agency: Agency; currentUserId: string; refreshAccounts: () => Promise<void>; initialStatementId: string | null;
}) {
  const path = `/admin/agents/${agency.id}/credit-statements`;
  const [rows, setRows] = useState<Statement[]>();
  const [review, setReview] = useState<Statement & { invoices: Invoice[] }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [reason, setReason] = useState('');
  const attempt = useRef<{ input: string; id: string } | undefined>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let live = true;
    api.request<Statement[]>(path).then(value => { if (live) setRows(value); })
      .catch(cause => { if (live) setError(errorText(cause)); });
    if (initialStatementId) {
      api.request<Statement & { invoices: Invoice[] }>(path + '/' + encodeURIComponent(initialStatementId)).then(value => {
        if (!live) return;
        setReview(value);
      }).catch(cause => { if (live) setError(errorText(cause)); });
    }
    return () => { live = false; };
  }, [path, initialStatementId]);

  useEffect(() => {
    const element = dialog.current;
    if (review && element && !element.open) element.showModal();
  }, [review]);

  async function refresh() {
    await Promise.all([api.request<Statement[]>(path).then(setRows), refreshAccounts()]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const file = form.get('invoices');
      const invoices = await readInvoices(file instanceof File ? file : undefined);
      const payload = {
        statementDate: form.get('statementDate'), reference: form.get('reference'), undatedBalance: form.get('undatedBalance'), invoices,
      };
      const input = JSON.stringify(payload);
      if (!attempt.current || attempt.current.input !== input) attempt.current = { input, id: crypto.randomUUID() };
      await api.request(path, { method: 'POST', body: JSON.stringify({ ...payload, requestId: attempt.current.id }) });
      attempt.current = undefined;
      setFormOpen(false);
      setNotice('Statement submitted for independent review.');
      await refresh();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function open(row: Statement) {
    setBusy(true);
    setError('');
    setReason('');
    try {
      setReview(await api.request<Statement & { invoices: Invoice[] }>(path + '/' + row.id));
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function decide(decision: 'APPROVED' | 'REJECTED') {
    if (!review) return;
    setBusy(true);
    setError('');
    try {
      await api.request(path + '/' + review.id + '/review', { method: 'POST', body: JSON.stringify({
        decision, ...(decision === 'REJECTED' ? { reason } : {}),
      }) });
      dialog.current?.close();
      setNotice(decision === 'APPROVED' ? 'Statement approved. Credit aging has been updated.' : 'Statement rejected.');
      await refresh();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  const pending = rows?.some(row => row.status === 'PENDING');
  const canReview = Boolean(review?.status === 'PENDING' && currentUserId && review.submittedById !== currentUserId);
  return <>
    {error && !dialog.current?.open && <ErrorBox error={error} />}
    {notice && <p role="status" className="alert success">{notice}</p>}
    {rows && !pending && <button className="btn small" type="button" aria-expanded={formOpen} onClick={() => setFormOpen(!formOpen)}>
      {formOpen ? 'Close statement form' : 'New credit statement'}
    </button>}
    {formOpen && !pending && <form className="form-grid three" onSubmit={event => void submit(event)}>
      <p className="muted">Upload all open INR invoices and invoices paid in the last 12 months from the verified agency statement. Use YYYY-MM-DD dates and fill in the full payment date for paid invoices. Enter any credit without an invoice due date separately.</p>
      <Field label="Statement date"><SharedDatePicker ariaLabel="Statement date" placeholder="Statement date" name="statementDate" required /></Field>
      <Field label="Source reference"><input name="reference" required maxLength={120} /></Field>
      <Field label="Balance without due dates (₹)"><input name="undatedBalance" type="number" min="0" step=".01" required
        defaultValue={Number(agency.creditAging?.undatedBalance ?? agency.agentCommercialProfile?.creditOutstanding) > 0 ? '' : '0'} /></Field>
      <Field label="Invoice CSV"><input name="invoices" type="file" accept=".csv,text/csv" required /></Field>
      <button className="btn small" type="button" onClick={() => downloadFinanceCsv('voya-agent-credit-statement.csv', [columns])}>Download invoice CSV template</button>
      <button className="btn primary" disabled={busy}>Submit statement for review</button>
    </form>}
    {!rows ? !error && <Loading /> : rows.length ? <div className="table-wrap"><table aria-label="Credit statement history">
      <thead><tr><th>As of</th><th>Source reference</th><th>Credit outstanding</th><th>Submitted by</th><th>Status</th><th /></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td>{creditStatementDate.format(new Date(row.statementDate))}</td><td>{row.reference}</td>
        <td>{money(row.proposedBalance)}</td><td>{row.submittedBy.fullName}</td>
        <td><Badge value={statusLabels[row.status]} />{row.reviewedBy && <small>{row.reviewedBy.fullName}</small>}</td>
        <td><button type="button" className="btn small" disabled={busy} onClick={() => void open(row)}>
          {row.status === 'PENDING' ? 'Review' : 'View'}
        </button></td>
      </tr>)}</tbody>
    </table></div> : <p>No credit statements recorded.</p>}
    <dialog ref={dialog} className="modal-card agent-credit-statement-dialog" aria-label="Review agent credit statement"
      onCancel={event => { if (busy) event.preventDefault(); }} onClose={() => { setReview(undefined); setError(''); }}>
      {review && <div className="modal-body">
        <h3>Agent credit statement</h3>
        <p>{review.reference} · {creditStatementDate.format(new Date(review.statementDate))} · {statusLabels[review.status]}</p>
        <p>Credit outstanding {money(review.priorBalance)} → {money(review.proposedBalance)}</p>
        {Number(review.undatedBalance) > 0 && <p>{money(review.undatedBalance)} without due dates</p>}
        {review.reviewReason && <p>{review.reviewReason}</p>}
        {error && <ErrorBox error={error} />}
        {review.invoices.length ? <div className="table-wrap" role="region" aria-label="Invoice rows" tabIndex={0}>
          <table aria-label="Statement invoices"><thead>
          <tr><th>Invoice</th><th>Issued on</th><th>Due on</th><th>Amount</th><th>Outstanding</th><th>Paid in full</th></tr>
        </thead><tbody>{review.invoices.map(row => <tr key={row.reference}>
          <td>{row.reference}</td><td>{row.issuedOn}</td><td>{row.dueOn}</td><td>{money(row.amount)}</td>
          <td>{money(row.outstanding)}</td><td>{row.paidOn ?? '—'}</td>
        </tr>)}</tbody></table></div> : <p>No dated invoices in this statement.</p>}
        {review.status === 'PENDING' && !canReview && <p>A different Admin must review this statement.</p>}
        {canReview && <Field label="Reason if rejecting"><textarea value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></Field>}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => dialog.current?.close()}>Close</button>
          {canReview && <>
            <button type="button" className="btn" disabled={busy || !reason.trim()} onClick={() => void decide('REJECTED')}>Reject statement</button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void decide('APPROVED')}>Approve statement</button>
          </>}
        </div>
      </div>}
    </dialog>
  </>;
}
