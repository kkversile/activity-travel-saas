import { useEffect, useState } from 'react';
import { api } from '../api';
import { queueLabels } from './admin-work-queue-labels';

type Destination = 'vendors' | 'agents' | 'products' | 'bookings' | 'approvals' | 'distribution';
type Navigation = { q?: string; queueType?: string; queueView?: 'mine' | 'all' | 'overdue'; section?: 'sync-errors' };
type Market = {
  currency: string; gmv: number; bookings: number; cancelled: number; disputes?: number;
  netRevenue?: number | null; revenueRecorded?: number; changePercent: number | null;
  dailyGmv: { date: string; value: number }[];
  channels: { channel: string; count: number; value: number }[];
  vendors: { id: string; name: string; city?: string | null; value: number; bookings: number; rating?: number | null; acceptance?: number | null; decisions?: number }[];
};
type Queue = { total: number; overdue: number; types: { type: string; count: number; overdue: number }[] };
type Health = { liveProducts?: number; revisedThisPeriod?: number; verifiedVendors?: number; vendorOnboarding?: number;
  activeAgents?: number; pendingApplications?: number; averageQcHours?: number | null; vendorAcceptance?: { rate: number | null; decisions: number } };
type Alert = { count: number; singular: string; plural: string; page: Destination; q?: string; vendorId?: string; section?: 'sync-errors' };
type Summary = { periodLabel: string; market?: Market[]; queue: Queue; health: Health; alerts?: Alert[] };

const labels: Record<string, string> = {
  SUPPLY: 'Supply', QC: 'QC / Content', OPERATIONS: 'Ops & Support', FINANCE: 'Finance', REVENUE: 'Revenue', AGENT_MANAGER: 'Agent manager',
};
const channelNames: Record<string, string> = {
  VOYA_AGENT: 'Agent portal', VENDOR_WEBSITE: 'Vendor website', VOYA_WEB: 'Website & app', VOYA_WEBSITE: 'Website & app', MMT: 'MakeMyTrip (API)',
  MAKE_MY_TRIP: 'MakeMyTrip (API)', MAKEMYTRIP: 'MakeMyTrip (API)',
};
const channelName = (code: string) => channelNames[code] || code.replaceAll('_', ' ');
const dateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const percent = (value: number) => value.toFixed(1).replace(/\.0$/, '') + '%';

