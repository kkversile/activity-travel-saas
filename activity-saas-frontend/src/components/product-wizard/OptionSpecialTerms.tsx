import { SharedDatePicker } from '../SharedDatePicker';
import { useEffect, useId, useState } from 'react';
import { api } from '../../api';
import { Badge, ErrorBox, Field, money, shortDate } from '../Ui';
import type { VendorAgreement } from './types';

type Model = 'NET_RATE' | 'COMMISSIONABLE';
export type SpecialTerms = {
  id: string; optionCode: string; optionName: string; model: Model; commissionPercent: string | null;
  activityFrom: string; activityTo: string; rates: Record<string, string>; reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN'; decisionComment?: string;
  canWithdraw?: boolean; withdrawnFrom?: string;
  product?: { currentRevision?: { productName: string }; productCode: string; tenant: { name: string } };
};

export type SpecialTermsOption = { id: string; code: string; name: string; priceKeys: string[] };
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const ticketLabel = (ticket: string) => ticket === 'BASE' ? 'Group or unit' : ticket[0] + ticket.slice(1).toLowerCase();
const statusLabel: Record<SpecialTerms['status'], string> = { PENDING: 'Pending approval', APPROVED: 'Approved', REJECTED: 'Rejected', WITHDRAWN: 'Withdrawn' };

export function SpecialTermsDetails({ request }: { request: SpecialTerms }) {
  return <div className="special-terms-details">
    <p><Badge value={statusLabel[request.status]} /> <b>{request.model === 'NET_RATE' ? 'Net rate' : `Commission ${request.commissionPercent}%`}</b>
      {' · '}{shortDate(request.activityFrom)} to {shortDate(request.activityTo)}</p>
    <p>{Object.entries(request.rates).map(([ticket, amount]) => `${ticketLabel(ticket)} ${money(Number(amount), 'INR')}`).join(' · ')}</p>
    <p>{request.reason}</p>
    {request.status === 'PENDING' && <small>Standard agreement rates apply while this request is pending.</small>}
    {request.status === 'APPROVED' && <small>Applies to new bookings for these activity dates.</small>}
    {request.withdrawnFrom && <small>Standard agreement rates resume on {shortDate(request.withdrawnFrom)} for new bookings.</small>}
    {request.decisionComment && <p><b>Supply manager comment</b><br />{request.decisionComment}</p>}
  </div>;
}

export default function OptionSpecialTerms({ productId, options = [], agreement, summary = false, canRequest = false }: {
  productId: string; options?: SpecialTermsOption[]; agreement?: VendorAgreement | null; summary?: boolean; canRequest?: boolean;
}) {
  const [rows, setRows] = useState<SpecialTerms[]>([]);
  const [option, setOption] = useState<SpecialTermsOption | null>(null);
  const [model, setModel] = useState<Model>('COMMISSIONABLE');
  const [percent, setPercent] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [rates, setRates] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const id = useId();
  const path = `/products/${productId}/special-terms`;

  useEffect(() => {
    let active = true;
    api.request<SpecialTerms[]>(path).then(items => { if (active) setRows(Array.isArray(items) ? items : []); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [path]);

  function open(choice: SpecialTermsOption) {
    setOption(choice);
    setModel(agreement?.model === 'COMMISSIONABLE' ? 'NET_RATE' : 'COMMISSIONABLE');
    setPercent(agreement?.commissionPercent == null ? '' : String(agreement.commissionPercent));
    setFrom(''); setTo(''); setReason(''); setRates({}); setError(''); setNotice('');
  }

  async function submit() {
    if (!option || !reason.trim() || !from || to < from || from < today() ||
      (model === 'COMMISSIONABLE' && (!percent || Number(percent) < 0 || Number(percent) > 50)) ||
      option.priceKeys.some(ticket => !(Number(rates[ticket]) > 0))) {
      setError('Enter the activity dates, a reason, and a positive rate for every ticket. Commission must be between 0% and 50%.');
      return;
    }
    setError(''); setBusy(true);
    try {
      const row = await api.request<SpecialTerms>(path, { method: 'POST', body: JSON.stringify({
        optionId: option.id, model, ...(model === 'COMMISSIONABLE' ? { commissionPercent: percent } : {}),
        activityFrom: from, activityTo: to, rates, reason: reason.trim(),
      }) });
      setRows(current => [row, ...current]); setOption(null); setNotice('Request sent to the supply manager.');
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  async function withdraw(request: SpecialTerms) {
    setError(''); setNotice(''); setBusy(true);
    try {
      const row = await api.request<SpecialTerms>(`${path}/${request.id}/withdraw`, { method: 'POST' });
      setRows(current => current.map(item => item.id === row.id ? row : item)); setNotice('Special terms withdrawn.');
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  if (summary && !rows.length && !error) return null;
  return <section className="experience-step-card special-terms" aria-labelledby={id}>
    <h4 id={id}>Date-specific special terms</h4>
    {error && <ErrorBox error={error} />}
    {notice && <p role="status">{notice}</p>}
    {rows.map(request => <article className="special-terms-request" key={request.id}>
      <b>{request.optionName}</b><SpecialTermsDetails request={request} />
      {canRequest && !summary && request.canWithdraw && <button className="btn small" type="button" disabled={busy}
        aria-label={`Withdraw special terms for ${request.optionName}`} onClick={() => void withdraw(request)}>Withdraw</button>}
    </article>)}
    {canRequest && !summary && !option && <div className="actions">
      {options.map(choice => <button key={choice.id} type="button" className="link-button" onClick={() => open(choice)}>
        Need different terms for {choice.name}?
      </button>)}
      {!options.length && <p className="muted">Save the option’s standard INR prices to request special terms.</p>}
    </div>}
    {option && <div className="special-terms-form">
      <h5>Request special terms for {option.name}</h5>
      <div className="field-grid">
        <Field label="Special terms model"><select value={model} onChange={event => setModel(event.target.value as Model)}>
          <option value="NET_RATE">Net rate</option><option value="COMMISSIONABLE">Commission</option>
        </select></Field>
        {model === 'COMMISSIONABLE' && <Field label="Special commission (%)"><input type="number" min="0" max="50" step=".01" value={percent} onChange={event => setPercent(event.target.value)} required /></Field>}
        <Field label="Activity dates from"><SharedDatePicker ariaLabel="Activity dates from" placeholder="Activity dates from" min={today()} value={from} onChange={nextDate => setFrom(nextDate)} required /></Field>
        <Field label="Activity dates to"><SharedDatePicker ariaLabel="Activity dates to" placeholder="Activity dates to" min={from || today()} value={to} onChange={nextDate => setTo(nextDate)} required /></Field>
        {option.priceKeys.map(ticket => <Field key={ticket} label={`${ticketLabel(ticket)} ${model === 'NET_RATE' ? 'net rate' : 'guest price'} (₹, incl. GST)`}>
          <input type="number" min=".01" step=".01" value={rates[ticket] ?? ''} required onChange={event => setRates({ ...rates, [ticket]: event.target.value })} />
        </Field>)}
      </div>
      <Field label="Reason for special terms"><textarea maxLength={120} value={reason} onChange={event => setReason(event.target.value)} required /></Field>
      <div className="actions"><button className="btn accent" type="button" disabled={busy} onClick={() => void submit()}>Send to supply manager</button>
        <button className="btn" type="button" disabled={busy} onClick={() => { setOption(null); setError(''); }}>Cancel</button></div>
    </div>}
  </section>;
}
