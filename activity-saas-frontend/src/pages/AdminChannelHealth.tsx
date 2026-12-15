import { Fragment, useState } from 'react';
import { Badge, Panel } from '../components/Ui';
import type { OperationalAlert } from '../layouts/adminAlerts';

type Money = Array<{ currency: string; amount: string }> | null;
type Channel = {
  id: string; code: string; name: string; type: string; active: boolean; contracted: boolean;
  capabilities?: string[];
  products: number; calls: number; requestErrors: number; syncErrors: number; categoryIssues?: number; lastFeedAt: string | null; gmv: Money;
};
export type ChannelHealth = {
  channels: Channel[]; legacySales: Array<{ code: string; name: string; type: string | null; gmv: Money }>;
  failures: Array<{ sourceEventId: string; resourceType: string; resourceId: string; channelId: string | null;
    affectedChannelIds?: string[];
    errorCode: string; firstFailedAt: string; attempts: number;
    product?: { id?: string; title: string; code: string; vendor: string } | null; vendorRequest?: { code: string } | null }> | null;
  mmtCategoryIssues?: Array<{ productId: string; channelId: string; title: string; code: string; vendor: string;
    category: { id: string; name: string } }> | null;
};
export type AdminChannelCredential = {
  id: string; channelId: string; name: string; keyPrefix: string; status: string;
  expiresAt?: string | null; scopes: string[];
};
export function credentialStatus(credential: AdminChannelCredential, now: number) {
  return credential.status === 'ACTIVE' && credential.expiresAt && Date.parse(credential.expiresAt) <= now
    ? 'EXPIRED' : credential.status;
}
export function partnerCredentialsHref(channelId?: string) {
  const params = new URLSearchParams({ section: 'credentials' });
  if (channelId) params.set('channelId', channelId);
  return import.meta.env.BASE_URL + 'admin/distribution?' + params;
}
export type ChannelProductScope = { productId: string; channelId: string };
export type ChannelIssueFilter = { channelId?: string; kind?: OperationalAlert['issueKind'] };
const capabilityLabels: Record<string, string> = {
  CATALOG_READ: 'Catalogue', AVAILABILITY_READ: 'Availability', PRICING_READ: 'Pricing', EVENT_READ: 'Events',
};
const groups = [
  ['DIRECT', 'Website & app'], ['INTERNAL_MARKETPLACE', 'Agent portal'], ['OTA', 'OTA channels'], ['PARTNER_API', 'Partner API'],
];
const time = (value: string) => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const number = new Intl.NumberFormat('en-IN');
const errorRate = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 });
function age(value: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(value)) / 60000));
  if (!Number.isFinite(minutes)) return '—';
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)} d`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)} h`;
  return minutes > 0 ? `${minutes} min` : 'Just now';
}
function money(amounts: Money) {
  if (!amounts) return 'Restricted';
  return amounts.length ? amounts.map(({ currency, amount }) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(amount))).join(' + ') : '—';
}
function status(channel: Channel) {
  if (!channel.active) return 'Disabled';
  if (channel.syncErrors && channel.categoryIssues) return `${channel.syncErrors + channel.categoryIssues} channel issues`;
  if (channel.syncErrors) return `${channel.syncErrors} feed ${channel.syncErrors === 1 ? 'error' : 'errors'}`;
  if (channel.categoryIssues) return `${channel.categoryIssues} category mapping ${channel.categoryIssues === 1 ? 'issue' : 'issues'}`;
  if (channel.type !== 'DIRECT' && !channel.contracted) return 'No active contract';
  if (channel.requestErrors) return 'Request errors';
  return channel.lastFeedAt || channel.calls ? 'Healthy' : 'Configured';
}

function partnerStatus(channel: Channel, activeKeys: number, scopes: string[] | undefined) {
  if (!channel.active) return 'Disabled';
  if (!channel.contracted) return 'No active contract';
  if (!activeKeys) return 'No active key';
  if (scopes && !scopes.length) return 'No permitted scopes';
  return status(channel);
}

