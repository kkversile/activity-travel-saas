import { SessionButton } from '../components/SessionDialogs';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox } from '../components/Ui';
import VendorOutletsPanel from '../components/VendorOutletsPanel';
import { ReportDialog } from './ReportDialog';
import './teamSettings.css';

type Outlet = { id: string; name: string; status: string };
type Row = {
  id: string;
  fullName?: string;
  email: string;
  mobile?: string;
  role: string;
  status: string;
  outlets: string[];
  lastLoginAt?: string;
  expiresAt?: string;
  invite?: boolean;
};
type Team = {
  members: Array<Row & { organizationRole: string; active: boolean; outletAccess: { outletId: string }[] }>;
  invitations: Array<Row & { outletAssignments: { outletId: string }[] }>;
};
type Preferences = { delivery?: Record<string, boolean> } & Record<string, unknown>;
type Booking = { guestList: string; cutoff: number; language: string; deliveryAvailable: boolean; schedules?: number };
const roles = [
  ['OWNER', 'Owner', 'All areas, including bank details, agreement and team access.'],
  ['CATALOGUE', 'Manager', 'Manage products, rates, promotions and reviews. View bookings and catalogue reports.'],
  ['CHECK_IN', 'Check-in staff', 'Today’s bookings, guest list and voucher check-in at assigned outlets only.'],
  ['FINANCE', 'Finance', 'Payments, invoices, tax certificates, agreement and finance reports.'],
  [
    'OPERATIONS',
    'Operations',
    'Manage availability, accept or decline bookings, check in guests and view operational reports.',
  ],
  ['VIEWER', 'Viewer', 'Read-only access to products, bookings and selected reports.'],
];
const events = [
  ['booking', 'New booking'],
  ['acceptance', 'Booking needs your acceptance'],
  ['cancellation', 'Booking cancelled'],
  ['checkin', 'Guest check-in reminder (day before)'],
  ['payout', 'Payout sent'],
  ['review', 'Product approved / needs changes'],
  ['guestReview', 'New review'],
  ['documentExpiry', 'Document expiring'],
];
const channels = [
  ['Whatsapp', 'WhatsApp'],
  ['Sms', 'SMS'],
  ['Email', 'Email'],
];
const roleName = (code: string) => roles.find((r) => r[0] === code)?.[1] || code;
const date = (d?: string) =>
  d
    ? new Date(d).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'Never';
const path = '/vendor/team';
const fail = (e: unknown) => (e instanceof Error ? e.message : String(e));
const base = import.meta.env.BASE_URL.replace(/\/$/, '');
type Editor = { row?: Row; owner?: boolean };

