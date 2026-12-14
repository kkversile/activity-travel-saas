import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox } from '../components/Ui';

export default function AgentInvitation({ onClose }: { onClose: (tenantId?: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [receipt, setReceipt] = useState<{ link: string; expires: string; tenantId: string }>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  async function invite(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const issued = await api.request<{ inviteToken: string; expiresAt: string; tenantId: string }>('/admin/agents/invitations', {
        method: 'POST', body: JSON.stringify({ agencyName: name.trim(), email: email.trim() }),
      });
      const url = new URL(import.meta.env.BASE_URL + 'register', location.origin);
      url.searchParams.set('teamInvite', issued.inviteToken);
      setReceipt({ link: url.toString(), expires: new Date(issued.expiresAt).toLocaleDateString(), tenantId: issued.tenantId });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return <dialog ref={ref} className="agent-detail" aria-labelledby="agency-invite-title" onCancel={event => {
    event.preventDefault(); if (!busy) onClose(receipt?.tenantId);
  }}>
    <header><h3 id="agency-invite-title">Invite agent</h3><button className="btn small" disabled={busy} onClick={() => onClose(receipt?.tenantId)}>Close</button></header>
    {error && <ErrorBox error={error} />}
    {receipt ? <><p>Share this invitation with {email}. It expires on {receipt.expires}.</p>
      <label className="field"><span>Invitation link</span><input value={receipt.link} readOnly onFocus={e => e.target.select()} /></label>
      <button className="btn primary" onClick={async () => {
        try { await navigator.clipboard.writeText(receipt.link); setCopied(true); } catch { setError('Select and copy the invitation link above.'); }
      }}>{copied ? 'Copied' : 'Copy invitation link'}</button></> :
      <form onSubmit={invite}>
        <label className="field"><span>Agency name</span><input required minLength={2} maxLength={160} value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="field"><span>Owner email</span><input required type="email" maxLength={254} value={email} onChange={e => setEmail(e.target.value)} /></label>
        <p className="muted">Create a seven-day sign-up link for the agency owner. Creating another link for the same pending agency replaces its earlier link.</p>
        <button className="btn primary" disabled={busy || name.trim().length < 2 || !email.trim()}>{busy ? 'Creating…' : 'Create invitation link'}</button>
      </form>}
  </dialog>;
}
