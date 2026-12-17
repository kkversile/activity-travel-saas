import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type PlatformStaff } from '../api';
import AdminPermissionMatrix from '../components/AdminPermissionMatrix';
import { staffRoles } from '../components/staffRoles';
import { ErrorBox, Field, Loading } from '../components/Ui';

type Setup = { setupCode: string; expiresAt: string };
const directory = '/admin/staff';
const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' });

function LastActive({ value }: { value: string | null }) {
  if (!value) return <>Never signed in</>;
  const date = new Date(value);
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
  const label = minutes >= 1440 ? relativeTime.format(-Math.floor(minutes / 1440), 'day')
    : minutes >= 60 ? relativeTime.format(-Math.floor(minutes / 60), 'hour')
    : minutes === 0 ? 'Now' : relativeTime.format(-minutes, 'minute');
  return <time dateTime={value} title={date.toLocaleString()}>{label}</time>;
}

function StaffEditor({ member, onClose, refresh }: { member?: PlatformStaff; onClose: () => void; refresh: () => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState(member?.staffRole ?? '');
  const [setup, setSetup] = useState<Setup>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function save(path: string, method: 'PATCH' | 'POST', body: object, message: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api.request<Partial<Setup>>(path, { method, body: JSON.stringify(body) });
      if (result.setupCode && result.expiresAt) setSetup({ setupCode: result.setupCode, expiresAt: result.expiresAt });
      setNotice(message);
      if ('password' in body) setPassword('');
      await refresh();
    } catch (cause) {
      setError((cause as Error).message);
      if ('expectedStaffRole' in body) await refresh();
    } finally {
      setBusy(false);
    }
  }

  function invite(event: FormEvent) {
    event.preventDefault();
    void save(directory + '/invitations', 'POST', { fullName: fullName.trim(), email, password, staffRole: role }, 'Staff account created.');
  }

  const roleField = <Field label="Staff role"><select required value={role} onChange={event => setRole(event.target.value)}>
    <option value="" disabled>Choose a staff role</option>
    {staffRoles.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
  </select></Field>;
  const passwordField = <Field label="Temporary password" hint="At least 8 characters. Staff must change it on their next sign-in.">
    <input required type="password" autoComplete="new-password" minLength={8} maxLength={72} value={password} onChange={event => setPassword(event.target.value)} />
  </Field>;
  const memberPath = '/admin/platform-admins/' + (member?.id || '');

  return <dialog ref={dialog} className="agent-detail staff-drawer" aria-labelledby="staff-editor-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="modal-head"><h3 id="staff-editor-title">{member ? member.fullName : 'Invite staff'}</h3>
      <button type="button" className="btn small" onClick={onClose} disabled={busy}>Close</button></div>
    {error && <ErrorBox error={error} />}
    {notice && <p className="alert success" role="status">{notice}</p>}
    {setup ? <section aria-label="Staff setup code">
      <p>Share the setup code privately with {member?.email || email}, separately from their temporary password.</p>
      <Field label="One-time setup code"><input value={setup.setupCode} readOnly onFocus={event => event.currentTarget.select()} /></Field>
      <p className="muted">Expires {new Date(setup.expiresAt).toLocaleString()}. The code is displayed here once.</p>
    </section> : !member ? <form className="platform-setting-form" onSubmit={invite}>
      <fieldset disabled={busy}>
        <Field label="Full name"><input required minLength={2} maxLength={120} value={fullName} onChange={event => setFullName(event.target.value)} /></Field>
        <Field label="Email"><input required type="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></Field>
        {roleField}{passwordField}
        <button className="btn primary">{busy ? 'Creating…' : 'Create invitation'}</button>
      </fieldset>
    </form> : <>
      <p>{member.email} · {member.active ? 'Active' : 'Inactive'}</p>
      <form className="platform-setting-form" onSubmit={event => {
        event.preventDefault();
        void save(directory + '/' + member.id + '/role', 'PATCH', { staffRole: role, expectedStaffRole: member.staffRole }, 'Role saved.');
      }}>
        <fieldset disabled={busy}>{roleField}<button className="btn primary" disabled={!role || role === member.staffRole}>Save role</button></fieldset>
      </form>
      <form className="platform-setting-form" onSubmit={event => {
        event.preventDefault();
        void save(memberPath + '/password', 'PATCH', { password }, 'Temporary password saved.');
      }}>
        <fieldset disabled={busy}>{passwordField}<button className="btn">Reset password</button></fieldset>
      </form>
      <div className="staff-account-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void save(memberPath + '/status', 'PATCH', { active: !member.active }, 'Account status saved.')}>{member.active ? 'Deactivate account' : 'Activate account'}</button>
        {!member.twoStepEnabled && member.active && <button type="button" className="btn" disabled={busy}
          onClick={() => void save(directory + '/' + member.id + '/setup-code', 'POST', {}, 'New setup code created.')}>Issue setup code</button>}
      </div>
    </>}
  </dialog>;
}

export default function AdminUsers() {
  const [staff, setStaff] = useState<PlatformStaff[]>();
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<string>();
  const member = staff?.find(person => person.id === editor);

  async function refresh() {
    try {
      setStaff(await api.request<PlatformStaff[]>(directory));
      setError('');
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  useEffect(() => { void refresh(); }, []);

  return <div className="admin-team-page admin-staff-page">
    <div className="admin-hero"><div><h2>Staff &amp; roles</h2><p className="muted">Internal team members and what each role can do.</p></div>
      <button type="button" className="btn primary" onClick={() => setEditor('invite')}>+ Invite staff</button></div>
    {error && <div className="staff-account-actions"><ErrorBox error={error} /><button type="button" className="btn" onClick={() => void refresh()}>Retry</button></div>}
    {!staff && !error && <Loading text="Loading staff…" />}
    {staff && <section className="overview-card staff-table"><div className="table-wrap"><table aria-label="Staff roster">
      <thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Email</th><th scope="col">Last active</th><th scope="col">2-step login</th></tr></thead>
      <tbody>{staff.map(person => {
        const role = person.role === 'SUPER_ADMIN' ? 'Super Admin'
          : staffRoles.find(([value]) => value === person.staffRole)?.[1] ?? (person.staffRole || 'Admin');
        const pendingSetup = person.setupExpiresAt && Date.parse(person.setupExpiresAt) > Date.now();
        return <tr key={person.id}><th scope="row">
          {person.role === 'SUPER_ADMIN' ? person.fullName : <button className="staff-name" type="button" aria-label={`Manage ${person.fullName}`} onClick={() => setEditor(person.id)}>{person.fullName}</button>}
          {!person.active && <small className="muted">Inactive</small>}
        </th><td>{role}</td><td>{person.email}</td><td><LastActive value={person.lastActiveAt ?? person.lastLoginAt} /></td>
          <td><span className={`badge ${person.twoStepEnabled ? 'verified' : 'pending'}`}>{person.twoStepEnabled ? 'On' : pendingSetup ? 'Setup pending' : 'Setup needed'}</span></td></tr>;
      })}</tbody>
    </table>{!staff.length && <div className="empty">No staff accounts found.</div>}</div></section>}
    <AdminPermissionMatrix />
    {(editor === 'invite' || member) && <StaffEditor key={editor} member={member} refresh={refresh} onClose={() => setEditor(undefined)} />}
  </div>;
}