function MemberEditor({
  draft,
  outlets,
  close,
  done,
}: {
  draft: Editor;
  outlets: Outlet[];
  close: () => void;
  done: (notice: string, token?: string) => void;
}) {
  const { row, owner } = draft;
  const editing = row && !row.invite;
  const [name, setName] = useState(row?.fullName || '');
  const [contact, setContact] = useState(row?.mobile || row?.email || '');
  const [role, setRole] = useState(owner ? 'OWNER' : row?.role || 'VIEWER');
  const [ids, setIds] = useState(
    row ? row.outlets.filter((id) => outlets.some((o) => o.id === id)) : outlets.length === 1 ? [outlets[0].id] : [],
  );
  useEffect(() => {
    if (!row && outlets.length === 1) setIds([outlets[0].id]);
  }, [row, outlets.length]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [active, setActive] = useState(row?.status !== 'INACTIVE');
  const all = ids.length === outlets.length && !!ids.length;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!owner && !ids.length) {
      setError('Select at least one active outlet.');
      return;
    }
    if (!editing && name.trim().length < 2) {
      setError('Enter a full name.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (editing) {
        await api.request(path + '/members/' + row.id, {
          method: 'PATCH',
          body: JSON.stringify({ organizationRole: role, outletIds: ids, active }),
        });
        done('Team member updated.');
      } else {
        const data = {
          fullName: name.trim(),
          email: contact.trim(),
          role,
          outletIds: owner ? [] : ids,
          ...(owner ? { confirmOwner: true } : {}),
        };
        const result = await api.request<{ inviteToken: string }>(path + '/invitations', {
          method: 'POST',
          body: JSON.stringify(data),
        });
        done(
          'Invitation created. Share the private link directly with your teammate. It expires in 7 days.',
          result.inviteToken,
        );
      }
    } catch (e) {
      setError(fail(e));
      setBusy(false);
    }
  }
  return (
    <ReportDialog
      title={owner ? 'Invite an owner' : editing ? 'Edit team member' : row ? 'Replace invitation' : 'Invite a team member'}
      busy={busy}
      close={close}
    >
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          {error && <ErrorBox error={error} />}
          {editing ? (
            <div>
              <b>{row.fullName}</b>
              <p>{row.email}</p>
            </div>
          ) : (
            <>
              <label>
                Name
                <input
                  required
                  minLength={2}
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name"
                />
              </label>
              <label>
                {owner ? 'Email' : 'Mobile or email'}
                <input
                  type={owner ? 'email' : 'text'}
                  required
                  maxLength={254}
                  readOnly={!!row}
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder={owner ? 'name@company.com' : '+91… or name@company.com'}
                />
              </label>
              {row && <p>Creating a replacement expires the previous link immediately.</p>}
            </>
          )}
          {owner ? (
            <label className="ts-check">
              <input type="checkbox" required />
              Grant full access to every outlet, bank details and team administration.
            </label>
          ) : (
            <>
              <label>
                Role
                <select value={role} onChange={(e) => setRole(e.target.value)}>
                  {roles.slice(1).map(([k, r]) => (
                    <option key={k} value={k}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              <p>{roles.find((r) => r[0] === role)?.[2]}</p>
              <div className="ts-outlets" role="group" aria-label="Outlets">
                <b>Outlets</b>
                {outlets.length > 0 ? (
                  <>
                    <label className="ts-check">
                      <input type="checkbox" checked={all} onChange={() => setIds(all ? [] : outlets.map((o) => o.id))} />
                      All current outlets
                    </label>
                    {outlets.map((o) => (
                      <label className="ts-check" key={o.id}>
                        <input
                          type="checkbox"
                          checked={ids.includes(o.id)}
                          onChange={(e) => setIds(e.target.checked ? [...ids, o.id] : ids.filter((id) => id !== o.id))}
                        />
                        {o.name}
                      </label>
                    ))}
                  </>
                ) : (
                  <p>Add an active outlet before assigning staff.</p>
                )}
              </div>
              {editing && (
                <label className="ts-check">
                  <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                  Active account
                </label>
              )}
            </>
          )}
          {!editing && <p>Create a secure link to share yourself. Mobile invitees also need a sign-in email.</p>}
          <div className="ts-actions">
            <button className="btn primary">{busy ? 'Saving…' : editing ? 'Save changes' : 'Create invite link'}</button>
            <button type="button" className="btn" onClick={close}>
              Cancel
            </button>
          </div>
        </fieldset>
      </form>
    </ReportDialog>
  );
}

function Notices({ manage }: { manage: boolean }) {
  const [prefs, setPrefs] = useState<Preferences>();
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api
      .request<Preferences>('/vendor/notification-preferences')
      .then(setPrefs)
      .catch((e) => setError(fail(e)));
  }, []);
  async function toggle(key: string) {
    if (!prefs || saving) return;
    const next = { [key]: !prefs[key] };
    setSaving(true);
    setError('');
    setMsg('Saving…');
    try {
      await api.request('/vendor/notification-preferences', { method: 'PATCH', body: JSON.stringify(next) });
      setPrefs({ ...prefs, ...next });
      setMsg('Preferences saved.');
    } catch (e) {
      setMsg('');
      setError(fail(e));
    } finally {
      setSaving(false);
    }
  }
  const disconnected = channels
    .filter(([k]) => !events.some(([evt]) => prefs?.delivery?.[evt + k]))
    .map(([, label]) => label);
  return (
    <section className="ts-box">
      <h2>Notifications</h2>
      {error && <ErrorBox error={error} />}
      {prefs && (
        <>
          <table className="ts-notices">
            <thead>
              <tr>
                <th>Event</th>
                {channels.map(([k, label]) => (
                  <th key={k}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {events.map(([key, label]) => (
                <tr key={key}>
                  <td>{label}</td>
                  {channels.map(([channel, title]) => (
                    <td key={channel}>
                      <input
                        type="checkbox"
                        aria-label={label + ' via ' + title}
                        title={prefs.delivery?.[key + channel] ? 'Delivery configured' : 'Not connected'}
                        checked={!!prefs[key + channel]}
                        disabled={!manage || saving}
                        onChange={() => void toggle(key + channel)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!!disconnected.length && (
            <p className="ts-info">
              Not connected · {disconnected.join(', ')}. Preferences are saved until delivery is configured.
            </p>
          )}
          <p role="status">{msg}</p>
        </>
      )}
    </section>
  );
}

function BookingDefaults({ manage }: { manage: boolean }) {
  const [settings, setSettings] = useState<Booking>();
  const [saved, setSaved] = useState<Booking>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    api
      .request<Booking>('/vendor/booking-settings')
      .then((b) => {
        setSaved(b);
        setSettings(b);
      })
      .catch((e) => setError(fail(e)));
  }, []);
  function edit(data: Partial<Booking>) {
    if (settings) {
      setNotice('');
      setSettings({ ...settings, ...data });
    }
  }
  async function save() {
    if (!settings) return;
    setBusy(true);
    setError('');
    try {
      const { cutoff, language, guestList } = settings;
      const result = await api.request<Booking>('/vendor/booking-settings', {
        method: 'PATCH',
        body: JSON.stringify({ guestList, cutoff, language }),
      });
      setSaved(result);
      setSettings(result);
      setNotice(
        'Booking settings saved.' +
          (guestList === 'OFF'
            ? ''
            : !result.schedules
              ? ' No check-in staff assigned yet.'
              : ' Staff lists updated in Reports.'),
      );
    } catch (e) {
      setError(fail(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ts-box">
      <h2>Booking settings</h2>
      {error && <ErrorBox error={error} />}
      {settings && (
        <>
          <fieldset disabled={busy || !manage} className="ts-booking">
            <label>
              Send guest list to check-in staff
              <select value={settings.guestList} onChange={(e) => edit({ guestList: e.target.value })}>
                <option value="EVENING">Day before, 8 PM</option>
                <option value="MORNING">Morning, 6 AM</option>
                <option value="OFF">Off</option>
              </select>
            </label>
            <label>
              Default booking cutoff
              <select value={settings.cutoff} onChange={(e) => edit({ cutoff: Number(e.target.value) })}>
                {[12, 2, 24].map((h) => (
                  <option key={h} value={h}>
                    {h} hours before
                  </option>
                ))}
              </select>
            </label>
            <label>
              Language for guest messages
              <select value={settings.language} onChange={(e) => edit({ language: e.target.value })}>
                <option value="en">English</option>
                <option value="ml">Malayalam</option>
                <option value="hi">Hindi</option>
              </select>
            </label>
          </fieldset>
          <p>Staff lists use email and IST. Cutoffs apply to new options. Language applies to guest review messages.</p>
          {settings.guestList !== 'OFF' && !settings.deliveryAvailable && (
            <p className="ts-info">
              Scheduled email is unavailable. Staff lists will remain paused until delivery is configured.
            </p>
          )}
          <div className="ts-actions">
            {manage && settings !== saved && (
              <button className="btn primary" disabled={busy} onClick={() => void save()}>
                Save booking settings
              </button>
            )}
            <span role="status">{notice}</span>
          </div>
        </>
      )}
    </section>
  );
}

export function PartnerSettingsPage({ canManageTeam: manage = true }: { canManageTeam?: boolean }) {
  const [rows, setRows] = useState<Row[]>();
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [draft, setDraft] = useState<Editor>();
  const [link, setLink] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [revision, setRevision] = useState(0);
  const active = outlets.filter((o) => o.status === 'ACTIVE');
  useEffect(() => {
    if (!manage) return;
    let live = true;
    const load = () => {
      api
        .request<Team>(path)
        .then((t) => {
          if (!live) return;
          setRows([
            ...t.members.map((m) => ({
              ...m,
              role: m.organizationRole,
              status: m.active ? 'ACTIVE' : 'INACTIVE',
              outlets: m.outletAccess?.map((a) => a.outletId) || [],
            })),
            ...t.invitations.map((i) => ({
              ...i,
              invite: true,
              outlets: i.outletAssignments?.map((a) => a.outletId) || [],
            })),
          ]);
        })
        .catch((e) => {
          if (live) setError(fail(e));
        });
      api
        .request<{ outlets: Outlet[] }>('/vendor/outlets')
        .then((v) => {
          if (live) setOutlets(v.outlets);
        })
        .catch((e) => {
          if (live) setError(fail(e));
        });
    };
    load();
    window.addEventListener('voya:outlets-changed', load);
    return () => {
      live = false;
      window.removeEventListener('voya:outlets-changed', load);
    };
  }, [manage, revision]);
  function done(message: string, token?: string) {
    setDraft(undefined);
    setError('');
    setNotice(message);
    setLink(token ? window.location.origin + base + '/register?teamInvite=' + encodeURIComponent(token) : '');
    setRevision((r) => r + 1);
  }
  async function revoke(row: Row) {
    if (!window.confirm('Revoke the invitation for ' + row.email + '?')) return;
    try {
      await api.request(path + '/invitations/' + row.id, { method: 'PATCH', body: JSON.stringify({ status: 'DISABLED' }) });
      done('Invitation revoked.');
    } catch (e) {
      setError(fail(e));
    }
  }
  function scope(row: Row) {
    if (row.role === 'OWNER') return 'All outlets';
    return (
      row.outlets.map((id) => outlets.find((o) => o.id === id)?.name || 'Unavailable outlet').join(', ') || 'No outlets'
    );
  }
  return (
    <div className="ts-page">
      <header className="partner-page-header">
        <div>
          <h1>Team &amp; settings</h1>
          <p>Give your staff only the access they need, and choose how you get notified.</p>
        </div>
        {manage && (
          <button className="btn primary" onClick={() => setDraft({})}>
            + Invite member
          </button>
        )}
      </header>
      <SessionButton className="btn"/>
      {error && <ErrorBox error={error} />}
      {notice && (
        <div className="ts-info" role="status">
          {notice}
        </div>
      )}
      {link && (
        <div className="ts-actions">
          <input readOnly aria-label="Team invitation link" value={link} />
          <button
            className="btn"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setNotice('Invitation link copied.');
              } catch {
                setError('Select the link to copy it manually.');
              }
            }}
          >
            Copy invitation link
          </button>
          <button
            className="btn"
            onClick={() => {
              setNotice('');
              setLink('');
            }}
          >
            Dismiss
          </button>
        </div>
      )}
      {!manage ? (
        <p className="ts-info">Only workspace owners can manage team access and account-wide preferences.</p>
      ) : (
        <section aria-label="Team members" className="ts-box ts-list">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Outlets</th>
                <th>Last active</th>
                <th>Status</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows?.map((row) => (
                <tr key={row.id}>
                  <td>
                    <b>{row.fullName || row.email}</b>
                    {row.fullName && <small>{row.email}</small>}
                  </td>
                  <td data-label="Role">{roleName(row.role)}</td>
                  <td data-label="Outlets">{scope(row)}</td>
                  <td data-label="Last active" title="Last sign-in in IST">
                    {row.invite ? '—' : date(row.lastLoginAt)}
                  </td>
                  <td data-label="Status">
                    <span className={'ts-pill ts-' + row.status}>
                      {row.status === 'DISABLED' ? 'Revoked' : row.status[0] + row.status.slice(1).toLowerCase()}
                    </span>
                    {row.status === 'INVITED' && <small>Expires {date(row.expiresAt)}</small>}
                  </td>
                  <td>
                    <div className="ts-actions">
                      {(row.role !== 'OWNER' || row.invite) && (
                        <button className="btn" onClick={() => setDraft({ row, owner: row.role === 'OWNER' })}>
                          {row.invite ? 'Reissue' : 'Edit'}
                        </button>
                      )}
                      {row.status === 'INVITED' && (
                        <button className="btn" onClick={() => void revoke(row)}>
                          Revoke
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows && !error && <p>Loading members…</p>}
        </section>
      )}
      <div className="ts-pair">
        <section className="ts-box">
          <h2>Roles</h2>
          {roles.map(([k, label, description]) => (
            <div key={k} className="ts-role">
              <b>{label}</b>
              <span>{description}</span>
            </div>
          ))}
          {manage && (
            <button className="link-button" onClick={() => setDraft({ owner: true })}>
              Invite an owner
            </button>
          )}
        </section>
        <Notices manage={manage} />
      </div>
      <BookingDefaults manage={manage} />
      {manage && (
        <details className="ts-box" onToggle={(e) => setExpanded(e.currentTarget.open)}>
          <summary>Outlets &amp; payout accounts</summary>
          {expanded && <VendorOutletsPanel key={revision} />}
        </details>
      )}
      {draft && <MemberEditor draft={draft} close={() => setDraft(undefined)} done={done} outlets={active} />}
    </div>
  );
}
