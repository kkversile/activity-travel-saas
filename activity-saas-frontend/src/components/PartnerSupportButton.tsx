import { useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox, Field } from './Ui';

export default function PartnerSupportButton({ tenantId, name, kind }: {
  tenantId: string; name: string; kind: 'vendor' | 'agent';
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function start(event: FormEvent) {
    event.preventDefault();
    if (busy || reason.trim().length < 3) return;
    setBusy(true);
    setError('');
    try {
      const { accessToken } = await api.request<{ accessToken: string }>('/auth/impersonation/partner', {
        method: 'POST', body: JSON.stringify({ tenantId, reason: reason.trim() }),
      });
      api.startPartnerSession(accessToken);
      window.location.assign(import.meta.env.BASE_URL);
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="btn small" onClick={() => { setReason(''); setError(''); dialog.current?.showModal(); }}>
      Log in as {kind}
    </button>
    <dialog ref={dialog} className="agent-detail partner-support-dialog" aria-label={`Log in as ${kind}`}
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <header className="modal-head"><div><h3>Log in as {kind}</h3><p className="muted">{name}</p></div>
        <button type="button" className="btn small" disabled={busy} onClick={() => dialog.current?.close()}>Close</button></header>
      <p>The read-only session lasts up to 15 minutes. Voya records your reason in the Audit log.</p>
      {error && <ErrorBox error={error} />}
      <form onSubmit={event => void start(event)}>
        <Field label="Reason for access"><textarea required minLength={3} maxLength={500} rows={3} autoFocus disabled={busy}
          value={reason} onChange={event => setReason(event.target.value)} /></Field>
        <button className="btn primary" disabled={busy || reason.trim().length < 3}>{busy ? 'Opening…' : 'Start support session'}</button>
      </form>
    </dialog>
  </>;
}
