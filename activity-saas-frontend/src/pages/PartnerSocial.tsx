import { DateTimePicker } from '../components/DateTimePicker';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, Panel } from '../components/Ui';
import PartnerSocialAutopilot from './PartnerSocialAutopilot';
import type { WorkspaceProps } from './PartnerGrowthPages';
import './midnight-social.css';

const path = '/vendor/social';
const names = { INSTAGRAM: 'Instagram', FACEBOOK: 'Facebook Page', GOOGLE_BUSINESS: 'Google Business Profile', YOUTUBE: 'YouTube Shorts' };
const tabs = ['Calendar', 'Autopilot settings', 'Photos & videos', 'Results'] as const;
const dateLabel = (date: string) => new Intl.DateTimeFormat(undefined, {
  weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
}).format(new Date(date));
type Provider = keyof typeof names;
type Account = { id: string; name: string; provider: Provider };
type Post = { id: string; caption: string; mediaUrl: string | null; scheduledAt: string | null; canceledAt: string | null; plannedAt?: string | null;
  deliveries: { id: string; status: string; lastError?: string; externalId?: string; connection: Account }[] };
type Attachment = { id: string; mimeType: string; createdAt: string };
type Overview = { canManage: boolean; providers: { provider: Provider; configured: boolean }[]; connections: Account[]; posts: Post[];
  media: Attachment[]; results: { status: string; count: number }[] };
type Selection = { provider: Provider; targets: { id: string; name: string }[] };
const fresh = { id: '', caption: '', mediaAssetId: '' };

function PostMedia({ id, postId, label }: { id?: string | null; postId?: string; label: string }) {
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    setPreview(undefined);
    if (!id) return;
    let active = true;
    let url: string | undefined;
    const query = postId ? '?postId=' + encodeURIComponent(postId) : '';
    void api.blob(path + '/attachments/' + encodeURIComponent(id) + '/content' + query).then(blob => {
      if (!active || !blob.type.startsWith('image/')) return;
      url = URL.createObjectURL(blob);
      setPreview(url);
    }).catch(() => {});
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [id, postId]);
  return <div className="ms-thumb">
    {preview ? <img src={preview} alt={label} /> : <span>{label}</span>}
  </div>;
}

function postState(post: Post) {
  if (post.deliveries.length && post.deliveries.every(item => item.status === 'POSTED')) return 'Posted';
  if (post.deliveries.some(item => item.status === 'NEEDS_REVIEW' || item.status === 'FAILED')) return 'Needs review';
  if (post.deliveries.some(item => item.status === 'SENDING')) return 'Publishing';
  if (post.canceledAt || post.deliveries.some(item => item.status === 'CANCELED')) return 'Skipped';
  if (post.scheduledAt) return 'Scheduled';
  return post.plannedAt ? 'Needs approval' : 'Draft';
}

