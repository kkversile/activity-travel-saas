import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type ProductListingResponse } from '../api';
import { ErrorBox, Loading, Panel, money } from '../components/Ui';

const templates = [
  ['Adventure', 'Large headline and featured activities'],
  ['Classic', 'A simple introduction and activity list'],
  ['Minimal', 'A compact activity grid'],
] as const;
const colours = [['#0d5e55', 'Teal'], ['#1f4fa3', 'Blue'], ['#b8471f', 'Rust'], ['#6b3fa0', 'Purple'], ['#222222', 'Charcoal']] as const;
const channels = ['Instagram', 'Facebook Page', 'Google Business Profile', 'YouTube'];
const storageKey = (workspace: string, feature: string) => 'voya-new:vendor:' + workspace + ':' + feature;
type WebsiteDraft = { template: typeof templates[number][0]; colour: typeof colours[number][0]; tagline: string; about: string; title: string; description: string; hiddenProducts: string[] };
type SocialDraft = { id: string; date: string; time: string; caption: string; tags: string; channels: string[] };
type WorkspaceProps = { workspace: string; readOnly: boolean };

function loadDraft<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
  catch { return fallback; }
}
function storeDraft<T>(key: string, value: T) {
  localStorage.setItem(key, JSON.stringify(value));
}