export default function AdminChannelHealth({ health, credentials, managing, busy, feedback, onProject, onRetryAll, onPartner,
  onAskVendor, onViewVendorRequest, canOpenProducts = false, scope, issueFilter, onFilterIssues }: {
  health: ChannelHealth; credentials: AdminChannelCredential[]; managing: boolean; busy: boolean; feedback: string;
  onProject: (sourceEventId: string) => void; onRetryAll: (sourceEventIds: string[]) => void; onPartner: () => void;
  onAskVendor: (sourceEventId: string, message: string) => Promise<boolean>;
  onViewVendorRequest?: (sourceEventId: string) => void;
  canOpenProducts?: boolean;
  scope?: ChannelProductScope;
  issueFilter?: ChannelIssueFilter;
  onFilterIssues?: (channelId?: string) => void;
}) {
  const [draft, setDraft] = useState<{ id: string; message: string }>();
  const channels = scope ? health.channels.filter(channel => channel.id === scope.channelId) : health.channels;
  const failures = health.failures?.flatMap(failure => {
    const ids = failure.affectedChannelIds?.length ? failure.affectedChannelIds : failure.channelId ? [failure.channelId] : [];
    if (issueFilter?.kind === 'category' || (issueFilter?.channelId && !ids.includes(issueFilter.channelId))) return [];
    if (scope && ((ids.length && !ids.includes(scope.channelId)) ||
      (failure.product?.id !== scope.productId && !(failure.resourceType === 'Product' && failure.resourceId === scope.productId)))) return [];
    const affectedChannels = health.channels.filter(channel => ids.includes(channel.id));
    if (issueFilter?.kind === 'unassigned-feed' && affectedChannels.length > 0) return [];
    return [{ ...failure, affectedChannels }];
  });
  const categoryIssues = (health.mmtCategoryIssues ?? []).filter(issue => issueFilter?.kind !== 'feed' && issueFilter?.kind !== 'unassigned-feed' &&
    (!issueFilter?.channelId || issue.channelId === issueFilter.channelId) &&
    (!scope || (issue.productId === scope.productId && issue.channelId === scope.channelId)));
  const filters = [
    issueFilter?.channelId && (channels.find(channel => channel.id === issueFilter.channelId)?.name || 'Selected channel'),
    issueFilter?.kind === 'feed' && 'Feed errors',
    issueFilter?.kind === 'unassigned-feed' && 'Feed errors without an identified channel',
    issueFilter?.kind === 'category' && 'Category mapping',
  ].filter(Boolean);
  const otherSales = scope ? [] : health.legacySales.filter(s => !s.type);
  const partners = channels.filter(c => ['OTA', 'PARTNER_API'].includes(c.type));
  const productTitle = (title: string, id?: string) => canOpenProducts && id
    ? <a className="link-button" href={import.meta.env.BASE_URL + 'admin/products?' + new URLSearchParams({ productId: id })}>{title}</a>
    : title;
  const now = Date.now();
  return <div className={scope ? 'channel-health scoped' : 'channel-health'}>
    <div className="channel-health-cards">
      {groups.map(([type, label]) => {
        const rows = channels.filter(c => c.type === type);
        const recorded = scope ? [] : health.legacySales.filter(s => s.type === type);
        if (scope && !rows.length) return null;
        const count = rows.length + recorded.length;
        const heading = count === 1 ? (rows[0] ?? recorded[0]).name : label;
        return <article className="overview-card" key={type}>
          <h3>{heading}</h3>
          {recorded.map(s => <div className="channel-health-source" key={'sale:' + s.code}>
            {s.name !== heading && <strong>{s.name}</strong>}
            <p>GMV 30 d {money(s.gmv)}</p>
            <small>Bookings recorded · No channel feed configured</small>
          </div>)}
          {rows.map(c => <div className="channel-health-source" key={c.id}>
            {c.name !== heading && <strong>{c.name}</strong>}
            <span data-health={status(c)}><Badge value={status(c)} /></span>
            <p>{c.products} live mapped products · GMV 30 d {money(c.gmv)}</p>
            <small>{c.lastFeedAt ? 'Last feed update ' + time(c.lastFeedAt) : 'No feed update recorded'}</small>
            {failures && onFilterIssues && (c.syncErrors > 0 || Boolean(c.categoryIssues)) &&
              <button type="button" className="btn small channel-issue-link" disabled={busy} aria-label={`View ${c.name} sync errors`}
                onClick={() => onFilterIssues(c.id)}>View errors</button>}
          </div>)}
          {count === 0 && <p>No channel configured</p>}
        </article>;
      })}
    </div>
    {otherSales.length > 0 && <details><summary>Other recorded booking sources</summary>
      {otherSales.map(s => <p key={s.code}>{s.name} · GMV 30 d {money(s.gmv)}</p>)}
    </details>}
    {failures && <div id="sync-errors"><Panel title="Sync errors" className="channel-health-table"
      action={(filters.length > 0 || managing && !scope && failures.length > 0) && <div className="status-actions">
        {filters.length > 0 && onFilterIssues && <button type="button" className="btn small" disabled={busy}
          onClick={() => onFilterIssues()}>Show all errors</button>}
        {managing && !scope && failures.length > 0 && <button type="button" className="btn small" disabled={busy}
          onClick={() => onRetryAll(failures.map(failure => failure.sourceEventId))}>Retry all</button>}
      </div>}>
      {filters.length > 0 && <p className="muted">Showing {filters.join(' · ')}</p>}
      {feedback && <p role="status">{feedback}</p>}
      {failures.length || categoryIssues.length ? <div className="table-wrap"><table><thead><tr>
        <th scope="col">Product</th><th scope="col">Channel</th><th scope="col">Error</th><th scope="col">Since</th>{managing && <th scope="col">Action</th>}
      </tr></thead>
        <tbody>{categoryIssues.map(issue => <tr key={issue.channelId + ':' + issue.productId}>
          <td>{productTitle(issue.title, issue.productId)}<small>{issue.code} · {issue.vendor}</small></td>
          <td>{channels.find(channel => channel.id === issue.channelId)?.name || 'MakeMyTrip'}</td>
          <td>Category not mapped · {issue.category.name}</td><td>—</td>
          {managing && <td><a className="btn small" href={import.meta.env.BASE_URL + 'admin/catalogue?' +
            new URLSearchParams({ mapCategory: issue.category.id, returnProduct: issue.productId, returnChannel: issue.channelId })}>Map category</a></td>}
        </tr>)}
        {failures.map(f => <Fragment key={f.sourceEventId}>
          <tr><td>{productTitle(f.product?.title || f.resourceType, f.product?.id)}<small>{f.product ? f.product.code + ' · ' + f.product.vendor : f.resourceId}</small></td>
            <td>{f.affectedChannels.map(channel => channel.name).join(', ') || 'Distribution feed'}</td>
            <td>{f.affectedChannels.length > 1 ? 'Feed update rolled back' : 'Feed update failed'}
              {f.errorCode !== 'PROJECTION_FAILED' && <small>{f.errorCode}</small>}</td>
            <td><time dateTime={f.firstFailedAt} title={time(f.firstFailedAt)}>{age(f.firstFailedAt, now)}</time>
              <small>{f.attempts} {f.attempts === 1 ? 'attempt' : 'attempts'}</small></td>
            {managing && <td><div className="status-actions">
              <button type="button" className="btn small" disabled={busy} onClick={() => onProject(f.sourceEventId)}>Retry</button>
              {f.vendorRequest ? <button type="button" className="btn small" disabled={busy || !onViewVendorRequest}
                onClick={() => onViewVendorRequest?.(f.sourceEventId)}>View request {f.vendorRequest.code}</button> : f.product && <button type="button" className="btn small"
                disabled={busy} aria-expanded={draft?.id === f.sourceEventId}
                onClick={() => setDraft({ id: f.sourceEventId, message: '' })}>Ask vendor</button>}
            </div></td>}
          </tr>
          {managing && f.product && !f.vendorRequest && draft?.id === f.sourceEventId && <tr><td colSpan={5}>
            <form className="channel-vendor-request" onSubmit={async event => {
              event.preventDefault();
              if (await onAskVendor(draft.id, draft.message.trim())) setDraft(undefined);
            }}>
              <label className="field"><span>Message to {f.product.vendor} about {f.product.title}</span>
                <textarea rows={3} required minLength={5} maxLength={1200} disabled={busy} value={draft.message} autoFocus
                  onChange={event => setDraft({ id: f.sourceEventId, message: event.target.value })} /></label>
              <p className="muted">The request appears in the vendor’s Voya Support inbox.</p>
              <div className="status-actions">
                <button type="submit" className="btn small primary" disabled={busy || draft.message.trim().length < 5}>Send request</button>
                <button type="button" className="btn small" disabled={busy} onClick={() => setDraft(undefined)}>Cancel</button>
              </div>
            </form>
          </td></tr>}
        </Fragment>)}</tbody></table></div>
        : <p>{filters.length ? 'No outstanding errors match this view.'
          : scope ? 'No outstanding feed sync errors for this product and channel.' : 'No outstanding feed sync errors.'}</p>}
    </Panel></div>}
    {(!scope || partners.length > 0) && <Panel title="API partners" className="channel-health-table"
      action={managing && !scope && <button type="button" className="btn small primary" onClick={onPartner}>+ New partner</button>}>
      {partners.length ? <div className="table-wrap"><table><thead><tr>
        <th scope="col">Partner</th><th scope="col">Key</th><th scope="col" className="num">Products</th>
        <th scope="col" className="num">Calls · 24 h</th><th scope="col" className="num">Errors</th><th scope="col">Status</th>
      </tr></thead>
        <tbody>{partners.map(c => {
          const keys = credentials.filter(key => key.channelId === c.id && credentialStatus(key, now) === 'ACTIVE');
          const access = c.active && c.contracted ? c.capabilities?.filter(capability => keys.some(key => key.scopes?.includes(capability))) : [];
          const partnerHealth = partnerStatus(c, keys.length, access);
          return <tr key={c.id}><td><strong>{c.name}</strong><small>{c.code}</small>
            {access?.length ? <small>{access.map(capability => capabilityLabels[capability] || capability).join(', ')}</small> : null}</td>
            <td>{keys.map(k => '••••' + k.keyPrefix.slice(-4)).join(', ') || '—'}
              <small><a className="link-button" href={partnerCredentialsHref(c.id)} aria-label={'View credentials for ' + c.name}>View credentials</a></small>
            </td><td className="num">{number.format(c.products)}</td>
            <td className="num">{number.format(c.calls)}</td><td className="num">
              {c.calls > 0 ? <>{errorRate.format(c.requestErrors / c.calls)}<small>{number.format(c.requestErrors)} errors</small></> : '—'}
            </td><td><span data-health={partnerHealth}><Badge value={partnerHealth} /></span></td></tr>;
        })}</tbody></table></div> : <p>No API partners configured.</p>}
    </Panel>}
  </div>;
}
