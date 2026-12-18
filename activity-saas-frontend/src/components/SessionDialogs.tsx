import { useAppUpdateBlock } from '../updates/updateBlockers';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { securityEvent } from '../browserSession';
import './session-dialogs.css';

type Device = { id: string; device: string; lastUsedAt: string; createdAt: string; expiresAt: string; current: boolean; persistent: boolean };
type Verification = { resolve: () => void; reject: (reason: Error) => void };

export function SessionButton({ className, onOpen }: { className?: string; onOpen?: () => void }) {
  if (api.preview) return null;
  return <button className={className} type="button" onClick={() => {
    onOpen?.();
    window.dispatchEvent(new Event(securityEvent));
  }}>Security &amp; active sessions</button>;
}

const when = (date: string) => new Date(date).toLocaleString(undefined, {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});

export function SessionDialogs() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [proof, setProof] = useState<Verification>();
  const [devices, setDevices] = useState<Device[]>();
  const [target, setTarget] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useAppUpdateBlock(proof || devices || busy ? 'quiet' : false);

  async function load() {
    setError('');
    try {
      const result = await api.request<Device[]>('/auth/sessions');
      setDevices(result.sort((a,b) => Number(b.current) - Number(a.current)));
    } catch (e) { setError((e as Error).message); }
  }

  useEffect(() => {
    const open = (event: Event) => {
      const verification = (event as CustomEvent<Verification>).detail;
      if (verification) event.preventDefault();
      setProof(verification);
      setDevices(undefined);
      setTarget('');
      setError('');
      setNotice('');
      if (!verification) void load();
      if (!dialog.current?.open) dialog.current?.showModal();
    };
    window.addEventListener(securityEvent, open);
    window.addEventListener('voya:verify-password', open);
    return () => {
      window.removeEventListener(securityEvent, open);
      window.removeEventListener('voya:verify-password', open);
    };
  }, []);

  function close() {
    proof?.reject(new Error('Verification cancelled. Your changes have not been submitted.'));
    setProof(undefined);
    dialog.current?.close();
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (proof) {
        const password = new FormData(event.currentTarget).get('password');
        await api.request('/auth/verify-password', { method: 'POST', body: JSON.stringify({ password }) });
        dialog.current?.close();
        setProof(undefined);
        proof.resolve();
      } else if (target) {
        await api.request('/auth/sessions/' + target + '/revoke', { method: 'POST' });
        setNotice(target === 'others' ? 'Other sessions signed out.' : 'Session signed out.');
        setTarget('');
        await load();
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const other = devices?.find(d => d.id === target);
  return <dialog ref={dialog} aria-labelledby="session-title" className="session-dialog"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header><h2 id="session-title">{proof ? 'Confirm your password' : 'Security & active sessions'}</h2>
      <button type="button" disabled={busy} aria-label="Close security" onClick={close}>×</button></header>
    {proof ? <form onSubmit={confirm}>
      <p>For your security, verify your identity to finish this change.</p>
      <label>Password<input name="password" autoComplete="current-password" type="password" required autoFocus /></label>
      <button className="btn primary" disabled={busy}>Verify and continue</button>
    </form> : <>
      <p>Review where you’re signed in. Activity times update when a session renews.</p>
      {notice && <p role="status">{notice}</p>}
      {!devices && !error && <p>Checking sessions…</p>}
      {target ? <form onSubmit={confirm}>
        <p>{other ? 'Sign out ' + other.device + ' from ' + when(other.createdAt) + '?' : 'Sign out all other sessions?' } This device will stay signed in.</p>
        <button className="btn primary" disabled={busy}>Confirm sign out</button>
        <button type="button" className="btn" disabled={busy} onClick={() => setTarget('')}>Cancel</button>
      </form> : <>
        {devices?.map(device => <div className="session-device" key={device.id}>
          <div><strong>{device.device}</strong>
            <small>Last active {when(device.lastUsedAt)}</small>
            <small>{device.persistent ? 'Remembered' : 'Temporary'} · Expires {when(device.expiresAt)}</small>
          </div>
          {device.current ? <b>Current device</b> : <button type="button" className="btn" onClick={() => setTarget(device.id)}>Sign out</button>}
        </div>)}
        <button className="btn" type="button" onClick={() => void load()}>Refresh list</button>
        <button className="btn" type="button" disabled={!devices?.some(d => !d.current)}
          onClick={() => setTarget('others')}>Sign out of all other devices</button>
      </>}
    </>}
    {error && <p role="alert">{error}</p>}
  </dialog>;
}
