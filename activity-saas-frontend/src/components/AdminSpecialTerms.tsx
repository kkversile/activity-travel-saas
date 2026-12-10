import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Field, Loading, Panel } from './Ui';
import { SpecialTermsDetails, type SpecialTerms } from './product-wizard/OptionSpecialTerms';

export default function AdminSpecialTerms() {
  const [rows, setRows] = useState<SpecialTerms[] | null>(null);
  const [selection, setSelection] = useState<SpecialTerms | null>(null);
  const [comment, setComment] = useState('');
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    api.request<SpecialTerms[]>('/admin/special-terms').then(items => { if (active) setRows(Array.isArray(items) ? items : []); })
      .catch(error => { if (active) { setRows([]); setError(error.message); } });
    return () => { active = false; };
  }, []);

  async function decide(decision: 'APPROVED' | 'REJECTED') {
    if (!selection || !comment.trim()) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const updated = await api.request<SpecialTerms>(`/admin/special-terms/${selection.id}/decision`,
        { method: 'POST', body: JSON.stringify({ decision, comment: comment.trim() }) });
      setRows(current => current?.map(request => request.id === updated.id ? { ...request, ...updated } : request) ?? []);
      setSelection(null); setNotice(decision === 'APPROVED' ? 'Special terms approved.' : 'Special terms rejected.');
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  const visible = rows?.filter(row => history || row.status === 'PENDING') ?? [];
  return <Panel title="Date-specific special terms">
    {error && <ErrorBox error={error} />}
    {notice && <p role="status">{notice}</p>}
    {!rows ? <Loading text="Loading special terms…" /> : <>
      <label className="check-row"><input type="checkbox" checked={history} onChange={event => setHistory(event.target.checked)} /> Show decided requests</label>
      {!visible.length && <p className="muted">No {history ? '' : 'pending '}special terms requests.</p>}
      {visible.map(request => <article className="special-terms-request" key={request.id}>
        <h4>{request.product?.currentRevision?.productName || request.product?.productCode} · {request.optionName}</h4>
        <p>{request.product?.tenant.name}</p><SpecialTermsDetails request={request} />
        {request.status === 'PENDING' && <button className="btn small" type="button" disabled={busy} onClick={() => { setSelection(request); setComment(''); setError(''); }}>Review special terms</button>}
        {selection?.id === request.id && <div className="special-terms-form">
          <Field label="Comment for the vendor"><textarea maxLength={500} required value={comment} onChange={event => setComment(event.target.value)} /></Field>
          <div className="actions"><button className="btn primary" type="button" disabled={busy || !comment.trim()} onClick={() => void decide('APPROVED')}>Approve special terms</button>
            <button className="btn" type="button" disabled={busy || !comment.trim()} onClick={() => void decide('REJECTED')}>Reject special terms</button>
            <button className="btn" type="button" disabled={busy} onClick={() => setSelection(null)}>Close review</button></div>
        </div>}
      </article>)}
    </>}
  </Panel>;
}
