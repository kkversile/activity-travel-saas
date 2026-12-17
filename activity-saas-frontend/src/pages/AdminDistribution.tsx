import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, productFeedIssueLabel } from '../api';
import { refreshAdminNavigationCounts } from '../layouts/adminNavigation';
import { Badge, ErrorBox, Field, Loading, Panel } from '../components/Ui';
import { SharedDatePicker } from '../components/SharedDatePicker';

import AdminChannelHealth, { credentialStatus, partnerCredentialsHref, type AdminChannelCredential, type ChannelHealth,
  type ChannelIssueFilter, type ChannelProductScope } from './AdminChannelHealth';
import AdminFeedVendorRequest from './AdminFeedVendorRequest';

const tabs = ['Overview', 'Channels', 'Contracts', 'Mappings', 'Inventory Rules', 'API Credentials', 'Event Feed', 'Readiness Inspector'] as const;
type Tab = typeof tabs[number];
const capabilities = ['CATALOG_READ', 'AVAILABILITY_READ', 'PRICING_READ', 'EVENT_READ'] as const;
const mappingStatuses = ['DRAFT', 'ACTIVE', 'DISABLED', 'RETIRED'] as const;
const distributionPath = import.meta.env.BASE_URL + 'admin/distribution';
const emptyChannel = { code: '', name: '', type: 'PARTNER_API', description: '' };
const localDateTime = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const contractDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const emptyContract = () => ({
  channelId: '', name: '', effectiveFrom: localDateTime(new Date()), effectiveTo: '', capabilities: [...capabilities] as string[],
  allowedCurrencies: 'INR', availabilityHorizonDays: '30', editingId: '', expectedLockVersion: 1,
});
const emptyCredential = { channelId: '', name: '', scopes: ['CATALOG_READ'], expiresAt: '' };
type DistributionContract = {
  id: string; channelId: string; name: string; status: string; effectiveFrom: string; effectiveTo: string | null;
  capabilities: string[]; allowedCurrencies: string[]; availabilityHorizonDays: number; versionNumber: number; lockVersion: number;
};
type DistributionChannel = {
  id: string; code: string; name: string; type: string; active: boolean; publicCode?: string | null;
  version: number; contracts?: DistributionContract[]; _count?: { mappings: number };
};
type PartnerSetup =
  | { step: 'channel' }
  | { step: 'contract'; channel: DistributionChannel }
  | { step: 'activate' | 'credential'; channel: DistributionChannel; contract: DistributionContract };
const partnerContracts = (channelId: string) => api.request<DistributionContract[]>('/admin/distribution/contracts?' + new URLSearchParams({ channelId }));
type ProjectionResult = { inspected: number; projected: number; busy?: boolean; alreadyResolved?: boolean };
const updateCount = (count: number) => `${count} channel ${count === 1 ? 'update' : 'updates'}`;
function retryFeedEvent(sourceEventId: string) {
  return api.request<ProjectionResult>('/admin/distribution/feed-errors/' + encodeURIComponent(sourceEventId) + '/retry', {
    method: 'POST', body: '{}',
  });
}
type ProductFeed = {
  product: { id: string; name: string; code: string; isTestData: boolean };
  channel: { id: string; name: string };
  mapping: { externalCode: string; state: string; error: string | null } | null;
};

