import { DateTimePicker } from '../components/DateTimePicker';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, Panel } from '../components/Ui';
import PartnerSocialAutopilot from './PartnerSocialAutopilot';
import type { WorkspaceProps } from './PartnerGrowthPages';

const path = '/vendor/social';
const names = { FACEBOOK: 'Facebook Page', INSTAGRAM: 'Instagram', GOOGLE_BUSINESS: 'Google Business Profile', YOUTUBE: 'YouTube' };
type Provider = keyof typeof names;
type Account = { id: string; name: string; provider: Provider };
type Post = { id: string; caption: string; mediaUrl: string | null; scheduledAt: string | null; canceledAt: string | null; plannedAt?: string | null;
  deliveries: { id: string; status: string; lastError?: string; externalId?: string; connection: Account }[] };
type Overview = { canManage: boolean; providers: { provider: Provider; configured: boolean }[]; connections: Account[]; posts: Post[] };
type Selection = { provider: Provider; targets: { id: string; name: string }[] };
const fresh = { id: '', caption: '', mediaAssetId: '' };

export default function PartnerSocialPage({ workspace, readOnly }: WorkspaceProps) {
  const [value, setValue] = useState<Overview>();
  const [draft, setDraft] = useState<typeof fresh>();
  const [planning, setPlanning] = useState<Post>();
  const [when, setWhen] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [selection, setSelection] = useState<Selection>();
  const [account, setAccount] = useState('');
  const [attachment, setAttachment] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [legacy, setLegacy] = useState<{ caption: string; tags?: string }[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const browserKey = 'voya-new:vendor:' + workspace + ':social';
  const oauth = window.location.hash.match(/^#social-connection=([a-zA-Z0-9_-]{43})$/)?.[1];
  const open = Boolean(draft || planning);

  async function reload() { setValue(await api.request<Overview>(path)); }
  useEffect(() => { void reload().catch(cause => setError(cause.message)); }, []);
  useEffect(() => {
    if (oauth) api.request<Selection>(path + '/oauth-selection?state=' + encodeURIComponent(oauth))
      .then(data => { setSelection(data); setAccount(data.targets[0]?.id || ''); }).catch(cause => setError(cause.message));
    else if (window.location.hash.startsWith('#social-')) {
      setError(window.location.hash === '#social-no-accounts' ? 'No eligible account was returned. Check access in the provider.' : 'Social authorization did not complete. Try connecting again.');
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, [oauth]);
  useEffect(() => {
    try {
      const old = JSON.parse(localStorage.getItem(browserKey) || '[]');
      if (Array.isArray(old)) setLegacy(old.filter(row => row && typeof row.caption === 'string' && row.caption.trim()));
    } catch { /* The server list remains available. */ }
  }, [browserKey]);
  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);

  async function run(fn: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  function clearDialog() { setDraft(undefined); setPlanning(undefined); setAttachment(undefined); }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    void run(async () => {
      let mediaAssetId = draft.mediaAssetId;
      if (attachment) {
        const data = new FormData(); data.append('file', attachment);
        mediaAssetId = (await api.request<{ id: string }>(path + '/attachments', { method: 'POST', body: data })).id;
        setDraft({ ...draft, mediaAssetId }); setAttachment(undefined);
      }
      await api.request(path + '/posts' + (draft.id ? '/' + draft.id : ''), {
        method: draft.id ? 'PATCH' : 'POST', body: JSON.stringify({ caption: draft.caption, mediaAssetId: mediaAssetId || undefined }),
      });
      clearDialog(); setNotice('Post draft saved.'); await reload();
    });
  }
  function schedule(event: FormEvent) {
    event.preventDefault();
    if (!planning || !when || !recipients.length) return;
    void run(async () => {
      await api.request(path + '/posts/' + planning.id + '/schedule', { method: 'POST',
        body: JSON.stringify({ scheduledAt: new Date(when).toISOString(), connectionIds: recipients }) });
      clearDialog(); setNotice('Post scheduled.'); await reload();
    });
  }
  if (!value) return error ? <ErrorBox error={error} /> : <Loading text="Loading social accounts…" />;
  const editable = value.canManage && !readOnly;
  const needsApproval = (post: Post) => Boolean(!post.canceledAt && !post.scheduledAt && post.plannedAt && new Date(post.plannedAt).getTime() > Date.now() + 2 * 3600_000);
  const approve = (ids?: string[]) => void run(async () => {
    const result = await api.request<{ scheduled: number; failed: string[] }>(path + '/autopilot/approve', { method: 'POST', body: JSON.stringify({ ids }) });
    await reload();
    if (result.scheduled) setNotice(result.scheduled + ' posts approved and scheduled.');
    if (result.failed.length) setError(result.failed[0]);
  });
  return <>
    <header className="partner-page-header"><div><h1>Social media</h1><p>Connect your accounts, review each draft and choose when it goes out.</p></div>
      <div className="partner-page-actions"><button type="button" className="btn" disabled={busy} onClick={() => void run(reload)}>Refresh status</button>
        {editable && <button type="button" className="btn primary" disabled={busy} onClick={() => setDraft(fresh)}>New post draft</button>}</div>
    </header>
    {error && !open && <ErrorBox error={error} />}
    {notice && <p className="alert success" role="status">{notice}</p>}
    <div className="kpi-row four">
      {value.providers.map(({ provider, configured }) => {
        const accounts = value.connections.filter(item => item.provider === provider);
        return <div key={provider} className="kpi-card"><span>{names[provider]}</span>
          <strong className="partner-integration-status">{accounts.length ? accounts.length + (accounts.length === 1 ? ' account' : ' accounts') : configured ? 'Disconnected' : 'Setup required'}</strong>
          {accounts.map(item => <div key={item.id} className="social-account"><span>{item.name}</span>{editable && <button type="button" className="btn small" disabled={busy}
            onClick={() => { if (window.confirm('Disconnect ' + item.name + ' and cancel its pending posts?')) void run(async () => {
              await api.request(path + '/connections/' + item.id + '/disconnect', { method: 'POST' }); await reload();
            }); }}>Disconnect</button>}</div>)}
          {editable && configured && <button type="button" className="btn small" disabled={busy} onClick={() => void run(async () => {
            const result = await api.request<{ url: string }>(path + '/oauth/' + provider, { method: 'POST' });
            window.location.assign(result.url);
          })}>Connect {names[provider]}</button>}
        </div>;
      })}
    </div>
    {editable && selection && <Panel title={'Choose a ' + names[selection.provider] + ' account'}>
      <form className="partner-growth-fields" onSubmit={event => { event.preventDefault(); void run(async () => {
        await api.request(path + '/connections', { method: 'POST', body: JSON.stringify({ state: oauth, externalId: account }) });
        setSelection(undefined); window.history.replaceState(null, '', window.location.pathname + window.location.search);
        setNotice('Social account connected.'); await reload();
      }); }}>
        <label>Authorized account<select value={account} onChange={event => setAccount(event.target.value)}>
          {selection.targets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label><button className="btn primary" disabled={busy || !account}>Connect account</button>
      </form>
    </Panel>}
    {editable && legacy.length > 0 && <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => {
      const remaining = [...legacy];
      while (remaining.length) {
        const item = remaining[0];
        await api.request(path + '/posts', { method: 'POST', body: JSON.stringify({ caption: [item.caption, item.tags].filter(Boolean).join('\n').slice(0, 2200) }) });
        remaining.shift();
        localStorage.setItem(browserKey, JSON.stringify(remaining));
        setLegacy([...remaining]);
      }
      setNotice('Browser drafts imported.'); await reload();
    })}>Import {legacy.length} browser drafts</button>}
    <PartnerSocialAutopilot editable={editable} accounts={value.connections.map(account => ({ ...account, platform: names[account.provider] }))} onChanged={reload} />
    <Panel title="Calendar and delivery history">
      {editable && value.posts.some(needsApproval) && <button type="button" className="btn" disabled={busy} onClick={() => approve()}>Approve all planned posts</button>}
      {!value.posts.length && <p className="empty">Saved drafts and scheduled posts appear here.</p>}
      {value.posts.map(post => <article className="social-post-row" key={post.id}>
        <div className="partner-social-post"><div><strong>{post.canceledAt ? 'Skipped or cancelled' : post.scheduledAt ? new Date(post.scheduledAt).toLocaleString() : post.plannedAt ? 'Needs approval · ' + new Date(post.plannedAt).toLocaleString() : 'Draft'}</strong>
          {post.mediaUrl && <small className="muted">Media attached</small>}</div>
          {editable && !post.canceledAt && !post.scheduledAt && <div className="partner-page-actions">
            <button className="btn small" disabled={busy} onClick={() => setDraft({ id: post.id, caption: post.caption, mediaAssetId: post.mediaUrl || '' })}>Edit draft</button>
            {needsApproval(post) && <button type="button" className="btn small primary" disabled={busy} onClick={() => approve([post.id])}>Approve planned post</button>}
            {needsApproval(post) && <button type="button" className="btn small" disabled={busy} onClick={() => void run(async () => {
              await api.request(path + '/autopilot/posts/' + post.id + '/regenerate', { method: 'POST' }); await reload();
            })}>New version</button>}
            {post.plannedAt && <button type="button" className="btn small" disabled={busy} onClick={() => void run(async () => {
              await api.request(path + '/posts/' + post.id + '/cancel', { method: 'POST' }); await reload();
            })}>Skip post</button>}
            {!post.plannedAt && <button className="btn small primary" disabled={busy || !value.connections.length} onClick={() => { setPlanning(post); setWhen(''); setRecipients([]); }}>Schedule</button>}
          </div>}
          {editable && post.deliveries.some(item => item.status === 'SCHEDULED') && <button type="button" className="btn small" disabled={busy}
            onClick={() => { if (window.confirm('Cancel the pending deliveries for this post?')) void run(async () => {
              await api.request(path + '/posts/' + post.id + '/cancel', { method: 'POST' }); await reload();
            }); }}>Cancel pending</button>}
        </div>
        <p className="partner-social-caption">{post.caption}</p>
        {post.deliveries.length > 0 && <ul className="support-list">{post.deliveries.map(item => <li key={item.id}>
          {names[item.connection.provider]} · {item.connection.name} <Badge value={item.status} />
          {item.lastError && <small className="muted"> {item.lastError}</small>}
        </li>)}</ul>}
      </article>)}
    </Panel>
    <dialog ref={dialog} className="partner-voucher-dialog partner-post-dialog" aria-labelledby="social-dialog-title" onClose={clearDialog}>
      <header className="partner-voucher-dialog-header"><h2 id="social-dialog-title">{draft ? 'Edit post draft' : 'Schedule post'}</h2>
        <button type="button" className="btn small" disabled={busy} aria-label="Close post dialog" onClick={clearDialog}>×</button></header>
      {error && open && <ErrorBox error={error} />}
      {draft && <form onSubmit={save} className="partner-growth-fields">
        <label>Caption<textarea required rows={5} maxLength={2200} value={draft.caption} onChange={event => setDraft({ ...draft, caption: event.target.value })} /></label>
        <label>Photo or video<input type="file" accept="image/jpeg,video/mp4" onChange={event => setAttachment(event.target.files?.[0])} /></label>
        {draft.mediaAssetId && <button type="button" className="btn small" onClick={() => setDraft({ ...draft, mediaAssetId: '' })}>Remove attachment</button>}
        <button type="submit" className="btn primary" disabled={busy || !draft.caption.trim()}>Save draft</button>
      </form>}
      {planning && <form onSubmit={schedule} className="partner-growth-fields">
        <p className="partner-social-caption">{planning.caption}</p>
        <DateTimePicker label="Scheduled date and time" required value={when} onChange={setWhen} />
        <small className="muted">Time zone {Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
        <fieldset className="partner-growth-fields"><legend>Publish on</legend>
          {value.connections.map(item => <label className="partner-social-channel" key={item.id}><input type="checkbox" checked={recipients.includes(item.id)}
            onChange={event => setRecipients(previous => event.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))} />{names[item.provider]} · {item.name}</label>)}
        </fieldset>
        <button type="submit" className="btn primary" disabled={busy || !when || !recipients.length}>Approve and schedule</button>
      </form>}
    </dialog>
  </>;
}
