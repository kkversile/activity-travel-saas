import { useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { useAppUpdateBlock } from '../updates/updateBlockers';

export default function ChangePasswordDialog({ onClose, required = false, onChanged, theme }: { onClose: () => void; required?: boolean; onChanged?: () => void; theme?: 'vendor' | 'console' }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useAppUpdateBlock('quiet');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setBusy(true);
    try {
      const result = await api.changePassword(currentPassword, newPassword, confirmPassword);
      setNotice(result.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onChanged?.();
      onClose();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to change password.');
    } finally {
      setBusy(false);
    }
  }

  const dialog = (
    <div className={`change-password-backdrop${theme === 'vendor' ? ' vendor-theme-scope' : theme === 'console' ? ' console-theme-scope' : ''}`} role="presentation" onMouseDown={(event) => { if (!required && event.target === event.currentTarget) onClose(); }}>
      <section className="change-password-modal" role="dialog" aria-modal="true" aria-labelledby="change-password-title">
        <div className="modal-head">
          <div>
            <h3 id="change-password-title">{required ? 'Set your new password' : 'Change password'}</h3>
            <p className="muted">{required ? 'Your Super Admin-provided password is temporary. Change it before continuing to onboarding.' : 'Update the password for your Voya account.'}</p>
          </div>
          {!required && <button type="button" className="modal-close" onClick={onClose} aria-label="Close">×</button>}
        </div>
        <form onSubmit={(event) => void submit(event)}>
          <div className="change-password-body">
            {error && <div className="alert error" role="alert">{error}</div>}
            {notice && <div className="alert success" role="status">{notice}</div>}
            <label className="field"><span>Current password</span><input required type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
            <label className="field"><span>New password</span><input required minLength={8} type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /></label>
            <label className="field"><span>Confirm new password</span><input required minLength={8} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
            <p className="muted password-help">Use at least 8 characters. Confirm with your current password. Changing it signs you out on every device.</p>
          </div>
          <div className="modal-actions">
            {!required && <button type="button" className="btn" onClick={onClose}>Cancel</button>}
            <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
          </div>
        </form>
      </section>
    </div>
  );

  return createPortal(dialog, document.body);
}