export default function AdminDistribution({ managing = true, canOpenProducts = false, canOpenSupport = false }: {
  managing?: boolean; canOpenProducts?: boolean; canOpenSupport?: boolean;
}) {
  const [queryString, setQueryString] = useState(window.location.search);
  const query = useMemo(() => new URLSearchParams(queryString), [queryString]);
  const vendorRequestId = managing ? query.get('vendorRequest') : null;
  const scope = useMemo<ChannelProductScope | undefined>(() => {
    const productId = query.get('productId');
    const channelId = query.get('channelId');
    if (productId && channelId) return { productId, channelId };
  }, [query]);
  const issueKind = query.get('issueKind');
  const issueFilter: ChannelIssueFilter | undefined = !scope && query.get('section') === 'sync-errors' ? {
    channelId: query.get('channelId') || undefined,
    kind: issueKind === 'feed' || issueKind === 'category' || issueKind === 'unassigned-feed' ? issueKind : undefined,
  } : undefined;
  const credentialSection = !scope && query.get('section') === 'credentials';
  const credentialChannelId = credentialSection ? query.get('channelId') : null;
  const [productFeed, setProductFeed] = useState<ProductFeed>();
  const [productFeedError, setProductFeedError] = useState('');
  const [health, setHealth] = useState<ChannelHealth>();
  const [feedback, setFeedback] = useState('');
  const [partnerSetup, setPartnerSetup] = useState<PartnerSetup>();
  const [copyStatus, setCopyStatus] = useState('');
  const setupHeading = useRef<HTMLHeadingElement>(null);
  const [selectedTab, setTab] = useState<Tab>('Overview');
  const tab = credentialSection ? 'API Credentials' : selectedTab;
  const [overview, setOverview] = useState<any>(); const [channels, setChannels] = useState<DistributionChannel[]>([]); const [contracts, setContracts] = useState<DistributionContract[]>([]); const [workspace, setWorkspace] = useState<any>({ products: [], variants: [], rates: [] }); const [rules, setRules] = useState<any[]>([]); const [credentials, setCredentials] = useState<AdminChannelCredential[]>([]); const [events, setEvents] = useState<any[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [channelForm, setChannelForm] = useState(emptyChannel);
  const [contractForm, setContractForm] = useState(emptyContract);
  const [credentialForm, setCredentialForm] = useState(emptyCredential);
  const [newKey, setNewKey] = useState('');
  const [mappingForm, setMappingForm] = useState({ kind: 'product', channelId: '', entityId: '', externalCode: '', status: 'DRAFT' }); const [ruleForm, setRuleForm] = useState({ mappingId: '', exposureMode: 'AVAILABLE_ONLY', capacityBuffer: '0', maxPublishedCapacity: '', maxUnitsPerQuote: '', expectedVersion: 1 }); const [readiness, setReadiness] = useState<any>(); const [readinessForm, setReadinessForm] = useState({ channelId: '', productId: '', variantId: '', ratePlanId: '', currency: '', units: '1' }); const [eventFilter, setEventFilter] = useState({ channelId: '', type: '', resourceType: '' });
  const activeContract = channels.find(channel => channel.id === credentialForm.channelId)?.contracts?.[0] ??
    (partnerSetup?.step === 'credential' && partnerSetup.channel.id === credentialForm.channelId ? partnerSetup.contract : undefined);
  const load = async () => {
    if (scope) {
      const path = `/admin/distribution/products/${encodeURIComponent(scope.productId)}/channels/${encodeURIComponent(scope.channelId)}`;
      await Promise.all([
        api.request<ChannelHealth>('/admin/distribution/health').then(setHealth),
        api.request<AdminChannelCredential[]>('/admin/distribution/credentials?' + new URLSearchParams({ channelId: scope.channelId })).then(setCredentials),
        api.request<ProductFeed>(path).then(data => { setProductFeed(data); setProductFeedError(''); })
          .catch(cause => { setProductFeed(undefined); setProductFeedError((cause as Error).message); }),
      ]);
      return;
    }
    const [o, c, ct, m, r, k, h] = await Promise.all([api.request<any>('/admin/distribution/overview'), api.request<DistributionChannel[]>('/admin/distribution/channels'), api.request<DistributionContract[]>('/admin/distribution/contracts'), api.request<any>('/admin/distribution/mappings'), api.request<any[]>('/admin/distribution/inventory-rules'), api.request<AdminChannelCredential[]>('/admin/distribution/credentials'), api.request<ChannelHealth>('/admin/distribution/health')]);
    setHealth(h); setOverview(o); setChannels(c); setContracts(ct); setWorkspace(m); setRules(r); setCredentials(k);
    if (c[0]) {
      setContractForm(old => old.channelId ? old : { ...old, channelId: c[0].id });
      setCredentialForm(old => old.channelId ? old : { ...old, channelId: c[0].id });
    }
  };
  useEffect(() => {
    function followLink() {
      setQueryString(window.location.search);
      setPartnerSetup(undefined);
      setNewKey('');
      setCopyStatus('');
      if (new URLSearchParams(window.location.search).get('section') === 'sync-errors') setTab('Overview');
    }
    window.addEventListener('popstate', followLink);
    return () => window.removeEventListener('popstate', followLink);
  }, []);
  useEffect(() => { load().catch((e) => setError((e as Error).message)); }, [scope?.productId, scope?.channelId]);
  useEffect(() => {
    if (partnerSetup?.step && partnerSetup.step !== 'channel') setupHeading.current?.focus();
  }, [partnerSetup?.step]);
  useEffect(() => {
    if (health && tab === 'Overview' && query.get('section') === 'sync-errors') {
      document.getElementById('sync-errors')?.scrollIntoView({ block: 'start' });
    }
  }, [health, tab, query]);
  function filterIssues(channelId?: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('section', 'sync-errors');
    url.searchParams.delete('productId');
    url.searchParams.delete('issueKind');
    if (channelId) url.searchParams.set('channelId', channelId);
    else url.searchParams.delete('channelId');
    if (url.search === queryString) {
      document.getElementById('sync-errors')?.scrollIntoView({ block: 'start' });
      return;
    }
    window.history.pushState(window.history.state, '', url);
    setQueryString(url.search);
  }
  function setVendorRequest(sourceEventId?: string) {
    const url = new URL(window.location.href);
    if (sourceEventId) url.searchParams.set('vendorRequest', sourceEventId);
    else url.searchParams.delete('vendorRequest');
    window.history.replaceState(window.history.state, '', url);
    setQueryString(url.search);
  }
  function selectTab(next: Tab) {
    if (next !== tab) {
      setPartnerSetup(undefined);
      setNewKey('');
      setCopyStatus('');
    }
    if ((next !== 'Overview' && query.get('section') === 'sync-errors') || (next !== 'API Credentials' && credentialSection)) {
      const url = new URL(window.location.href);
      url.searchParams.delete('section');
      url.searchParams.delete('issueKind');
      if (!scope) url.searchParams.delete('channelId');
      window.history.replaceState(window.history.state, '', url);
      setQueryString(url.search);
    }
    setTab(next);
  }
  const run = async (action: () => Promise<void>) => {
    if (busy || !managing) return false;
    try { setBusy(true); setError(''); await action(); await load(); return true; }
    catch (e) { setError((e as Error).message); return false; }
    finally { setBusy(false); }
  };
  const toggleCapability = (value: string, selected: string[], update: (next: string[]) => void) => update(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]);
  function selectPartnerStep(channel: DistributionChannel, existing: DistributionContract[]) {
    const active = existing.find(contract => contract.status === 'ACTIVE');
    const draft = existing.find(contract => contract.status === 'DRAFT');
    if (active) {
      setCredentialForm({ ...emptyCredential, channelId: channel.id, scopes: [] });
      setPartnerSetup({ step: 'credential', channel, contract: active });
      setTab('API Credentials');
      return;
    }
    setContractForm({ ...emptyContract(), channelId: channel.id, name: channel.name + ' contract', capabilities: ['CATALOG_READ'] });
    setPartnerSetup(draft ? { step: 'activate', channel, contract: draft } : { step: 'contract', channel });
    setTab('Contracts');
  }
  const resumePartner = (channel: DistributionChannel) => run(async () => {
    selectPartnerStep(channel, await partnerContracts(channel.id));
  });
  const createChannel = () => run(async () => {
    const channel = await api.request<DistributionChannel>('/admin/distribution/channels', {
      method: 'POST', body: JSON.stringify({ ...channelForm, active: true }),
    });
    setChannelForm(emptyChannel);
    if (partnerSetup?.step === 'channel') selectPartnerStep(channel, []);
  });
  function editContract(contract: DistributionContract) {
    setContractForm({
      channelId: contract.channelId, name: contract.name, effectiveFrom: localDateTime(new Date(contract.effectiveFrom)),
      effectiveTo: contract.effectiveTo ? localDateTime(new Date(contract.effectiveTo)) : '', capabilities: contract.capabilities,
      allowedCurrencies: contract.allowedCurrencies.join(','), availabilityHorizonDays: String(contract.availabilityHorizonDays),
      editingId: contract.id, expectedLockVersion: contract.lockVersion,
    });
  }
  const saveContract = () => run(async () => {
    if (partnerSetup?.step === 'contract') {
      const existing = await partnerContracts(partnerSetup.channel.id);
      if (existing.some(contract => contract.status === 'ACTIVE' || contract.status === 'DRAFT')) {
        selectPartnerStep(partnerSetup.channel, existing);
        return;
      }
    }
    const body = {
      name: contractForm.name, effectiveFrom: new Date(contractForm.effectiveFrom).toISOString(),
      effectiveTo: contractForm.effectiveTo ? new Date(contractForm.effectiveTo).toISOString() : undefined,
      capabilities: contractForm.capabilities, allowedCurrencies: contractForm.allowedCurrencies.split(',').map(value => value.trim()).filter(Boolean),
      availabilityHorizonDays: Number(contractForm.availabilityHorizonDays),
    };
    const contract = contractForm.editingId
      ? await api.request<DistributionContract>(`/admin/distribution/contracts/${contractForm.editingId}`, {
        method: 'PATCH', body: JSON.stringify({ ...body, expectedLockVersion: contractForm.expectedLockVersion }),
      })
      : await api.request<DistributionContract>(`/admin/distribution/channels/${contractForm.channelId}/contracts`, {
        method: 'POST', body: JSON.stringify(body),
      });
    setContractForm(old => ({ ...old, name: '', editingId: '' }));
    if (partnerSetup?.step === 'contract' || partnerSetup?.step === 'activate') {
      setPartnerSetup({ step: 'activate', channel: partnerSetup.channel, contract });
    }
  });
  const activateContract = (contract: DistributionContract) => run(async () => {
    const guided = partnerSetup?.step === 'activate' && partnerSetup.contract.id === contract.id ? partnerSetup : undefined;
    let active: DistributionContract;
    try {
      active = await api.request<DistributionContract>(`/admin/distribution/contracts/${contract.id}/activate`, { method: 'POST', body: '{}' });
    } catch (cause) {
      if (!guided) throw cause;
      const current = await partnerContracts(guided.channel.id).catch(() => []);
      const confirmed = current.find(item => item.id === contract.id && item.status === 'ACTIVE');
      if (!confirmed) throw cause;
      active = confirmed;
    }
    if (guided) selectPartnerStep(guided.channel, [active]);
  });
  const saveMapping = () => run(async () => { const endpoint = mappingForm.kind === 'product' ? 'products' : mappingForm.kind === 'variant' ? 'variants' : 'rate-plans'; const body = mappingForm.kind === 'product' ? { channelId: mappingForm.channelId, productId: mappingForm.entityId, externalProductCode: mappingForm.externalCode, status: mappingForm.status } : mappingForm.kind === 'variant' ? { channelId: mappingForm.channelId, variantId: mappingForm.entityId, externalVariantCode: mappingForm.externalCode, status: mappingForm.status } : { channelId: mappingForm.channelId, ratePlanId: mappingForm.entityId, externalRatePlanCode: mappingForm.externalCode, status: mappingForm.status }; await api.request(`/admin/distribution/mappings/${endpoint}`, { method: 'POST', body: JSON.stringify(body) }); });
  const saveRule = () => run(async () => { await api.request('/admin/distribution/inventory-rules', { method: 'POST', body: JSON.stringify({ ratePlanChannelMappingId: ruleForm.mappingId, exposureMode: ruleForm.exposureMode, capacityBuffer: Number(ruleForm.capacityBuffer), maxPublishedCapacity: ruleForm.maxPublishedCapacity ? Number(ruleForm.maxPublishedCapacity) : undefined, maxUnitsPerQuote: ruleForm.maxUnitsPerQuote ? Number(ruleForm.maxUnitsPerQuote) : undefined, expectedVersion: ruleForm.expectedVersion }) }); });
  const createCredential = () => run(async () => {
    setNewKey('');
    setCopyStatus('');
    try {
      const result = await api.request<{ apiKey: string }>('/admin/distribution/credentials', {
        method: 'POST', body: JSON.stringify({ channelId: credentialForm.channelId, name: credentialForm.name, scopes: credentialForm.scopes,
          expiresAt: credentialForm.expiresAt ? new Date(credentialForm.expiresAt).toISOString() : undefined }),
      });
      setNewKey(result.apiKey);
      setCredentialForm(old => ({ ...old, name: '' }));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status < 500) throw cause;
      await load().catch(() => undefined);
      throw new Error('The key response was interrupted. Check Credential inventory before issuing another key.');
    }
  });
  const inspect = () => run(async () => { setReadiness(await api.request<any>('/admin/distribution/readiness', { method: 'POST', body: JSON.stringify({ channelId: readinessForm.channelId, productId: readinessForm.productId, variantId: readinessForm.variantId, ratePlanId: readinessForm.ratePlanId, currency: readinessForm.currency || undefined, units: Number(readinessForm.units) }) })); });
  const refreshEvents = () => run(async () => { const query = new URLSearchParams(Object.entries(eventFilter).filter(([, value]) => value)); setEvents(await api.request<any[]>(`/admin/distribution/events?${query.toString()}`)); });
  const project = (sourceEventId?: string) => run(async () => {
    setFeedback('');
    try {
      const result = sourceEventId ? await retryFeedEvent(sourceEventId)
        : await api.request<ProjectionResult>('/admin/distribution/projector/run', { method: 'POST', body: '{}' });
      refreshAdminNavigationCounts();
      setFeedback(result.busy ? 'Another feed update is running.' : result.alreadyResolved ? 'The selected error has cleared.'
        : sourceEventId ? `Retried the selected event and recorded ${updateCount(result.projected)}.`
        : `Checked ${result.inspected} events and recorded ${updateCount(result.projected)}.`);
    } catch (e) {
      setHealth(await api.request<ChannelHealth>('/admin/distribution/health'));
      throw e;
    }
  });
  const retryAll = (sourceEventIds: string[]) => run(async () => {
    setFeedback('Retrying feed errors…');
    let cleared = 0;
    let alreadyClear = 0;
    let failed = 0;
    let deferred = 0;
    let projected = 0;
    try {
      for (const id of sourceEventIds) {
        try {
          const result = await retryFeedEvent(id);
          if (result.busy) deferred++;
          else if (result.alreadyResolved) alreadyClear++;
          else {
            cleared++;
            projected += result.projected;
          }
        } catch (cause) {
          if (!(cause instanceof ApiError) || [401, 403, 429].includes(cause.status)) throw cause;
          failed++;
        }
      }
    } catch (cause) {
      await api.request<ChannelHealth>('/admin/distribution/health').then(setHealth).catch(() => undefined);
      throw cause;
    } finally {
      const unattempted = sourceEventIds.length - cleared - alreadyClear - failed - deferred;
      setFeedback([
        `${cleared} cleared`,
        alreadyClear > 0 && `${alreadyClear} already clear`,
        failed > 0 && `${failed} failed`,
        deferred > 0 && `${deferred} deferred because the feed was busy`,
        unattempted > 0 && `${unattempted} remaining`,
        `${updateCount(projected)} recorded`,
      ].filter(Boolean).join(' · '));
      refreshAdminNavigationCounts();
    }
  });
  const askVendor = (sourceEventId: string, message: string) => run(async () => {
    setFeedback('');
    const result = await api.request<{ code: string }>('/admin/distribution/feed-errors/' + encodeURIComponent(sourceEventId) + '/ask-vendor', {
      method: 'POST', body: JSON.stringify({ message }),
    });
    setFeedback('Vendor request ' + result.code + ' is in their Voya Support inbox.');
    refreshAdminNavigationCounts();
  });
  const newPartner = () => {
    setChannelForm(emptyChannel);
    selectTab('Channels');
    setPartnerSetup({ step: 'channel' });
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[aria-label="Channel code"]')?.focus());
  };
  async function copyKey() {
    try {
      await navigator.clipboard.writeText(newKey);
      setCopyStatus('API key copied.');
    } catch {
      setCopyStatus('Select and copy the API key from the field above.');
    }
  }
  const vendorRequest = vendorRequestId && <AdminFeedVendorRequest key={vendorRequestId} sourceEventId={vendorRequestId}
    canOpenSupport={canOpenSupport} onClose={() => setVendorRequest()} />;
  if (scope) return <>{vendorRequest}
    <div className="admin-hero"><div><h2>Channels &amp; API</h2><p className="muted">Product channel details</p></div>
      <a className="btn" href={distributionPath}>View all channels</a></div>
    {error && <ErrorBox error={error} />}
    {productFeedError && <ErrorBox error={productFeedError} />}
    {productFeed ? <Panel title={`${productFeed.product.name} · ${productFeed.channel.name}`} action={canOpenProducts && <a className="btn small"
      href={import.meta.env.BASE_URL + 'admin/products?' + new URLSearchParams({ productId: productFeed.product.id,
        ...(productFeed.product.isTestData ? { qa: 'include' } : {}) })}>Back to product</a>}>
      <dl className="platform-settings-facts">
        <div><dt>Product code</dt><dd>{productFeed.product.code}{productFeed.product.isTestData ? ' · Test data' : ''}</dd></div>
        <div><dt>Partner product code</dt><dd>{productFeed.mapping?.externalCode || '—'}</dd></div>
        <div><dt>Product channel status</dt><dd><Badge value={productFeed.mapping?.state || 'No product mapping'} /></dd></div>
        {productFeed.mapping?.error && <div><dt>Issue</dt><dd>{productFeedIssueLabel(productFeed.mapping.error)}</dd></div>}
      </dl>
    </Panel> : !productFeedError && !error && <Loading text="Loading product channel details…" />}
    {health && productFeed && <AdminChannelHealth health={health} credentials={credentials} managing={managing} busy={busy}
      feedback={feedback} onProject={project} onRetryAll={retryAll} onPartner={newPartner} onAskVendor={askVendor} scope={scope}
      onViewVendorRequest={setVendorRequest} canOpenProducts={canOpenProducts} />}
  </>;
  if (error && !overview) return <>{vendorRequest}<ErrorBox error={error} /></>;
  if (!overview) return <>{vendorRequest}<Loading text="Loading distribution control tower..." /></>;
  const products = workspace.products || []; const variants = workspace.variants || []; const rates = workspace.rates || [];
  const settings = tabs.slice(1).filter(item => managing || !['Event Feed', 'Readiness Inspector'].includes(item));
  const settingsButtons = settings.map(item => <button key={item} type="button" className="btn"
    disabled={busy} aria-pressed={item === tab} onClick={() => selectTab(item)}>{item}</button>);
  const setupChannel = partnerSetup && partnerSetup.step !== 'channel' ? partnerSetup.channel : undefined;
  const inventoryChannelId = credentialChannelId || setupChannel?.id;
  const inventoryRows = inventoryChannelId ? credentials.filter(row => row.channelId === inventoryChannelId) : credentials;
  const inventoryName = credentialChannelId && channels.find(channel => channel.id === credentialChannelId)?.name;
  const setupDetail = partnerSetup && ({
    channel: 'Create the partner channel.',
    contract: 'Set the effective dates and API permissions in a draft contract.',
    activate: 'Review the draft and activate it to allow credential issuance.',
    credential: newKey ? 'API credential created.' : 'Choose the permissions for this key from the active contract.',
  })[partnerSetup.step];
  return <>{vendorRequest}<div className="admin-hero"><div><h2>Channels &amp; API</h2><p className="muted">Where products are sold, their health, and partner API access.</p></div></div>
    {error && <ErrorBox error={error} />}
    {managing && partnerSetup && <section className="distribution-setup" aria-labelledby="distribution-setup-title">
      <div><h3 id="distribution-setup-title" ref={setupHeading} tabIndex={-1}>{setupChannel?.name || 'New API partner'}</h3>
        <p>{setupDetail}</p></div>
      {!newKey && <button type="button" className="btn small" disabled={busy} onClick={() => selectTab('Overview')}>Close setup</button>}
    </section>}
    {tab === 'Overview' ? <>
      {health && <AdminChannelHealth health={health} credentials={credentials} managing={managing} busy={busy}
        feedback={feedback} onProject={project} onRetryAll={retryAll} onPartner={newPartner} onAskVendor={askVendor}
        issueFilter={issueFilter} onFilterIssues={filterIssues} onViewVendorRequest={setVendorRequest} canOpenProducts={canOpenProducts} />}
      <details className="distribution-settings">
        <summary>Distribution settings</summary>
        <div className="admin-underlined-tabs" role="group" aria-label="Distribution settings">{settingsButtons}</div>
        <p>{overview.activeChannels} active channels · {overview.activeContracts} active contracts · {overview.mappedProducts} product mappings · {overview.mappedVariants} option mappings · {overview.mappedRatePlans} rate-plan mappings</p>
        {managing && <button type="button" className="btn small" disabled={busy} onClick={() => void project()}>Run projector</button>}
      </details>
    </> : <div className="admin-underlined-tabs" role="group" aria-label="Distribution settings">
      <button type="button" className="btn" disabled={busy} onClick={() => selectTab('Overview')}>Overview</button>{settingsButtons}
    </div>}
    {tab !== 'Overview' && <fieldset className="distribution-controls" disabled={!managing}>
    {tab === 'Channels' && <>
      <Panel title="Create controlled channel">
        <form className="form-grid four distribution-onboarding-form" onSubmit={event => { event.preventDefault(); void createChannel(); }}>
          <Field label="Code"><input aria-label="Channel code" required pattern={'[A-Z0-9_\\-]{2,80}'} placeholder="PARTNER_API_DEMO"
            value={channelForm.code} onChange={event => setChannelForm({ ...channelForm, code: event.target.value.toUpperCase() })} /></Field>
          <Field label="Name"><input required value={channelForm.name} onChange={event => setChannelForm({ ...channelForm, name: event.target.value })} /></Field>
          {partnerSetup?.step !== 'channel' && <Field label="Type"><select value={channelForm.type}
            onChange={event => setChannelForm({ ...channelForm, type: event.target.value })}>
            {['INTERNAL_MARKETPLACE', 'DIRECT', 'OTA', 'PARTNER_API'].map(item => <option key={item}>{item}</option>)}
          </select></Field>}
          <Field label="Description"><input value={channelForm.description} onChange={event => setChannelForm({ ...channelForm, description: event.target.value })} /></Field>
          <button className="btn primary" disabled={busy || !channelForm.name.trim() || !channelForm.code}>{partnerSetup?.step === 'channel' ? 'Create partner channel' : 'Create channel'}</button>
        </form>
      </Panel>
      <Panel title="Emergency channel controls">
        <div className="table-wrap"><table>
          <thead><tr><th>Partner ID</th><th>Channel code</th><th>Name</th><th>Type</th><th>Version</th><th>Active</th><th>Mappings</th></tr></thead>
          <tbody>{channels.map(channel => <tr key={channel.id}>
            <td className="mono">{channel.type === 'PARTNER_API' ? channel.publicCode || '—' : '—'}</td>
            <td className="mono">{channel.code}</td>
            <td>{channel.name}
              {managing && !partnerSetup && channel.active && channel.type === 'PARTNER_API' && <div>
                <button type="button" className="btn small" disabled={busy} aria-label={'Set up API access for ' + channel.name}
                  onClick={() => void resumePartner(channel)}>Set up API access</button>
              </div>}
            </td>
            <td><Badge value={channel.type} /></td><td>{channel.version}</td>
            <td><button type="button" className="btn small" disabled={busy || channel.code === 'VOYA_AGENT' && channel.active} onClick={() => {
              const active = !channel.active;
              if (!active && !window.confirm(`Disable live channel ${channel.code}?`)) return;
              void run(async () => {
                await api.request(`/admin/distribution/channels/${channel.id}`, {
                  method: 'PATCH', body: JSON.stringify({ active, confirmDisable: !active, expectedVersion: channel.version }),
                });
              });
            }}>{channel.active ? 'Disable' : 'Enable'}</button></td>
            <td>{channel._count?.mappings ?? 0}</td>
          </tr>)}</tbody>
        </table></div>
      </Panel>
    </>}
    {tab === 'Contracts' && <>
      {(partnerSetup?.step !== 'activate' || contractForm.editingId) &&
        <Panel title={contractForm.editingId ? 'Edit draft contract' : 'Create draft contract'}>
          <form className="form-grid four distribution-onboarding-form" onSubmit={event => { event.preventDefault(); void saveContract(); }}>
            {!setupChannel && <Field label="Channel"><select value={contractForm.channelId}
              onChange={event => setContractForm({ ...contractForm, channelId: event.target.value })}>
              {channels.map(channel => <option key={channel.id} value={channel.id}>{channel.code}</option>)}
            </select></Field>}
            <Field label="Name"><input required value={contractForm.name} onChange={event => setContractForm({ ...contractForm, name: event.target.value })} /></Field>
            <Field label="Effective from"><SharedDatePicker includeTime value={contractForm.effectiveFrom}
              onChange={value => setContractForm({ ...contractForm, effectiveFrom: value })} placeholder="Effective from" ariaLabel="Effective from" /></Field>
            <Field label="Effective to"><SharedDatePicker includeTime value={contractForm.effectiveTo}
              onChange={value => setContractForm({ ...contractForm, effectiveTo: value })} placeholder="Effective to" ariaLabel="Effective to" /></Field>
            <Field label="Currencies"><input value={contractForm.allowedCurrencies}
              onChange={event => setContractForm({ ...contractForm, allowedCurrencies: event.target.value.toUpperCase() })} /></Field>
            <Field label="Horizon days"><input required type="number" min="1" step="1" value={contractForm.availabilityHorizonDays}
              onChange={event => setContractForm({ ...contractForm, availabilityHorizonDays: event.target.value })} /></Field>
            {capabilities.map(item => <label className="field" key={item}><span>{item}</span>
              <input type="checkbox" checked={contractForm.capabilities.includes(item)}
                onChange={() => toggleCapability(item, contractForm.capabilities, selected => setContractForm({ ...contractForm, capabilities: selected }))} />
            </label>)}
            <div className="status-actions">
              <button className="btn primary" disabled={busy || !contractForm.channelId || !contractForm.name.trim() ||
                !contractForm.effectiveFrom || Boolean(setupChannel && !contractForm.capabilities.length)}>
                {contractForm.editingId ? 'Save draft' : 'Create draft'}
              </button>
              {contractForm.editingId && <button type="button" className="btn" disabled={busy} onClick={() =>
                setContractForm(old => ({ ...emptyContract(), channelId: old.channelId }))}>Cancel edit</button>}
            </div>
          </form>
        </Panel>}
      {(partnerSetup?.step !== 'contract' || contracts.some(contract => contract.channelId === setupChannel?.id)) &&
        <Panel title="Contract lifecycle"><div className="table-wrap"><table>
          <thead><tr><th>Channel</th><th>Version / lock</th><th>Name</th><th>Status</th><th>Capabilities</th><th>Currency / horizon</th><th>Actions</th></tr></thead>
          <tbody>{(partnerSetup?.step === 'activate'
            ? [contracts.find(contract => contract.id === partnerSetup.contract.id) ?? partnerSetup.contract]
            : setupChannel ? contracts.filter(contract => contract.channelId === setupChannel.id) : contracts).map(contract => <tr key={contract.id}>
            <td>{channels.find(channel => channel.id === contract.channelId)?.code ?? setupChannel?.code}</td>
            <td>v{contract.versionNumber} / {contract.lockVersion}</td>
            <td>{contract.name}{partnerSetup?.step === 'activate' && <div className="muted">
              <small>Effective from {contractDate.format(new Date(contract.effectiveFrom))}</small>
              {contract.effectiveTo && <div><small>Ends {contractDate.format(new Date(contract.effectiveTo))}</small></div>}
            </div>}</td><td><Badge value={contract.status} /></td>
            <td>{contract.capabilities.join(', ')}</td><td>{contract.allowedCurrencies.join(', ')} / {contract.availabilityHorizonDays}d</td>
            <td><div className="status-actions">
              {contract.status === 'DRAFT' && <>
                <button type="button" className="btn small" disabled={busy} onClick={() => editContract(contract)}>Edit</button>
                <button type="button" className="btn small primary" disabled={busy || contractForm.editingId === contract.id}
                  onClick={() => void activateContract(contract)}>Activate</button>
              </>}
              {contract.status === 'ACTIVE' && !partnerSetup && <button type="button" className="btn small" disabled={busy}
                onClick={() => void run(async () => { await api.request(`/admin/distribution/contracts/${contract.id}/retire`, { method: 'POST', body: '{}' }); })}>Retire</button>}
            </div></td>
          </tr>)}</tbody>
        </table></div></Panel>}
    </>}
    {tab === 'Mappings' && <><Panel title="Mapping workspace"><p className="muted">Create and operate the Channel → Product → Variant → Rate Plan hierarchy. Publish remains independent from Agent distribution. After a product is published, use <b>Enable for Agents</b> from the Admin vendor view to activate its complete VOYA_AGENT hierarchy and create default inventory exposure rules atomically. External identifiers lock permanently after first activation; retired mappings cannot be reactivated.</p><div className="form-grid five"><Field label="Kind"><select value={mappingForm.kind} onChange={(e) => setMappingForm({ ...mappingForm, kind: e.target.value })}><option value="product">Product</option><option value="variant">Variant</option><option value="rate">Rate Plan</option></select></Field><Field label="Channel"><select value={mappingForm.channelId} onChange={(e) => setMappingForm({ ...mappingForm, channelId: e.target.value })}><option value="">Select</option>{channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.code}</option>)}</select></Field><Field label="Canonical ID"><input value={mappingForm.entityId} onChange={(e) => setMappingForm({ ...mappingForm, entityId: e.target.value })} placeholder="UUID" /></Field><Field label="External code"><input value={mappingForm.externalCode} onChange={(e) => setMappingForm({ ...mappingForm, externalCode: e.target.value })} /></Field><Field label="Status"><select value={mappingForm.status} onChange={(e) => setMappingForm({ ...mappingForm, status: e.target.value })}>{mappingStatuses.map((item) => <option key={item}>{item}</option>)}</select></Field><button disabled={busy || !mappingForm.channelId || !mappingForm.entityId || !mappingForm.externalCode} onClick={() => void saveMapping()}>Save mapping</button></div></Panel><Panel title="Product mappings"><MappingTable rows={products} kind="Product" code="externalProductCode" id="productId" onStatus={(row, status) => run(async () => { await api.request('/admin/distribution/mappings/products', { method: 'POST', body: JSON.stringify({ channelId: row.channelId, productId: row.productId, externalProductCode: row.externalProductCode, status, expectedVersion: row.version }) }); })} /></Panel><Panel title="Variant mappings"><MappingTable rows={variants} kind="Variant" code="externalVariantCode" id="variantId" onStatus={(row, status) => run(async () => { await api.request('/admin/distribution/mappings/variants', { method: 'POST', body: JSON.stringify({ channelId: row.channelId, variantId: row.variantId, externalVariantCode: row.externalVariantCode, status, expectedVersion: row.version }) }); })} /></Panel><Panel title="Rate plan mappings"><MappingTable rows={rates} kind="Rate Plan" code="externalRatePlanCode" id="ratePlanId" onStatus={(row, status) => run(async () => { await api.request('/admin/distribution/mappings/rate-plans', { method: 'POST', body: JSON.stringify({ channelId: row.channelId, ratePlanId: row.ratePlanId, externalRatePlanCode: row.externalRatePlanCode, status, expectedVersion: row.version }) }); })} /></Panel></>}
    {tab === 'Inventory Rules' && <><Panel title="Inventory exposure rule"><p className="muted">This controls Channel visibility only. It does not reserve inventory.</p><div className="form-grid five"><Field label="Mapped Rate Plan"><select value={ruleForm.mappingId} onChange={(e) => { const selected = rates.find((row: any) => row.id === e.target.value); setRuleForm({ ...ruleForm, mappingId: e.target.value, expectedVersion: selected?.inventoryRule?.version || 1 }); }}>{rates.map((row: any) => <option key={row.id} value={row.id}>{row.channel?.code} · {row.ratePlan?.ratePlanCode} · {row.externalRatePlanCode}</option>)}</select></Field><Field label="Exposure mode"><select value={ruleForm.exposureMode} onChange={(e) => setRuleForm({ ...ruleForm, exposureMode: e.target.value })}><option>AVAILABLE_ONLY</option><option>EXACT_REMAINING</option></select></Field><Field label="Capacity buffer"><input type="number" min="0" value={ruleForm.capacityBuffer} onChange={(e) => setRuleForm({ ...ruleForm, capacityBuffer: e.target.value })} /></Field><Field label="Maximum published"><input type="number" min="1" value={ruleForm.maxPublishedCapacity} onChange={(e) => setRuleForm({ ...ruleForm, maxPublishedCapacity: e.target.value })} /></Field><Field label="Max units / quote"><input type="number" min="1" value={ruleForm.maxUnitsPerQuote} onChange={(e) => setRuleForm({ ...ruleForm, maxUnitsPerQuote: e.target.value })} /></Field><button disabled={busy || !ruleForm.mappingId} onClick={() => void saveRule()}>Save rule</button></div></Panel><Panel title="Configured rules"><div className="table-wrap"><table><thead><tr><th>Channel</th><th>Rate plan</th><th>Mode</th><th>Buffer</th><th>Max</th><th>Version</th></tr></thead><tbody>{rules.map((rule) => <tr key={rule.id}><td>{rule.ratePlanChannelMapping.channel.code}</td><td>{rule.ratePlanChannelMapping.ratePlan.ratePlanCode}</td><td>{rule.exposureMode}</td><td>{rule.capacityBuffer}</td><td>{rule.maxPublishedCapacity ?? 'Unlimited'}</td><td>{rule.version}</td></tr>)}</tbody></table></div></Panel></>}
    {tab === 'API Credentials' && <>
      {!credentialChannelId && (managing && newKey ? <Panel title="One-time API key">
        <div className="distribution-key">
          <Field label="Issued API key"><input readOnly value={newKey} onFocus={event => event.target.select()} /></Field>
          <p className="muted">Copy the key before closing this view.</p>
          {copyStatus && <p role="status">{copyStatus}</p>}
          <div className="status-actions">
            <button type="button" className="btn primary" onClick={() => void copyKey()}>Copy API key</button>
            <button type="button" className="btn" disabled={busy} onClick={() => {
              if (partnerSetup) selectTab('Overview');
              else { setNewKey(''); setCopyStatus(''); }
              if (error) {
                setError('');
                void load().catch(cause => setError((cause as Error).message));
              }
            }}>{partnerSetup ? 'Finish setup' : 'Dismiss key'}</button>
          </div>
        </div>
      </Panel> : <Panel title="Create API credential">
        <form className="form-grid four distribution-onboarding-form" onSubmit={event => { event.preventDefault(); void createCredential(); }}>
          {!setupChannel && <Field label="Channel"><select value={credentialForm.channelId}
            onChange={event => setCredentialForm({ ...credentialForm, channelId: event.target.value, scopes: [] })}>
            <option value="">Select channel</option>{channels.map(channel => <option key={channel.id} value={channel.id}>{channel.code}</option>)}
          </select></Field>}
          <Field label="Name"><input required value={credentialForm.name} onChange={event => setCredentialForm({ ...credentialForm, name: event.target.value })} /></Field>
          <Field label="Expiry (optional)"><SharedDatePicker includeTime value={credentialForm.expiresAt}
            onChange={value => setCredentialForm({ ...credentialForm, expiresAt: value })} placeholder="Expiry" ariaLabel="Credential expiry" /></Field>
          {capabilities.map(item => <label className="field" key={item}><span>{item}</span>
            <input type="checkbox" disabled={!activeContract?.capabilities.includes(item)} checked={credentialForm.scopes.includes(item)}
              onChange={() => toggleCapability(item, credentialForm.scopes, scopes => setCredentialForm({ ...credentialForm, scopes }))} />
          </label>)}
          <button className="btn primary" disabled={busy || !credentialForm.channelId || !credentialForm.name.trim() ||
            !credentialForm.scopes.length || credentialForm.scopes.some(scope => !activeContract?.capabilities.includes(scope))}>Create credential</button>
        </form>
      </Panel>)}
      <Panel title={credentialChannelId ? 'Credential inventory · ' + (inventoryName || 'Selected channel') : 'Credential inventory'}
        action={credentialChannelId && <a className="btn small" href={partnerCredentialsHref()}>All credentials</a>}>
        <CredentialTable rows={inventoryRows} channels={channels}
          onRevoke={id => { if (window.confirm('Revoke this credential? Existing consumers will lose access immediately.')) void run(async () => {
            await api.request(`/admin/distribution/credentials/${id}/revoke`, { method: 'POST', body: '{}' });
          }); }} />
      </Panel>
    </>}
    {tab === 'Event Feed' && <Panel title="Structured event feed"><div className="form-grid four"><Field label="Channel"><select value={eventFilter.channelId} onChange={(e) => setEventFilter({ ...eventFilter, channelId: e.target.value })}><option value="">All channels</option>{channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.code}</option>)}</select></Field><Field label="Event type"><select value={eventFilter.type} onChange={(e) => setEventFilter({ ...eventFilter, type: e.target.value })}><option value="">All types</option>{['PRODUCT_CHANGED', 'VARIANT_CHANGED', 'RATE_CHANGED', 'AVAILABILITY_CHANGED', 'BOOKING_CHANGED', 'MAPPING_CHANGED'].map((item) => <option key={item}>{item}</option>)}</select></Field><Field label="Resource type"><input value={eventFilter.resourceType} placeholder="Product / RatePlan" onChange={(e) => setEventFilter({ ...eventFilter, resourceType: e.target.value })} /></Field><button onClick={() => void refreshEvents()}>Refresh feed</button></div><div className="table-wrap"><table><thead><tr><th>When</th><th>Channel</th><th>Type</th><th>Resource</th><th>External code</th><th>Source</th></tr></thead><tbody>{events.map((event) => <tr key={event.id}><td>{new Date(event.createdAt).toLocaleString()}</td><td>{channels.find((channel) => channel.id === event.channelId)?.code || event.channelId}</td><td><Badge value={event.type} /></td><td>{event.resourceType} / <span className="mono">{event.resourceId}</span></td><td>{event.externalResourceCode || '—'}</td><td className="mono">{event.sourceOutboxEventId}</td></tr>)}</tbody></table></div></Panel>}
    {tab === 'Readiness Inspector' && <Panel title="Readiness inspector"><p className="muted">All gates are evaluated server-side against the canonical supply and commercial sources.</p><div className="form-grid five"><Field label="Channel"><select value={readinessForm.channelId} onChange={(e) => setReadinessForm({ ...readinessForm, channelId: e.target.value })}><option value="">Select</option>{channels.map((channel) => <option key={channel.id} value={channel.id}>{channel.code}</option>)}</select></Field><Field label="Product ID"><input value={readinessForm.productId} onChange={(e) => setReadinessForm({ ...readinessForm, productId: e.target.value })} /></Field><Field label="Variant ID"><input value={readinessForm.variantId} onChange={(e) => setReadinessForm({ ...readinessForm, variantId: e.target.value })} /></Field><Field label="Rate Plan ID"><input value={readinessForm.ratePlanId} onChange={(e) => setReadinessForm({ ...readinessForm, ratePlanId: e.target.value })} /></Field><Field label="Currency"><input value={readinessForm.currency} onChange={(e) => setReadinessForm({ ...readinessForm, currency: e.target.value.toUpperCase() })} /></Field><Field label="Units"><input type="number" min="1" value={readinessForm.units} onChange={(e) => setReadinessForm({ ...readinessForm, units: e.target.value })} /></Field><button disabled={busy || !readinessForm.channelId || !readinessForm.productId || !readinessForm.variantId || !readinessForm.ratePlanId} onClick={() => void inspect()}>Inspect readiness</button></div>{readiness && <div className="table-wrap"><table><thead><tr><th>Gate</th><th>Status</th><th>Reason</th><th>Explanation</th></tr></thead><tbody>{readiness.gates?.map((gate: any) => <tr key={gate.gate}><td>{gate.gate}</td><td><Badge value={gate.status} /></td><td className="mono">{gate.code || '—'}</td><td>{gate.message || gate.code || 'Not evaluated'}</td></tr>)}</tbody></table></div>}</Panel>}
    </fieldset>}
  </>;
}