export default function PartnerSocialPage({ workspace, readOnly }: WorkspaceProps) {
  const [value, setValue] = useState<Overview>();
  const [tab, setTab] = useState(0);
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
  const [filter, setFilter] = useState<'all' | 'needs-approval'>('all');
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
  function uploadLibrary(file: File) {
    void run(async () => {
      const data = new FormData(); data.append('file', file);
      await api.request(path + '/attachments', { method: 'POST', body: data });
      await reload(); setNotice('Media added.');
    });
  }
  function focusTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = ({ ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 } as Record<string, number>)[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setTab(next);
    document.getElementById('social-tab-' + next)?.focus();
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
  const approvalCount = value.posts.filter(needsApproval).length;
  const media = value.media ?? [];
  const count = (...statuses: string[]) => (value.results ?? [])
    .filter(result => statuses.includes(result.status)).reduce((total, result) => total + result.count, 0);
  return <div className="midnight-social">
    <header className="partner-page-header"><div><h1>Social media</h1>
      <p>Plan and publish posts on your social accounts using your activity photos and videos. Review drafts before they go out.</p></div>
      <div className="partner-page-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void run(reload)}>Refresh status</button>
        {editable && <button type="button" className={approvalCount ? 'btn' : 'btn primary'} disabled={busy}
          onClick={() => setDraft(fresh)}>New post draft</button>}
        {editable && approvalCount > 0 && <button type="button" className="btn primary" disabled={busy}
          onClick={() => approve()}>Approve all ({approvalCount})</button>}
      </div>
    </header>
    {error && !open && <ErrorBox error={error} />}
    {notice && <p className="alert success" role="status">{notice}</p>}
    <div className="ms-accounts">
      {(Object.keys(names) as Provider[]).map(provider => {
        const configured = value.providers.some(item => item.provider === provider && item.configured);
        const accounts = value.connections.filter(item => item.provider === provider);
        return <section key={provider} className="ms-box ms-account">
          <h2>{names[provider]}</h2>
          {accounts.map(item => <div key={item.id} className="ms-connected">
            <strong>{item.name}</strong>
            <span className={configured ? 'ms-state success' : 'ms-state warning'}>{configured ? 'Connected' : 'Setup required'}</span>
            {editable && <button type="button" className="btn small" disabled={busy}
              onClick={() => { if (window.confirm('Disconnect ' + item.name + ' and cancel its pending posts?')) void run(async () => {
                await api.request(path + '/connections/' + item.id + '/disconnect', { method: 'POST' }); await reload();
              }); }}>Disconnect</button>}
          </div>)}
          {!accounts.length && <p className="ms-muted">{configured ? 'Not connected' : 'Setup required'}</p>}
          {editable && configured && <button type="button" className="btn small primary" disabled={busy}
            onClick={() => void run(async () => {
              const result = await api.request<{ url: string }>(path + '/oauth/' + provider, { method: 'POST' });
              window.location.assign(result.url);
            })}>Connect<span className="ms-visually-hidden"> {names[provider]}</span></button>}
        </section>;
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
    <div className="ms-tabs" role="tablist" aria-label="Social media views">
      {tabs.map((label, index) => <button key={label} type="button" role="tab" id={'social-tab-' + index}
        aria-controls={'social-panel-' + index} aria-selected={tab === index} tabIndex={tab === index ? 0 : -1}
        onClick={() => setTab(index)} onKeyDown={event => focusTab(event, index)}>
        {label}{index === 0 && approvalCount > 0 && <span className="ms-state warning">{approvalCount} to approve</span>}
      </button>)}
    </div>

    <div role="tabpanel" id="social-panel-0" aria-labelledby="social-tab-0" tabIndex={0} hidden={tab !== 0}>
      {approvalCount > 0 && <div className="ms-filter">
        <button type="button" className="btn small" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All posts</button>
        <button type="button" className="btn small" aria-pressed={filter === 'needs-approval'}
          onClick={() => setFilter('needs-approval')}>Needs approval</button>
      </div>}
      {value.posts.length === 0 && <section className="ms-box ms-empty"><h2>Your calendar is empty</h2>
        <p>Saved drafts, planned posts and scheduled deliveries appear here.</p>
        {editable && <button className="btn small primary" disabled={busy} onClick={() => setDraft(fresh)}>Create a draft</button>}
      </section>}
      <div className="ms-posts">
        {value.posts.filter(post => filter === 'all' || !approvalCount || needsApproval(post)).map(post => {
          const state = postState(post);
          const date = post.scheduledAt || post.plannedAt;
          return <article className={'ms-box ms-post' + (post.mediaUrl ? ' has-media' : '')} key={post.id}>
            {post.mediaUrl && <PostMedia id={post.mediaUrl} postId={post.id} label="Post attachment" />}
            <div>
              <div className="ms-post-heading">
                {date && <strong>{dateLabel(date)}</strong>}
                <span className={'ms-state ' + (state === 'Posted' ? 'success' : state === 'Scheduled' ? 'info' :
                  state === 'Needs approval' || state === 'Needs review' ? 'warning' : '')}>{state}</span>
              </div>
              <p className="partner-social-caption">{post.caption}</p>
              {post.deliveries.length > 0 && <ul className="ms-deliveries">
                {post.deliveries.map(item => <li key={item.id}>
                  <span>{names[item.connection.provider]} · {item.connection.name}</span><Badge value={item.status} />
                  {item.externalId && <small className="ms-muted">Post ID {item.externalId}</small>}
                  {item.lastError && <small className="ms-muted">{item.lastError}</small>}
                </li>)}
              </ul>}
              {editable && !post.canceledAt && !post.scheduledAt && <div className="partner-page-actions">
                {needsApproval(post) && <button type="button" className="btn small primary" disabled={busy}
                  onClick={() => approve([post.id])}>Approve</button>}
                {!post.plannedAt && <button className="btn small primary" disabled={busy || !value.connections.length}
                  onClick={() => { setPlanning(post); setWhen(''); setRecipients([]); }}>Schedule</button>}
                <button className="btn small" disabled={busy} onClick={() =>
                  setDraft({ id: post.id, caption: post.caption, mediaAssetId: post.mediaUrl || '' })}>Edit</button>
                {needsApproval(post) && <button type="button" className="btn small" disabled={busy} onClick={() => void run(async () => {
                  await api.request(path + '/autopilot/posts/' + post.id + '/regenerate', { method: 'POST' }); await reload();
                })}>New version</button>}
                <button type="button" className="btn small" disabled={busy} onClick={() => void run(async () => {
                  await api.request(path + '/posts/' + post.id + '/cancel', { method: 'POST' }); await reload();
                })}>Skip</button>
              </div>}
              {editable && post.deliveries.some(item => item.status === 'SCHEDULED') && <button type="button" className="btn small" disabled={busy}
                onClick={() => { if (window.confirm('Cancel the pending deliveries for this post?')) void run(async () => {
                  await api.request(path + '/posts/' + post.id + '/cancel', { method: 'POST' }); await reload();
                }); }}>Cancel pending</button>}
            </div>
          </article>;
        })}
      </div>
      <p className="ms-muted ms-calendar-hint">Autopilot posts that need approval are skipped if they’re still unapproved two hours before the scheduled time.</p>
    </div>

    <div role="tabpanel" id="social-panel-1" aria-labelledby="social-tab-1" tabIndex={0} hidden={tab !== 1}>
      <PartnerSocialAutopilot editable={editable} accounts={value.connections.map(account => ({ ...account, platform: names[account.provider] }))} onChanged={reload} />
    </div>

    <section className="ms-box" role="tabpanel" id="social-panel-2" aria-labelledby="social-tab-2" tabIndex={0} hidden={tab !== 2}>
      <div className="ms-section-heading"><h2>Your media library</h2>
        {editable && <label className="btn small primary ms-upload">Upload
          <input type="file" aria-label="Upload a photo or video" accept="image/jpeg,video/mp4" disabled={busy}
            onChange={event => {
              const file = event.target.files?.[0];
              if (file) uploadLibrary(file);
              event.target.value = '';
            }} />
        </label>}
      </div>
      <p className="ms-muted">Use JPEG photos for Facebook and Instagram. MP4 videos can be used for YouTube.</p>
      {media.length === 0 && <p>Uploaded photos and videos appear here.</p>}
      <div className="ms-library">{tab === 2 && media.map(asset => <article key={asset.id}>
        <PostMedia id={asset.mimeType === 'image/jpeg' ? asset.id : undefined} label={asset.mimeType === 'image/jpeg' ? 'Photo' : 'Video'} />
        <small className="ms-muted">{new Date(asset.createdAt).toLocaleDateString()}</small>
        {editable && <button className="btn small" disabled={busy}
          onClick={() => setDraft({ ...fresh, mediaAssetId: asset.id })}>Use in draft</button>}
      </article>)}</div>
    </section>

    <div role="tabpanel" id="social-panel-3" aria-labelledby="social-tab-3" tabIndex={0} hidden={tab !== 3}>
      <h2>Delivery results · Last 30 days</h2>
      <div className="ms-accounts">
        {([['Published', count('POSTED')], ['Needs review', count('NEEDS_REVIEW', 'FAILED')],
          ['Cancelled', count('CANCELED')], ['Pending', count('SCHEDULED', 'SENDING')]] as const).map(([label, total]) =>
          <div className="ms-box ms-result" key={label}><span className="ms-muted">{label}</span><strong>{total}</strong></div>)}
      </div>
      <section className="ms-box ms-recent">
        <h2>Recent published posts</h2>
        {!value.posts.some(post => post.deliveries.some(item => item.status === 'POSTED')) && <p>No posts have been published yet.</p>}
        {value.posts.filter(post => post.deliveries.some(item => item.status === 'POSTED')).slice(0, 10).map(post =>
          <div className="ms-recent-row" key={post.id}><span>{post.caption}</span>
            <span className="ms-muted">{[...new Set(post.deliveries.filter(item => item.status === 'POSTED').map(item => names[item.connection.provider]))].join(' · ')}</span>
          </div>)}
      </section>
    </div>

    <dialog ref={dialog} className="partner-voucher-dialog partner-post-dialog" aria-labelledby="social-dialog-title" onClose={clearDialog}>
      <header className="partner-voucher-dialog-header"><h2 id="social-dialog-title">{draft ? 'Edit post draft' : 'Schedule post'}</h2>
        <button type="button" className="btn small" disabled={busy} aria-label="Close post dialog" onClick={clearDialog}>×</button></header>
      {error && open && <ErrorBox error={error} />}
      {draft && <form onSubmit={save} className="partner-growth-fields">
        <label>Caption<textarea required rows={5} maxLength={2200} value={draft.caption} onChange={event => setDraft({ ...draft, caption: event.target.value })} /></label>
        <label>Photo or video<input type="file" accept="image/jpeg,video/mp4" onChange={event => setAttachment(event.target.files?.[0])} /></label>
        {draft.mediaAssetId && <PostMedia key={draft.mediaAssetId} id={draft.mediaAssetId} postId={draft.id || undefined} label="Draft attachment" />}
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
  </div>;
}