export function PartnerWebsitePage({ workspace, readOnly, name }: WorkspaceProps & { name: string }) {
  const key = storageKey(workspace, 'website');
  const [draft, setDraft] = useState<WebsiteDraft>(() => loadDraft(key, {
    template: 'Adventure', colour: '#0d5e55', tagline: '', about: '', title: '', description: '', hiddenProducts: [],
  }));
  const [listings, setListings] = useState<ProductListingResponse['items']>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const preview = useRef<HTMLElement>(null);
  useEffect(() => {
    let active = true;
    api.request<ProductListingResponse>('/products/listing?status=LIVE&limit=100').then(value => { if (active) setListings(value.items); })
      .catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, []);
  function change<T extends keyof WebsiteDraft>(field: T, value: WebsiteDraft[T]) {
    setDraft(previous => ({ ...previous, [field]: value }));
    setNotice('');
  }
  function save() {
    if (readOnly) return;
    try {
      storeDraft(key, draft);
      setNotice('Website draft saved in this browser.');
    } catch { setError('The browser could not save your website draft.'); }
  }
  const visible = (listings ?? []).filter(product => !draft.hiddenProducts.includes(product.id));
  return <>
    <header className="partner-page-header"><div><h1>My website</h1><p>Design a website preview from your live products.</p></div>
      <div className="partner-page-actions"><button type="button" className="btn" onClick={() => { preview.current?.scrollIntoView({ block: 'start' }); preview.current?.focus({ preventScroll: true }); }}>View preview</button>
        {!readOnly && <button type="button" className="btn primary" onClick={save}>Save draft</button>}</div>
    </header>
    {error && <ErrorBox error={error} />}
    {notice && <p className="alert success" role="status">{notice}</p>}
    <div className="kpi-row four">
      <div className="kpi-card"><span>Website status</span><strong>Draft</strong><small>Preview in this browser</small></div>
      <div className="kpi-card"><span>Published products</span><strong>{listings?.length ?? '—'}</strong></div>
      <div className="kpi-card"><span>Products in preview</span><strong>{listings ? visible.length : '—'}</strong></div>
      <div className="kpi-card"><span>Website checkout</span><strong>Unavailable</strong><small>Requires a publishing and payment connection</small></div>
    </div>
    <div className="partner-page-grid partner-growth-grid">
      <div className="partner-page-column">
        <Panel title="Look">
          <fieldset disabled={readOnly} className="partner-growth-fields">
            <legend className="sr-only">Website appearance</legend>
            <span>Template</span><div className="partner-template-options">
              {templates.map(([label, description]) => <button key={label} type="button" aria-pressed={draft.template === label} onClick={() => change('template', label)}><b>{label}</b><small>{description}</small></button>)}
            </div>
            <span>Brand colour</span><div className="partner-colour-options" role="group" aria-label="Brand colour">
              {colours.map(([colour, label]) => <button key={colour} type="button" title={label} aria-label={label} aria-pressed={colour === draft.colour} style={{ background: colour }} onClick={() => change('colour', colour)} />)}
            </div>
            <label>Tagline<input value={draft.tagline} maxLength={90} onChange={event => change('tagline', event.target.value)} /></label>
          </fieldset>
        </Panel>
        <Panel title="Products on your site">
          {!listings && !error && <Loading text="Loading live products…" />}
          {listings?.length === 0 && <p className="muted">Publish a product to include it in this preview.</p>}
          <div className="partner-growth-checks">
            {listings?.map(product => <label key={product.id}><span>{product.experienceName}</span><input type="checkbox" disabled={readOnly} checked={!draft.hiddenProducts.includes(product.id)}
              onChange={event => change('hiddenProducts', event.target.checked ? draft.hiddenProducts.filter(id => id !== product.id) : [...draft.hiddenProducts, product.id])} /></label>)}
          </div>
        </Panel>
        <Panel title="Pages and search preview">
          <fieldset disabled={readOnly} className="partner-growth-fields">
            <legend className="sr-only">Website content</legend>
            <label>About us<textarea value={draft.about} rows={3} maxLength={1000} onChange={event => change('about', event.target.value)} /></label>
            <label>Search title<input value={draft.title} maxLength={60} onChange={event => change('title', event.target.value)} /></label>
            <label>Search description<textarea value={draft.description} rows={2} maxLength={160} onChange={event => change('description', event.target.value)} /></label>
          </fieldset>
        </Panel>
      </div>
      <section className="partner-website-preview" tabIndex={-1} ref={preview} aria-label="Website preview">
        <div className="partner-preview-label">Website preview</div>
        <div className={'partner-website-heading ' + draft.template.toLowerCase()} style={{ borderColor: draft.colour }}>
          <b style={{ color: draft.colour }}>{draft.title || name}</b><h2>{draft.tagline || 'Activities and experiences'}</h2>
        </div>
        <div className={'partner-website-list ' + draft.template.toLowerCase()}>
          {visible.map(product => <article key={product.id}><strong>{product.experienceName}</strong>
            <small>{[product.destination, product.startingPrice != null ? 'From ' + money(product.startingPrice, product.startingPriceCurrency || 'INR') : ''].filter(Boolean).join(' · ')}</small>
          </article>)}
          {!visible.length && <p className="muted">This preview has no activities yet.</p>}
        </div>
        {(draft.about || draft.description) && <p className="partner-website-about">{draft.about || draft.description}</p>}
      </section>
    </div>
  </>;
}

export function PartnerSocialPage({ workspace, readOnly }: WorkspaceProps) {
  const key = storageKey(workspace, 'social');
  const [posts, setPosts] = useState<SocialDraft[]>(() => loadDraft(key, []));
  const [draft, setDraft] = useState<SocialDraft>();
  const [tab, setTab] = useState('Calendar');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const editor = useRef<HTMLDialogElement>(null);
  const open = Boolean(draft);
  useEffect(() => {
    if (open && !editor.current?.open) editor.current?.showModal();
    else if (!open && editor.current?.open) editor.current.close();
  }, [open]);
  function save(event: FormEvent) {
    event.preventDefault();
    if (readOnly || !draft || !draft.caption.trim()) return;
    const next = [...posts.filter(post => post.id !== draft.id), { ...draft, caption: draft.caption.trim(), tags: draft.tags.trim() }];
    try {
      storeDraft(key, next);
      setPosts(next);
      setDraft(undefined);
      setNotice('Post draft saved in this browser.');
      setError('');
    } catch { setError('The browser could not save your post draft.'); }
  }
  const sorted = [...posts].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const emptyPost = () => ({ id: crypto.randomUUID(), date: '', time: '', caption: '', tags: '', channels: [] });
  return <>
    <header className="partner-page-header"><div><h1>Social media</h1><p>Plan post drafts and captions for your social channels.</p></div>
      {!readOnly && <button type="button" className="btn primary" onClick={() => setDraft(emptyPost())}>New post draft</button>}
    </header>
    <div className="kpi-row four">{channels.map(channel => <div key={channel} className="kpi-card"><span>{channel}</span><strong className="partner-integration-status">Disconnected</strong></div>)}</div>
    <div className="partner-reference-tabs" role="group" aria-label="Social media views">
      {['Calendar', 'Autopilot settings', 'Photos & videos', 'Results'].map(label =>
        <button key={label} type="button" aria-pressed={tab === label} onClick={() => setTab(label)}>{label}{label === 'Calendar' && <small>{posts.length}</small>}</button>)}
    </div>
    {notice && <p className="alert success" role="status">{notice}</p>}
    {tab === 'Calendar' && <div className="partner-page-column">
      {!sorted.length && <Panel><p className="empty">Your post drafts will appear here. They stay in this browser until social publishing is available.</p></Panel>}
      {sorted.map(post => <Panel key={post.id}>
        <div className="partner-social-post"><div><strong>{post.date ? post.date + (post.time ? ' · ' + post.time : '') : 'Unscheduled draft'}</strong>
          <span className="muted">{post.channels.join(' · ')}</span></div>
          {!readOnly && <button type="button" className="btn small" onClick={() => setDraft(post)}>Edit draft</button>}</div>
        <p className="partner-social-caption">{post.caption}</p>{post.tags && <p className="muted">{post.tags}</p>}
      </Panel>)}
    </div>}
    {tab === 'Autopilot settings' && <Panel title="Autopilot settings"><p>Social account connections and automated publishing are unavailable. You can prepare posts manually in Calendar.</p></Panel>}
    {tab === 'Photos & videos' && <Panel title="Photos & videos"><p>Manage your listing media from Products. A shared social media library is unavailable.</p></Panel>}
    {tab === 'Results' && <Panel title="Results"><p>Results will appear when a connected social account publishes a post.</p></Panel>}
    <dialog className="partner-voucher-dialog partner-post-dialog" aria-labelledby="partner-post-title" ref={editor} onClose={() => setDraft(undefined)}>
      {draft && <form className="partner-growth-fields" onSubmit={save}>
        <header className="partner-voucher-dialog-header"><h2 id="partner-post-title">Edit post draft</h2><button type="button" className="btn small" aria-label="Close post editor" onClick={() => setDraft(undefined)}>×</button></header>
        {error && <ErrorBox error={error} />}
        <label>Caption<textarea required rows={5} maxLength={2200} value={draft.caption} onChange={event => setDraft({ ...draft, caption: event.target.value })} /></label>
        <label>Hashtags<input maxLength={500} value={draft.tags} onChange={event => setDraft({ ...draft, tags: event.target.value })} /></label>
        <div className="partner-post-time">
          <label>Planned date<input type="date" value={draft.date} onChange={event => setDraft({ ...draft, date: event.target.value })} /></label>
          <label>Planned time<input type="time" value={draft.time} onChange={event => setDraft({ ...draft, time: event.target.value })} /></label>
        </div>
        <fieldset className="partner-growth-fields"><legend>Channels</legend>
          {channels.map(channel => <label key={channel} className="partner-social-channel"><input type="checkbox" checked={draft.channels.includes(channel)} onChange={event => setDraft({ ...draft, channels: event.target.checked ? [...draft.channels, channel] : draft.channels.filter(value => value !== channel) })} />{channel}</label>)}
        </fieldset>
        <button type="submit" className="btn primary" disabled={!draft.caption.trim()}>Save draft</button>
      </form>}
    </dialog>
  </>;
}