function MappingTable({ rows, kind, code, id, onStatus }: { rows: any[]; kind: string; code: string; id: string; onStatus: (row: any, status: string) => void }) { return <div className="table-wrap"><table><thead><tr><th>Channel</th><th>Resource</th><th>Canonical code</th><th>External code</th><th>Status</th><th>Version</th><th>Readiness action</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td>{row.channel?.code}</td><td>{kind}</td><td>{row[id] || row.product?.productCode || row.variant?.variantCode || row.ratePlan?.ratePlanCode}</td><td className="mono">{row[code]}</td><td><Badge value={row.status} /></td><td>{row.version}</td><td>{row.status !== 'RETIRED' && <><button disabled={row.status === 'ACTIVE'} onClick={() => void onStatus(row, 'ACTIVE')}>Activate</button><button disabled={row.status !== 'ACTIVE'} onClick={() => void onStatus(row, 'DISABLED')}>Disable</button><button onClick={() => void onStatus(row, 'RETIRED')}>Retire</button></>}</td></tr>)}</tbody></table></div>; }
function CredentialTable({ rows, channels, onRevoke }: {
  rows: AdminChannelCredential[]; channels: DistributionChannel[]; onRevoke: (id: string) => void;
}) {
  if (!rows.length) return <p>No credentials recorded.</p>;
  const now = Date.now();
  return <div className="table-wrap"><table>
    <thead><tr><th scope="col">Channel</th><th scope="col">Name</th><th scope="col">Prefix</th>
      <th scope="col">Scopes</th><th scope="col">Expiry</th><th scope="col">Status</th><th scope="col" aria-label="Actions" /></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>
      <td>{channels.find(channel => channel.id === row.channelId)?.code}</td><td>{row.name}</td><td className="mono">{row.keyPrefix}</td>
      <td>{row.scopes.join(', ')}</td><td>{row.expiresAt ? contractDate.format(new Date(row.expiresAt)) : 'Never'}</td>
      <td><Badge value={credentialStatus(row, now)} /></td>
      <td>{row.status === 'ACTIVE' && <button className="btn small" type="button" onClick={() => onRevoke(row.id)}>Revoke</button>}</td>
    </tr>)}</tbody>
  </table></div>;
}
