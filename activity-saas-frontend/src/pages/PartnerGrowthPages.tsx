import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { Badge, ErrorBox, Loading, Panel, money } from '../components/Ui';
import PartnerSocialPage from './PartnerSocial';

const templates = ['Adventure', 'Classic', 'Minimal'] as const;
const colours = [['#0d5e55', 'Teal'], ['#1f4fa3', 'Blue'], ['#b8471f', 'Rust'], ['#6b3fa0', 'Purple'], ['#222222', 'Charcoal']] as const;
export type WorkspaceProps = { workspace: string; readOnly: boolean };
type Draft = { slug: string; template: typeof templates[number]; colour: string; tagline: string; about: string; title: string; description: string; productIds: string[] };
type Website = {
  draft: Draft; version: number; url?: string | null; publishedAt?: string | null; name: string; canManage: boolean; verified: boolean;
  gateway: { mode: 'TEST' | 'LIVE'; webhookUrl?: string } | null; livePaymentsEnabled: boolean;
  products: { id: string; name: string }[];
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
const gatewayForm = { keyId: '', secret: '', webhookSecret: '' };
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
              productIds: value.products.filter(item => !hiddenProducts?.includes(item.id)).map(item => item.id) };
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
    void action('/gateway', 'POST', gateway, 'Payment credentials verified. Add the webhook in your Razorpay account.');
  }
  if (!site || !draft) return error ? <ErrorBox error={error} /> : <Loading text="Loading your website…" />;
  const editable = site.canManage && !readOnly;
  const selected = new Set(draft.productIds);
  const visible = site.products.filter(item => selected.has(item.id));
  function change<K extends keyof Draft>(key: K, value: Draft[K]) { setDraft(previous => previous && ({ ...previous, [key]: value })); }
  return <>
    <header className="partner-page-header"><div><h1>My website</h1><p>Publish activities from your catalogue and take payment into your own Razorpay account.</p></div>
      <div className="partner-page-actions">
        {site.url && site.publishedAt && <a className="btn" href={site.url} target="_blank" rel="noreferrer">View site</a>}
        {editable && <><button type="button" className="btn" disabled={busy} onClick={() => save(false)}>Save draft</button>
          <button type="button" className="btn primary" disabled={busy || !site.verified || !draft.slug.trim() || !selected.size} onClick={() => save(true)}>{site.publishedAt ? 'Publish changes' : 'Publish website'}</button></>}
      </div></header>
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
    <div className="kpi-row three">
      <div className="kpi-card"><span>Website status</span><strong>{site.publishedAt ? 'Published' : 'Draft'}</strong><small>{site.publishedAt ? new Date(site.publishedAt).toLocaleString() : 'Save a draft before publishing'}</small></div>
      <div className="kpi-card"><span>Selected activities</span><strong>{visible.length}</strong></div>
      <div className="kpi-card"><span>Razorpay</span><strong>{site.gateway ? site.gateway.mode === 'TEST' ? 'Test mode' : 'Live' : 'Disconnected'}</strong></div>
    </div>
    <div className="partner-page-grid partner-growth-grid">
      <div className="partner-page-column">
        <Panel title="Appearance">
          <fieldset disabled={!editable || busy} className="partner-growth-fields">
            <legend className="sr-only">Website appearance</legend>
            <div className="partner-template-options" role="group" aria-label="Site template">{templates.map(label =>
              <button key={label} type="button" aria-pressed={draft.template === label} onClick={() => change('template', label)}>{label}</button>)}</div>
            <div className="partner-colour-options" role="group" aria-label="Brand colour">
              {colours.map(([colour, label]) => <button key={colour} type="button" aria-label={label} aria-pressed={colour === draft.colour} style={{ background: colour }} onClick={() => change('colour', colour)} />)}
            </div>
            <label>Title<input value={draft.title} maxLength={60} onChange={event => change('title', event.target.value)} /></label>
            <label>Tagline<input value={draft.tagline} maxLength={90} onChange={event => change('tagline', event.target.value)} /></label>
            <label>About us<textarea value={draft.about} rows={3} maxLength={1000} onChange={event => change('about', event.target.value)} /></label>
            <label>Search description<textarea value={draft.description} rows={2} maxLength={160} onChange={event => change('description', event.target.value)} /></label>
          </fieldset>
        </Panel>
        <Panel title="Web address">
          <div className="partner-growth-fields"><label>Site address<input value={draft.slug} maxLength={48} disabled={!editable || busy} onChange={event => change('slug', event.target.value.toLowerCase())} /></label>
            <small className="muted">Your public address is under {import.meta.env.BASE_URL}site/. Use letters, numbers and hyphens.</small>
            {editable && site.publishedAt && <button type="button" className="btn" disabled={busy} onClick={() => {
              if (window.confirm('Take this site offline? Existing bookings remain accessible in Bookings.')) void action('/unpublish', 'POST', undefined, 'Website unpublished.');
            }}>Unpublish site</button>}
          </div>
        </Panel>
        <Panel title="Products on your site">
          {site.products.length === 0 && <p className="empty">Publish an activity through QC to add it here.</p>}
          <div className="partner-growth-checks">
            {site.products.map(item => <label key={item.id}><span>{item.name}</span><input type="checkbox" checked={selected.has(item.id)} disabled={!editable || busy}
              onChange={event => change('productIds', event.target.checked ? [...selected, item.id] : draft.productIds.filter(id => id !== item.id))} /></label>)}
          </div>
        </Panel>
        <Panel title="Payments" action={editable && <button type="button" className="btn small" disabled={busy || !site.version} onClick={() => setGatewayOpen(open => !open)}>
          {site.gateway ? 'Change connection' : 'Connect Razorpay'}</button>}>
          <p className="muted">{site.gateway ? 'Razorpay receives the guest payment. Configure the payment.captured event with the webhook below.' : 'Save a website draft, then connect the vendor’s Razorpay account to enable checkout.'}</p>
          {site.gateway?.webhookUrl && <label className="partner-growth-fields">Webhook URL<input readOnly value={site.gateway.webhookUrl} /></label>}
          {gatewayOpen && editable && <form className="partner-growth-fields" onSubmit={connect}>
            <label>Razorpay key ID<input required value={gateway.keyId} onChange={event => setGateway({ ...gateway, keyId: event.target.value.trim() })} /></label>
            <label>Razorpay key secret<input required type="password" autoComplete="new-password" value={gateway.secret} onChange={event => setGateway({ ...gateway, secret: event.target.value })} /></label>
            <label>Webhook secret<input required type="password" autoComplete="new-password" value={gateway.webhookSecret} onChange={event => setGateway({ ...gateway, webhookSecret: event.target.value })} /></label>
            <button className="btn primary" disabled={busy}>Verify and connect</button>
          </form>}
          {site.gateway && editable && <button type="button" className="btn small" disabled={busy} onClick={() => {
            if (window.confirm('Disconnect Razorpay for new checkouts?')) void action('/gateway/disconnect', 'POST', undefined, 'Razorpay disconnected.');
          }}>Disconnect payments</button>}
        </Panel>
      </div>
      <div className="partner-page-column">
        <section className="partner-website-preview" aria-label="Website preview">
          <div className="partner-preview-label">Website preview</div>
          <div className={'partner-website-heading ' + draft.template.toLowerCase()} style={{ borderColor: draft.colour }}>
            <b>{draft.title || site.name}</b><h2>{draft.tagline || 'Activities and experiences'}</h2></div>
          <div className={'partner-website-list ' + draft.template.toLowerCase()}>
            {visible.map(item => <article key={item.id}><strong>{item.name}</strong></article>)}
            {!visible.length && <p className="muted">Choose activities to see them here.</p>}
          </div>
          {draft.about && <p className="partner-website-about">{draft.about}</p>}
        </section>
        {editable && <Panel title="Website payment history">
          {!site.orders.length ? <p className="empty">No confirmed payments yet.</p> :
            <ul className="support-messages">{site.orders.map(item => <li key={item.id}><b>{item.booking?.bookingCode ?? item.providerPaymentId}</b>
              <p>{money(item.amount / 100, item.currency)} · <Badge value={item.booking?.status || item.status} /></p>
              {item.booking?.cancellation && <small>Refund {money(Number(item.booking.cancellation.refundEntitlement), item.currency)} · <Badge value={item.booking.cancellation.financialState} /></small>}</li>)}</ul>}
        </Panel>}
      </div>
    </div>
  </>;
}

export { PartnerSocialPage };