export default function AdminDashboard({ role, canNavigate, onNavigate, onOpenVendor, onQueueLoaded }: {
  role: string; canNavigate: (page: Destination) => boolean;
  onNavigate: (page: Destination, options?: Navigation) => void; onOpenVendor: (vendorId: string) => void; onQueueLoaded: (count: number) => void;
}) {
  const [data, setData] = useState<Summary | null>(null);
  const [period, setPeriod] = useState<'30d' | 'month' | 'fy'>('30d');
  const [currency, setCurrency] = useState('INR');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    api.request<Summary>(`/admin/dashboard?period=${period}`).then(result => {
      if (!active) return;
      setData(result);
      onQueueLoaded(result.queue?.total ?? 0);
    }).catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [period, onQueueLoaded]);
  if (error && !data) return <div className="alert error">{error}</div>;
  if (!data) return <div className="loading">Loading admin dashboard…</div>;

  const market = data.market?.find(row => row.currency === currency) ?? data.market?.[0];
  const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: market?.currency || 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(value);
  const trend = market?.dailyGmv ?? [];
  const peak = Math.max(1, ...trend.map(day => day.value));
  const dateRange = trend.length ? dateLabel.formatRange(new Date(trend[0].date), new Date(trend[trend.length - 1].date)) : null;
  const overview = data.health ?? {};
  const acceptance = overview.vendorAcceptance;
  const queue = data.queue;
  const queueTypes = queue?.types ?? [];
  const periodLabel = data.periodLabel || 'last 30 days';
  const alerts = (data.alerts ?? []).filter(alert => canNavigate(alert.page));
  const showHealth = overview.liveProducts != null || overview.verifiedVendors != null || overview.activeAgents != null || overview.averageQcHours != null || acceptance != null;
  return <section className="admin-overview">
    <div className="admin-hero">
      <div><h2>Marketplace overview</h2><p className="muted">{periodLabel} · all channels · viewing as {labels[role] || role}</p></div>
      <div className="admin-dashboard-tools">
        {Boolean(data.market && data.market.length > 1) && <select aria-label="Currency" value={market?.currency} onChange={event => setCurrency(event.target.value)}>
          {data.market?.map(row => <option key={row.currency}>{row.currency}</option>)}
        </select>}
        <select aria-label="Period" value={period} onChange={event => setPeriod(event.target.value as typeof period)}>
          <option value="30d">Last 30 days</option><option value="month">This month</option><option value="fy">FY to date</option>
        </select>
        {canNavigate('approvals') && <button className="btn primary" onClick={() => onNavigate('approvals', { queueView: 'mine' })}>Open my queue</button>}
      </div>
    </div>
    <div className="kpi-row">
      {market && <>
        <div className="kpi-card"><span>GMV</span><strong>{money(market.gmv)}</strong><small>{market.changePercent == null ? periodLabel : `${market.changePercent >= 0 ? '+' : ''}${percent(market.changePercent)} vs previous 30 days`}</small></div>
        {market.revenueRecorded != null && <div className="kpi-card"><span>Net revenue</span><strong>{market.netRevenue == null ? '—' : money(market.netRevenue)}</strong>
          <small>{market.revenueRecorded === market.bookings && market.gmv && market.netRevenue != null
            ? 'Take rate ' + percent(100 * market.netRevenue / market.gmv) : `${market.revenueRecorded} of ${market.bookings} bookings have recorded revenue`}</small></div>}
        <div className="kpi-card"><span>Bookings</span><strong>{market.bookings.toLocaleString('en-IN')}</strong>
          <small>{market.bookings > 0 ? 'Cancellation ' + percent(100 * market.cancelled / market.bookings) : periodLabel}
            {market.disputes != null ? ' · ' + market.disputes + (market.disputes === 1 ? ' open dispute' : ' open disputes') : ''}</small></div>
      </>}
      {!market && overview.liveProducts != null && <div className="kpi-card"><span>Live products</span><strong>{overview.liveProducts}</strong><small>{overview.revisedThisPeriod} current revisions reviewed in this period</small></div>}
      <div className="kpi-card queue-total"><span>Work queue</span><strong>{queue?.total ?? '—'}</strong><small>{queue?.overdue ?? 0} past SLA</small></div>
    </div>
    <div className="overview-columns">
      {market && <div className="overview-stack">
        <section className="overview-card"><div className="overview-card-heading"><h3>GMV per day</h3>
          {dateRange && <small className="muted">{dateRange}</small>}</div>
          {trend.some(day => day.value !== 0) ? <>
            <div className="overview-bars" role="img" aria-label={'Daily gross merchandise value, ' + periodLabel}>
              {trend.map(day => <span key={day.date} title={day.date + ' · ' + money(day.value)} style={{ height: (100 * day.value / peak) + '%' }} />)}
            </div>
            <details><summary>Daily amounts</summary><dl>{trend.map(day => <div key={day.date}><dt>{day.date}</dt><dd>{money(day.value)}</dd></div>)}</dl></details>
          </> : <p className="muted">No GMV recorded in this period.</p>}
        </section>
        <section className="overview-card"><h3>By channel</h3>
          {market.channels.length ? market.channels.map(ch => <div className="channel-value" key={ch.channel}>
            <b>{channelName(ch.channel)}</b>
            <progress aria-label={channelName(ch.channel) + ' share of GMV'} value={ch.value} max={Math.max(1, market.gmv)} />
            <span>{money(ch.value)}</span>
          </div>) : <p className="muted">No bookings recorded for this period.</p>}
        </section>
        <section className="overview-card"><h3>Top vendors</h3><div className="table-wrap"><table>
          <thead><tr><th>Vendor</th><th>GMV</th><th>Bookings</th><th>Acceptance · 90 d</th><th>Rating</th></tr></thead>
          <tbody>{market.vendors.map(v => <tr key={v.id}><td>{canNavigate('vendors')
            ? <button className="link-button" onClick={() => onOpenVendor(v.id)}>{v.name}</button> : v.name}
            {v.city && <small>{v.city}</small>}</td><td>{money(v.value)}</td><td>{v.bookings}</td>
            <td>{v.acceptance == null ? '—' : <span title={v.decisions + ' recorded decisions'}>{percent(v.acceptance)}</span>}</td>
            <td>{v.rating == null ? '—' : v.rating.toFixed(1)}</td></tr>)}</tbody>
        </table></div>{!market.vendors.length && <p className="muted">No vendor bookings in this period.</p>}</section>
      </div>}
      <div className="overview-stack">
        <section className="overview-card"><div className="overview-card-heading"><h3>Work queue</h3>
          {canNavigate('approvals') && <button className="link-button" aria-label="Open all work items" onClick={() => onNavigate('approvals', { queueView: 'all' })}>Open</button>}</div>
          {queueTypes.length ? <dl>{queueTypes.map(group => <div key={group.type}>
            <dt><button className="link-button" onClick={() => onNavigate('approvals', { queueType: group.type })}>{queueLabels[group.type] || group.type.replaceAll('_', ' ')}</button></dt>
            <dd>{group.count}{group.overdue > 0 && <small className="queue-sla overdue">{group.overdue} overdue</small>}</dd>
          </div>)}</dl> : <p className="muted">No work items waiting.</p>}
        </section>
        <section className="overview-card"><h3>Alerts</h3>
          {alerts.map(alert => <div className={alert.section === 'sync-errors' ? 'overview-alert sync-alert' : 'overview-alert'} key={alert.page + (alert.vendorId ?? alert.q ?? '')}>
            <span>{alert.count} {alert.count === 1 ? alert.singular : alert.plural}</span>
            <button className="btn small" onClick={() => alert.vendorId ? onOpenVendor(alert.vendorId) : onNavigate(alert.page, { q: alert.q, section: alert.section })}>Open</button>
          </div>)}
          {queueTypes.filter(group => group.overdue > 0 && group.type === 'PRODUCT').map(group => <div className="overview-alert" key={group.type}>
            <span>{group.overdue} {group.overdue === 1 ? 'product review is' : 'product reviews are'} past SLA</span>
            <button className="btn small" onClick={() => onNavigate('approvals', { queueType: group.type, queueView: 'overdue' })}>Open</button>
          </div>)}
          {queueTypes.filter(group => group.type === 'PAYOUT').map(group => <div className="overview-alert" key={group.type}>
            <span>{group.count} {group.count === 1 ? 'payout is' : 'payouts are'} waiting for release review</span>
            <button className="btn small" onClick={() => onNavigate('approvals', { queueType: group.type })}>Open</button>
          </div>)}
          {!alerts.length && !queueTypes.some(group => group.type === 'PAYOUT' || group.type === 'PRODUCT' && group.overdue > 0) &&
            <p className="muted">No active operational alerts.</p>}
        </section>
        {showHealth && <section className="overview-card"><h3>Supply health</h3><dl>
          {overview.liveProducts != null && <div><dt>Live products</dt><dd>{overview.liveProducts}</dd></div>}
          {overview.verifiedVendors != null && <div><dt>Verified vendors</dt><dd>{overview.verifiedVendors} · {overview.vendorOnboarding} pending</dd></div>}
          {overview.activeAgents != null && <div><dt>Active agents</dt><dd>{overview.activeAgents} · {overview.pendingApplications} applications</dd></div>}
          {overview.averageQcHours != null && <div><dt>Average QC time</dt><dd>{Math.round(overview.averageQcHours)} h</dd></div>}
          {acceptance && <div><dt>Vendor acceptance rate · 90 d</dt><dd title={acceptance.decisions + ' recorded decisions'}>
            {acceptance.rate == null ? '—' : percent(acceptance.rate)}</dd></div>}
        </dl></section>}
      </div>
    </div>
  </section>;
}
