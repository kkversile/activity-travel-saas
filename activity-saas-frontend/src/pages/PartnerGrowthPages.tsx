import { useEffect, useState, type FormEvent } from 'react';
import './midnight-website.css';
import { api, ApiError } from '../api';
import { Badge, ErrorBox, Loading, Panel, money } from '../components/Ui';
import PartnerSocialPage from './PartnerSocial';
import StorefrontLayout, { orderedStorefrontSections, storefrontSectionLabels,
  type StorefrontActivity, type StorefrontContent, type StorefrontSection } from './StorefrontLayout';

const templates = ['Adventure', 'Classic', 'Minimal'] as const;
const colours = [['#0d5e55', 'Teal'], ['#1f4fa3', 'Blue'], ['#b8471f', 'Rust'], ['#6b3fa0', 'Purple'], ['#222222', 'Charcoal']] as const;
export type WorkspaceProps = { workspace: string; readOnly: boolean };
type Draft = {
  heroIntro?: string; heroProductId?: string | null; sectionOrder?: StorefrontSection[];
  logo?: string; contact?: string; faq?: string; policies?: string; whatsapp?: boolean;
  phone?: string; google?: boolean; placeId?: string; slug: string; template: typeof templates[number]; colour: string; tagline: string; about: string; title: string; description: string; productIds: string[] };
type Website = {
  draft: Draft; version: number; url?: string | null; publishedAt?: string | null; name: string; canManage: boolean; verified: boolean;
  gateway: { provider: GatewayProvider; last4: string; mode: 'TEST' | 'LIVE'; webhookUrl?: string } | null; livePaymentsEnabled: boolean;
  products: Item[];
  root?: string; domain?: string; domainToken?: string; domainVerified?: boolean; ai: boolean; googleAvailable: boolean;
  stats?: { visitors: number; bookings: number; receipts: number; sources: { name: string; percent: number }[] };
  orders: { id: string; amount: number; currency: string; status: string; createdAt: string;
    booking?: { bookingCode: string; status: string; cancellation?: { financialState: string; refundEntitlement: string } | null } | null;
    providerPaymentId?: string }[];
};
type ParityConflict = {
  productId: string; productName: string; variantName: string; ratePlanId: string; ratePlanName: string;
  channel: string; channelName: string; serviceDate: string; localStartTime?: string;
  websitePrice: string; channelPrice: string; currency: string; units: number; visitorCategory?: string;
  travellers: { travellerType: string; quantity: number }[];
};
type GatewayProvider = 'RAZORPAY' | 'CASHFREE' | 'PAYU';
const gateways = { RAZORPAY: 'Razorpay', CASHFREE: 'Cashfree', PAYU: 'PayU' } as const;
const gatewayForm = { provider: 'RAZORPAY' as GatewayProvider, mode: 'TEST', keyId: '', secret: '', webhookSecret: '' };
const path = '/vendor/website';

export function PartnerWebsitePage({ workspace, readOnly }: WorkspaceProps & { name: string }) {
  const [site, setSite] = useState<Website>();
  const [draft, setDraft] = useState<Draft>();
  const [gateway, setGateway] = useState(gatewayForm);
  const [gatewayOpen, setGatewayOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [parityConflicts, setParityConflicts] = useState<ParityConflict[]>([]);
  const browserKey = 'voya-new:vendor:' + workspace + ':website';

  useEffect(() => {
    let active = true;
    api.request<Website>(path).then(value => {
      if (!active) return;
      setSite(value);
      let next = value.draft;
      if (!value.version && value.canManage) {
        try {
          const prior = JSON.parse(localStorage.getItem(browserKey) || 'null') as (Partial<Draft> & { hiddenProducts?: string[] }) | null;
          if (prior) {
            const { template, colour, tagline, about, title, description, hiddenProducts } = prior;
            next = { ...next, template: template ?? next.template, colour: colour ?? next.colour, tagline: tagline ?? '',
              about: about ?? '', title: title ?? '', description: description ?? '',
              productIds: value.products.filter(item => !item.paused && !hiddenProducts?.includes(item.id)).map(item => item.id) };
          }
        } catch { /* The current server draft still applies. */ }
      }
      setDraft(next);
    }).catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, [browserKey]);

  async function action(suffix: string, method: string, data: object | undefined, message: string, takeDraft = false) {
    setBusy(true); setError(''); setNotice(''); setParityConflicts([]);
    try {
      const value = await api.request<Website>(path + suffix, { method, ...(data ? { body: JSON.stringify(data) } : {}) });
      setSite(value);
      if (takeDraft) {
        setDraft(value.draft);
        try { localStorage.removeItem(browserKey); } catch { /* Server already saved the draft. */ }
      }
      setGateway(gatewayForm);
      setGatewayOpen(false);
      setNotice(message);
    } catch (cause) {
      setError((cause as Error).message);
      if (cause instanceof ApiError && cause.code === 'WEBSITE_PRICE_PARITY' && Array.isArray(cause.details)) {
        setParityConflicts(cause.details as ParityConflict[]);
      }
    }
    finally { setBusy(false); }
  }
  function save(publish: boolean) {
    if (!site || !draft) return;
    setBusy(true);
    void action(publish ? '/publish' : '', publish ? 'POST' : 'PATCH', { ...draft, version: site.version },
      publish ? 'Website published.' : 'Website draft saved.', true);
  }
  function connect(event: FormEvent) {
    event.preventDefault();
    void action('/gateway', 'POST', gateway, gateway.provider === 'RAZORPAY'
      ? 'Payment credentials verified. Add the webhook in your Razorpay account.'
      : gateways[gateway.provider] + ' credentials verified and connected.');
  }
  const [pages, setPages] = useState(false);
  const [custom, setCustom] = useState<string>();
  const [address, setAddress] = useState<{slug: string; available: boolean}>();
  const [addressError, setAddressError] = useState('');
  const [alternatives, setAlternatives] = useState(false);
  const [preview, setPreview] = useState<'desktop' | 'mobile' | null>(null);
  const [google, setGoogle] = useState<GoogleInfo | null>();
  useEffect(() => {
    if (!site?.canManage || !draft?.slug || readOnly) return;
    const slug = draft.slug;
    let current = true;
    setAddressError('');
    const check = window.setTimeout(() => {
      api.request<{available: boolean}>(path + '/address?slug=' + encodeURIComponent(slug))
        .then(result => { if (current) setAddress({slug, ...result}); })
        .catch(() => { if (current) setAddressError('Check unavailable'); });
    }, 350);
    return () => { current = false; window.clearTimeout(check); };
  }, [draft?.slug, site?.canManage, site?.version, readOnly]);
  useEffect(() => {
    setGoogle(undefined);
    if (!draft?.google || !draft.placeId || !site?.googleAvailable || !site.canManage || readOnly) return;
    let active = true;
    const id = window.setTimeout(() => {
      api.request<GoogleInfo | null>(path + '/google?placeId=' + encodeURIComponent(draft.placeId!))
        .then(row => { if (active) setGoogle(row); }).catch(() => { if (active) setGoogle(null); });
    }, 700);
    return () => { active = false; window.clearTimeout(id); };
  }, [draft?.google, draft?.placeId, site?.googleAvailable, site?.canManage, readOnly]);
  async function upload(file?: File) {
    if (!file) return;
    setError(''); setBusy(true);
    try {
      if (file.size > 5000000 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Choose a JPG, PNG or WebP under 5 MB.');
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 480 / bitmap.width, 240 / bitmap.height);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      change('logo', canvas.toDataURL('image/webp', .94));
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function suggest() {
    setError(''); setBusy(true);
    try {
      const result = await api.request<{description: string; ai: boolean}>(path + '/suggest', {method:'POST',body:JSON.stringify({productIds:draft?.productIds})});
      change('description', result.description);
      setNotice((result.ai ? 'AI' : 'Catalogue') + ' suggestion applied. Review before publishing.');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  if (!site || !draft) return error ? <ErrorBox error={error} /> : <Loading text="Loading your website…" />;
  const editable = site.canManage && !readOnly;
  const selected = new Set(draft.productIds);
  const visible = site.products.filter(item => selected.has(item.id) && !item.paused)
    .sort((a,b) => draft.productIds.indexOf(a.id) - draft.productIds.indexOf(b.id));
  const heroChoices = visible.filter(item => item.imageId);
  const sectionOrder = orderedStorefrontSections(draft.sectionOrder);
  const locked = !editable || busy;
  const domain = custom ?? site.domain ?? '';
  const slug = draft.slug || 'your-name';
  const url = site.domainVerified && site.root ? site.domain : site.root ? slug + '.' + site.root : location.host + import.meta.env.BASE_URL + 'site/' + slug;
  const merchant = gateways[site.gateway?.provider ?? 'RAZORPAY'];
  function openGateway(provider: GatewayProvider) {
    setGateway({ ...gatewayForm, provider, mode: site?.gateway?.mode || 'TEST' });
    setGatewayOpen(true);
    setAlternatives(false);
  }
  const stats = site.stats;
  const top = stats?.sources[0];
  const stale = draft.productIds.filter(id => !visible.some(item => item.id === id));
  const taken = address?.slug === draft.slug && !address.available;
  function change<K extends keyof Draft>(key: K, value: Draft[K]) { setDraft(previous => previous && ({ ...previous, [key]: value })); }
  function field(key: 'tagline'|'title'|'description'|'heroIntro'|'about'|'contact'|'faq'|'policies'|'phone'|'placeId', label: string, max: number, rows?: number) {
    const props = {value: draft?.[key] || '', maxLength: max, disabled: locked};
    return <label className="mw-field">{label}{rows ?
      <textarea {...props} rows={rows} onChange={event => change(key,event.target.value)} /> :
      <input {...props} onChange={event => change(key,event.target.value)} />}</label>;
  }
  function moveSection(index: number, offset: number) {
    const next = [...sectionOrder];
    const to = index + offset;
    if (to < 0 || to >= next.length) return;
    [next[index], next[to]] = [next[to], next[index]];
    change('sectionOrder', next);
  }
  const previewSite: StorefrontContent = {
    ...draft, name: site.name, products: visible,
    phone: draft.whatsapp ? draft.phone : undefined,
    placeId: draft.google ? draft.placeId : undefined,
  };
  const canBook = site.gateway?.mode === 'TEST' || (site.gateway?.mode === 'LIVE' && site.livePaymentsEnabled);
  const sample = <StorefrontLayout site={previewSite} google={google} canBook={canBook} preview />;
  return <div className="midnight-web">
    <header className="partner-page-header"><div><h1>My website</h1><p>Your own booking website, built from your live products. <b>0% commission</b> on bookings made here.</p></div>
      <div className="mw-actions">
        {editable && <button className="btn" disabled={busy} onClick={() => save(false)}>Save draft</button>}
        <button type="button" className="btn" onClick={() => setPreview('desktop')}>Preview</button>
        {site.url && site.publishedAt && <a className="btn" href={site.url} target="_blank" rel="noreferrer">View site</a>}
        {editable && <button className="btn primary" disabled={busy || !site.verified || !draft.slug || taken || !visible.length || !!stale.length} onClick={() => save(true)}>{site.publishedAt ? 'Publish changes' : 'Publish website'}</button>}
      </div>
    </header>
    {preview && <dialog className="mw-dialog" aria-label="Website draft preview"
      ref={node => { if (node && !node.open) node.showModal(); }} onClose={() => setPreview(null)}>
      <div className="mw-preview-toolbar">
        <b>Draft preview</b>
        <div className="mw-actions" role="group" aria-label="Preview width">
          <button className="btn small" aria-pressed={preview === 'desktop'} onClick={() => setPreview('desktop')}>Desktop</button>
          <button className="btn small" aria-pressed={preview === 'mobile'} onClick={() => setPreview('mobile')}>Mobile</button>
        </div>
        <button className="btn small" onClick={() => setPreview(null)}>Close</button>
      </div>
      <div className={'mw-preview-device ' + preview}>{sample}</div>
    </dialog>}
    {!site.verified && <p className="mw-info">Complete business verification before publishing.</p>}
    {!!stale.length && <p className="mw-info">Some selected activities are no longer live. <button className="mw-link" disabled={locked} onClick={() => change('productIds',visible.map(item => item.id))}>Remove unavailable activities</button></p>}
    {error && <ErrorBox error={error} />}
    {parityConflicts.length > 0 && <Panel title="Rates blocking publication">
      <ul className="website-parity-conflicts">
        {parityConflicts.map(rate => <li key={rate.ratePlanId + ':' + rate.channel}>
          <a href={import.meta.env.BASE_URL + 'vendor/products/' + rate.productId + '/edit'}>{rate.productName}</a>
          <span>{rate.variantName} · {rate.ratePlanName}</span>
          <small>{rate.serviceDate}{rate.localStartTime ? ' · ' + rate.localStartTime : ''} · {rate.travellers.map(guest => guest.quantity + ' ' + guest.travellerType.toLowerCase()).join(', ')}
            {rate.units > 1 ? ' · ' + rate.units + ' units' : ''}{rate.visitorCategory ? ' · ' + rate.visitorCategory : ''}</small>
          <strong>Website {money(Number(rate.websitePrice), rate.currency)} · {rate.channelName} {money(Number(rate.channelPrice), rate.currency)}</strong>
        </li>)}
      </ul>
    </Panel>}
    {notice && <p className="alert success" role="status">{notice}</p>}
    <div className="mw-metrics">
      <div className="mw-box"><span>Status</span><div><span className={'mw-state ' + (site.publishedAt ? 'on' : '')}>{site.publishedAt ? 'Live' : 'Not published'}</span></div><small>{site.url?.replace(/^https?:\/\//,'') || url}</small></div>
      <div className="mw-box"><span>Visitors · 30 days</span><strong>{stats?.visitors.toLocaleString('en-IN') ?? '—'}</strong><small>{top ? top.percent + '% from ' + top.name : 'No traffic recorded'}</small></div>
      <div className="mw-box"><span>Direct bookings · 30 days</span><strong>{stats?.bookings ?? '—'}</strong><small>Conversion {stats?.visitors ? (100 * stats.bookings / stats.visitors).toFixed(1) + '%' : '—'}</small></div>
      <div className="mw-box" title="Confirmed payments less completed refunds, before gateway fees"><span>You received · 30 days</span><strong>{stats ? money(stats.receipts) : '—'}</strong><small>0% Voya commission · before gateway fees</small></div>
    </div>
    <div className="mw-columns"><div className="mw-stack">
      <section className="mw-box"><h2>1 · Look</h2>
        <span className="mw-label">Template</span>
        <div className="mw-templates" role="group" aria-label="Site template">{templates.map((label,i) =>
          <button key={label} className="mw-box" disabled={locked} aria-pressed={draft.template === label} onClick={() => change('template',label)}>
            <b>{label}</b><small>{['Big photo header, bold buttons','Clean, text-led, for heritage & tours','Photo grid, for attractions & tickets'][i]}</small>
          </button>)}</div>
        <div className="mw-pair">
          <div><span className="mw-label">Brand colour</span><div className="mw-actions" role="group" aria-label="Brand colour">{colours.map(([colour,label]) =>
            <button key={colour} disabled={locked} className="mw-swatch" aria-label={label} title={label} aria-pressed={draft.colour === colour} style={{background:colour}} onClick={() => change('colour',colour)}/>)}</div></div>
          <div><span className="mw-label">Logo</span>
            <label className="btn small mw-upload">Upload logo<input type="file" disabled={locked} accept="image/png,image/jpeg,image/webp" onChange={event => {void upload(event.target.files?.[0]); event.target.value='';}} /></label>
            {draft.logo ? <button className="mw-link" disabled={locked} onClick={() => change('logo','')}>Remove logo</button> : <small> · or we use your name in your brand colour</small>}</div>
        </div>
        {field('tagline','Hero heading',90)}
        {field('heroIntro','Hero introduction',200,2)}
        {draft.template !== 'Classic' && <label className="mw-field">Hero photo
          <select value={heroChoices.some(item => item.id === draft.heroProductId) ? draft.heroProductId || '' : ''}
            disabled={locked || !heroChoices.length} onChange={event => change('heroProductId',event.target.value || null)}>
            <option value="">First selected activity with a photo</option>
            {heroChoices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>}
      </section>
      <section className="mw-box"><h2>2 · Web address</h2>
        <label className="mw-label" htmlFor="mw-slug">Free Voya address</label>
        <div className="mw-actions">{!site.root && <small>{import.meta.env.BASE_URL}site/</small>}
          <input id="mw-slug" aria-label="Site address" maxLength={48} disabled={locked} value={draft.slug} placeholder="your-name" onChange={event => change('slug',event.target.value.trim().toLowerCase())}/>
          {site.root && <span>.{site.root}</span>}
          {draft.slug && editable && <span role="status" className={'mw-state ' + (address?.slug === draft.slug && address.available ? 'on' : '')}>
            {addressError || (address?.slug !== draft.slug ? 'Checking…' : taken ? 'Unavailable' : 'Available')}</span>}
        </div>
        {taken && <small>Choose an unused name with 3–48 letters, digits or hyphens.</small>}
        <label className="mw-label mw-space" htmlFor="mw-custom">Your own domain (optional)</label>
        <div className="mw-actions"><input id="mw-custom" disabled={locked || !site.root} maxLength={253} placeholder="e.g. www.bluemountainmunnar.com" value={domain} onChange={event => setCustom(event.target.value.trim().toLowerCase())}/>
          <button className="btn small" disabled={locked || !site.version || !domain || !site.root} onClick={() => void action('/domain','POST',{domain},'Domain status refreshed.')}>{site.domain === domain ? 'Check DNS' : 'Connect'}</button>
          {site.domain && <button className="mw-link" disabled={locked} onClick={() => {if(window.confirm('Disconnect this domain?')) {setCustom(''); void action('/domain','POST',{domain:''},'Domain disconnected.');}}}>Disconnect</button>}</div>
        {site.domain && site.root ? site.domainVerified ? <p><span className="mw-state on">DNS verified</span> {site.domain}</p> :
          <div className="mw-info">Add both DNS records. Voya checks these automatically every 15 minutes.
            <br/>CNAME · {site.domain} → sites.{site.root}<br/>TXT · _voya.{site.domain} → {site.domainToken}
          </div> : <small>{!site.root ? 'Custom domains need hosting setup. Your free Voya site address works here.' : !site.version ? 'Save a draft before connecting a domain.' : 'Your free Voya address works without a custom domain.'}</small>}
        {editable && site.publishedAt && <p><button className="mw-link" disabled={busy} onClick={() => {
          if (window.confirm('Take this site offline? Existing bookings remain accessible in Bookings.')) void action('/unpublish', 'POST', undefined, 'Website unpublished.');
        }}>Unpublish site</button></p>}
      </section>
      <section className="mw-box"><h2>3 · Payments <span className={'mw-state ' + (site.gateway ? 'on' : '')}>{site.gateway ? site.gateway.mode === 'TEST' ? 'Connected · test' : 'Connected' : 'Disconnected'}</span></h2>
        <p>Guests pay into <b>your own {merchant} account</b>{site.gateway && ' (••••' + site.gateway.last4 + ')'}. Money reaches you directly. Voya never holds it.</p>
        <p><small>{merchant} charges the gateway fee. Voya charges 0% on website bookings. Refunds follow your cancellation policy automatically.</small></p>
        {!site.version && <p><small>Save a website draft to connect payments.</small></p>}
        <div className="mw-actions">
          <button className="btn small" disabled={locked || !site.version} onClick={() => gatewayOpen ? setGatewayOpen(false) : openGateway(site.gateway?.provider ?? 'RAZORPAY')}>{site.gateway ? 'Change account' : 'Connect Razorpay'}</button>
          <button className="btn small" disabled={locked || !site.version} aria-expanded={alternatives} onClick={() => setAlternatives(!alternatives)}>Use another gateway</button>
        </div>
        {alternatives && <div className="mw-actions mw-space" aria-label="Other gateways">{(Object.keys(gateways) as GatewayProvider[])
          .filter(provider => provider !== (site.gateway?.provider ?? 'RAZORPAY')).map(provider =>
            <button className="btn small" key={provider} disabled={locked} onClick={() => openGateway(provider)}>{gateways[provider]}</button>)}</div>}
          {site.gateway?.webhookUrl && <label className="partner-growth-fields">Webhook URL<input readOnly value={site.gateway.webhookUrl} /></label>}
          {gatewayOpen && editable && <form className="partner-growth-fields" onSubmit={connect}>
            <h3>Connect {gateways[gateway.provider]}</h3>
            {gateway.provider !== 'RAZORPAY' && <label>Environment<select value={gateway.mode} onChange={event => setGateway({ ...gateway, mode: event.target.value })}>
              <option value="TEST">Test</option><option value="LIVE" disabled={!site.livePaymentsEnabled}>Live</option>
            </select></label>}
            <label>{gateway.provider === 'CASHFREE' ? 'Client ID' : 'Merchant key'}<input required value={gateway.keyId} onChange={event => setGateway({ ...gateway, keyId: event.target.value.trim() })} /></label>
            <label>{gateway.provider === 'CASHFREE' ? 'Client secret' : gateway.provider === 'PAYU' ? 'Merchant salt' : 'Key secret'}<input required type="password" autoComplete="new-password" value={gateway.secret} onChange={event => setGateway({ ...gateway, secret: event.target.value })} /></label>
            {gateway.provider === 'RAZORPAY' && <label>Webhook secret<input required type="password" autoComplete="new-password" value={gateway.webhookSecret} onChange={event => setGateway({ ...gateway, webhookSecret: event.target.value })} /></label>}
            <button className="btn primary" disabled={busy}>Verify and connect</button>
          </form>}
          {site.gateway && editable && <button type="button" className="btn small" disabled={busy} onClick={() => {
            if (window.confirm('Disconnect ' + merchant + ' for new checkouts?')) void action('/gateway/disconnect', 'POST', undefined, merchant + ' disconnected.');
          }}>Disconnect payments</button>}
      </section>
      <section className="mw-box"><h2>4 · Products on your site</h2>
        <p><small>Only live products can be shown. Prices and availability come from Voya, so nothing gets double-booked.</small></p>
        {!site.products.length && <p>Publish an activity through QC to add it here.</p>}
        {site.products.map(item => <div className="mw-row" key={item.id}>
          <span>{item.name}<small>{item.paused ? 'Paused: hidden until you resume it' : priceLabel(item)}</small></span>
          <label><input type="checkbox" aria-label={item.name} checked={selected.has(item.id)} disabled={locked || item.paused}
            onChange={event => change('productIds',event.target.checked ? [...selected,item.id] : draft.productIds.filter(id => id !== item.id))}/> Show</label>
        </div>)}
        <div className="mw-info">Price rule: your website price can't be lower than the price agents and MakeMyTrip see. It can be the same, and website-only add-ons or free extras are fine.</div>
      </section>
      <section className="mw-box"><h2>5 · Pages, contact &amp; Google</h2>
        <details className="mw-section-tools">
          <summary>Page section order</summary>
          <p><small>The navigation follows this order. Empty About and Contact sections stay hidden.</small></p>
          <ol aria-label="Website section order">{sectionOrder.map((section,index) => <li className="mw-row" key={section}>
            <span>{storefrontSectionLabels[section]}</span>
            <div className="mw-actions">
              <button className="btn small" aria-label={'Move ' + storefrontSectionLabels[section] + ' up'}
                disabled={locked || index === 0} onClick={() => moveSection(index,-1)}>↑</button>
              <button className="btn small" aria-label={'Move ' + storefrontSectionLabels[section] + ' down'}
                disabled={locked || index === sectionOrder.length - 1} onClick={() => moveSection(index,1)}>↓</button>
            </div>
          </li>)}</ol>
        </details>
        <div className="mw-row"><span>About us<small>From your business profile. Edit anytime.</small></span><button className="btn small" aria-expanded={pages} onClick={() => setPages(!pages)}>{pages ? 'Done' : 'Edit'}</button></div>
        {pages && <div>{field('about','About us',1000,4)}{field('contact','Public contact details',160)}{field('faq','FAQ',1500,4)}{field('policies','Policies',1500,4)}</div>}
        <label className="mw-row"><span>WhatsApp chat button<small>{draft.phone || 'Add a public contact number'}</small></span><input type="checkbox" aria-label="WhatsApp button" disabled={locked} checked={!!draft.whatsapp} onChange={event => change('whatsapp',event.target.checked)}/></label>
        {draft.whatsapp && field('phone','WhatsApp number including country code',24)}
        <label className="mw-row"><span>Show Google reviews &amp; map<small>From your Google Business Profile</small></span><input type="checkbox" disabled={locked} checked={!!draft.google} aria-label="Google reviews" onChange={event => change('google',event.target.checked)}/></label>
        {draft.google && <>{field('placeId','Google Place ID',255)}<small>{!site.googleAvailable ? 'Google Maps will open in a new tab. Inline ratings require Google Places setup.' : google === null ? 'No Google rating found. Check the Place ID.' : google?.name}</small></>}
        {field('title','Google search title',60)}
        {field('description','Google search description',160,3)}
        <small>Max 160 characters. {site.ai ? 'AI' : 'Catalogue'} suggestion · <button disabled={locked} className="mw-link" onClick={() => void suggest()}>use it</button></small>
      </section>
    </div>
    <div className="mw-stack mw-sticky">
      <section className="mw-preview-shell" aria-label="Website preview">
        <div className="mw-preview-toolbar"><span>Draft preview</span><button className="btn small" onClick={() => setPreview('desktop')}>Expand preview</button></div>
        <div className="mw-url">{url}</div>
        <div className="mw-preview-mini" inert>{sample}</div>
      </section>
      <section className="mw-box"><h2>Where visitors come from</h2>
        {!top && <small>Traffic sources will appear after the first visit.</small>}
        {stats?.sources.map(source => <div className="mw-source" key={source.name}><span>{source.name}</span><div><i style={{width:source.percent+'%'}}/></div><span>{source.percent}%</span></div>)}
      </section>
        {editable && <Panel title="Website payment history">
          {!site.orders.length ? <p className="empty">No confirmed payments yet.</p> :
            <ul className="support-messages">{site.orders.map(item => <li key={item.id}><b>{item.booking?.bookingCode ?? item.providerPaymentId}</b>
              <p>{money(item.amount / 100, item.currency)} · <Badge value={item.booking?.status || item.status} /></p>
              {item.booking?.cancellation && <small>Refund {money(Number(item.booking.cancellation.refundEntitlement), item.currency)} · <Badge value={item.booking.cancellation.financialState} /></small>}</li>)}</ul>}
        </Panel>}
      </div>
    </div>
  </div>;
}

export { PartnerSocialPage };
type GoogleInfo = {name?: string; rating?: number; count?: number; url?: string};
type Item = StorefrontActivity & { paused: boolean };
const priceLabel = (item: Item) => item.price != null ? 'From ' + money(item.price) : 'Check availability';
