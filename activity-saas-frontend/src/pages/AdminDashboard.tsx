import { useEffect, useState } from 'react';
import { api } from '../api';
import { queueLabels } from './admin-work-queue-labels';
import { actionAlerts, type AdminAlertNavigation, type OperationalAlert, type QueueSummary } from '../layouts/adminAlerts';
import type { AdminPage } from '../App';

type Market = {
  currency: string; gmv: number; bookings: number; cancelled: number; disputes?: number;
  netRevenue?: number | null; revenueRecorded?: number; changePercent: number | null;
  dailyGmv: { date: string; value: number }[];
  channels: { channel: string; name?: string; count: number; value: number }[];
  vendors: { id: string; name: string; city?: string | null; value: number; bookings: number; rating?: number | null; acceptance?: number | null; decisions?: number }[];
};
type Health = { liveProducts?: number; revisedThisPeriod?: number; firstPublishedThisMonth?: number; verifiedVendors?: number; vendorOnboarding?: number;
  activeAgents?: number; pendingApplications?: number; openApplications?: number; averageQcHours?: number | null; qcTargetHours?: number;
  vendorAcceptance?: { rate: number | null; decisions: number } };
type Summary = { periodLabel: string; market?: Market[]; comparison?: { label: string; from: string; through: string };
  queue: QueueSummary; health: Health; alerts?: OperationalAlert[] };

const channelNames: Record<string, string> = {
  VOYA_AGENT: 'Agent portal', VENDOR_WEBSITE: 'Vendor website', VOYA_WEB: 'Website & app', VOYA_WEBSITE: 'Website & app', MMT: 'MakeMyTrip (API)',
  MAKE_MY_TRIP: 'MakeMyTrip (API)', MAKEMYTRIP: 'MakeMyTrip (API)',
};
const channelName = (code: string, name?: string) => channelNames[code] || name || code.replaceAll('_', ' ');
const dateLabel = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const comparisonDateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const percent = (value: number) => value.toFixed(1).replace(/\.0$/, '') + '%';

export default function AdminDashboard({ role, canNavigate, canOpenVendorDirectory = false, onNavigate, onOpenVendor, onQueueLoaded }: {
  role: string; canNavigate: (page: AdminPage) => boolean; canOpenVendorDirectory?: boolean;
  onNavigate: (page: AdminPage, options?: AdminAlertNavigation) => void;
  onOpenVendor: (vendorId: string, section?: 'expiring-documents') => void; onQueueLoaded: (queue: QueueSummary | null) => void;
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
      onQueueLoaded(result.queue ?? null);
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
  const tickCount = Math.min(trend.length, 5);
  const tickSpacing = (trend.length - 1) / Math.max(1, tickCount - 1);
  const ticks = Array.from({ length: tickCount }, (_, position) => Math.round(position * tickSpacing));
  const overview = data.health ?? {};
  const applications = overview.openApplications ?? overview.pendingApplications;
  const applicationLabel = applications == null ? '' : applications.toLocaleString('en-IN') +
    (applications === 1 ? ' open application' : ' open applications');
  const comparison = data.comparison;
  const acceptance = overview.vendorAcceptance;
  const queue = data.queue;
  const mine = queue?.mine;
  const queueTypes = mine?.types ?? [];
  const periodLabel = data.periodLabel || 'last 30 days';
  const alerts = actionAlerts(data.alerts ?? [], queue).filter(alert => canNavigate(alert.page));
  const showQc = overview.averageQcHours != null || overview.qcTargetHours != null;
  const showHealth = overview.liveProducts != null || overview.verifiedVendors != null || overview.activeAgents != null || showQc || acceptance != null;
  return <section className="admin-overview">
    <div className="admin-hero">
      <div><h2>Marketplace overview</h2><p className="muted">{periodLabel} · all channels · viewing as {role}</p></div>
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
        <div className="kpi-card"><span>GMV</span><strong>{money(market.gmv)}</strong>
          <small title={comparison && market.changePercent != null
            ? comparisonDateTime.formatRange(new Date(comparison.from), new Date(comparison.through)) + ' IST' : undefined}>
            {market.changePercent == null ? periodLabel
              : `${market.changePercent >= 0 ? '+' : ''}${percent(market.changePercent)} vs ${comparison?.label ?? 'previous 30 days'}`}
          </small></div>
        {market.revenueRecorded != null && <div className="kpi-card"><span>Net revenue</span><strong>{market.netRevenue == null ? '—' : money(market.netRevenue)}</strong>
          <small>{market.revenueRecorded === market.bookings && market.gmv && market.netRevenue != null
            ? 'Take rate ' + percent(100 * market.netRevenue / market.gmv) : `${market.revenueRecorded} of ${market.bookings} bookings have recorded revenue`}</small></div>}
        <div className="kpi-card"><span>Bookings</span><strong>{market.bookings.toLocaleString('en-IN')}</strong>
          <small>{market.bookings > 0 ? 'Cancellation ' + percent(100 * market.cancelled / market.bookings) : periodLabel}
            {market.disputes != null ? ' · ' + market.disputes + (market.disputes === 1 ? ' open dispute' : ' open disputes') : ''}</small></div>
      </>}
      {!market && overview.liveProducts != null && <div className="kpi-card"><span>Live products</span><strong>{overview.liveProducts}</strong><small>{overview.revisedThisPeriod} current revisions reviewed in this period</small></div>}
      <div className="kpi-card queue-total"><span>My queue</span><strong>{mine?.total ?? '—'}</strong><small>{mine ? `${mine.overdue} past SLA` : 'Queue count unavailable'}</small></div>
    </div>
    <div className={market ? 'overview-columns' : 'overview-columns overview-columns-single'}>
      {market && <div className="overview-stack">
        <section className="overview-card"><div className="overview-card-heading"><h3>GMV per day</h3>
          {dateRange && <small className="muted">{dateRange}</small>}</div>
          {trend.some(day => day.value !== 0) ? <>
            <div className="overview-bars" role="img" aria-label={'Daily gross merchandise value, ' + periodLabel}
              style={{ columnGap: `min(1px, ${20 / trend.length}%)` }}>
              {trend.map(day => <span key={day.date} title={day.date + ' · ' + money(day.value)} style={{ height: (100 * day.value / peak) + '%' }} />)}
            </div>
            <div className="overview-axis" aria-hidden="true">
              {ticks.map(index => <time key={trend[index].date} dateTime={trend[index].date}
                style={index > 0 && index < trend.length - 1
                  ? { insetInlineStart: (100 * (index + 0.5) / trend.length) + '%' } : undefined}>
                {dateLabel.format(new Date(trend[index].date))}
              </time>)}
            </div>
            <details><summary>Daily amounts</summary><dl>{trend.map(day => <div key={day.date}><dt>{day.date}</dt><dd>{money(day.value)}</dd></div>)}</dl></details>
          </> : <p className="muted">No GMV recorded in this period.</p>}
        </section>
        <section className="overview-card"><h3>By channel</h3>
          {market.channels.length ? market.channels.map(ch => <div className="channel-value" key={ch.channel}>
            <b>{channelName(ch.channel, ch.name)}</b>
            <progress aria-label={channelName(ch.channel, ch.name) + ' share of GMV'} value={ch.value} max={Math.max(1, market.gmv)} />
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
        <section className="overview-card"><div className="overview-card-heading"><h3>My queue</h3>
          {canNavigate('approvals') && <button className="link-button" aria-label="Open personal work items" onClick={() => onNavigate('approvals', { queueView: 'mine' })}>Open</button>}</div>
          {queueTypes.length ? <dl>{queueTypes.map(group => <div key={group.type}>
            <dt><button className="link-button" onClick={() => onNavigate('approvals', { queueType: group.type, queueView: 'mine' })}>{queueLabels[group.type] || group.type.replaceAll('_', ' ')}</button></dt>
            <dd>{group.count}{group.overdue > 0 && <small className="queue-sla overdue">{group.overdue} overdue</small>}</dd>
          </div>)}</dl> : <p className="muted">{mine ? 'No work items waiting.' : 'Queue count unavailable.'}</p>}
        </section>
        <section className="overview-card" aria-labelledby="admin-operational-alerts-title"><h3 id="admin-operational-alerts-title">Alerts</h3>
          {alerts.map(({ id, label, page, severity, options }) => <div className="overview-alert" data-severity={severity} key={id}>
            <span>{label}</span>
            <button className="btn small" onClick={() => options?.vendorId
              ? onOpenVendor(options.vendorId, options.section === 'expiring-documents' ? options.section : undefined)
              : onNavigate(page, options)}>Open</button>
          </div>)}
          {!alerts.length && <p className="muted">No active operational alerts.</p>}
        </section>
        {showHealth && <section className="overview-card" aria-labelledby="admin-supply-health-title">
          <h3 id="admin-supply-health-title">Supply health</h3><dl>
          {overview.liveProducts != null && <div><dt>Live products</dt><dd className="overview-metric-value">
            {overview.liveProducts.toLocaleString('en-IN')}
            {overview.firstPublishedThisMonth != null &&
              <small className="overview-metric-detail muted">{overview.firstPublishedThisMonth.toLocaleString('en-IN')} first published this month</small>}
          </dd></div>}
          {overview.verifiedVendors != null && <div><dt>Active vendors</dt><dd>
            {overview.verifiedVendors.toLocaleString('en-IN')}
            {overview.vendorOnboarding != null && <> · {canOpenVendorDirectory
              ? <button type="button" className="link-button" onClick={() => onNavigate('vendors', { tab: 'onboarding' })}>
                {overview.vendorOnboarding.toLocaleString('en-IN')} in onboarding
              </button>
              : `${overview.vendorOnboarding.toLocaleString('en-IN')} in onboarding`}</>}
          </dd></div>}
          {overview.activeAgents != null && <div><dt>Active agents</dt><dd>
            {overview.activeAgents.toLocaleString('en-IN')}
            {applicationLabel && <> · {canNavigate('agents')
              ? <button type="button" className="link-button" onClick={() => onNavigate('agents', { tab: 'applications' })}>{applicationLabel}</button>
              : applicationLabel}</>}
          </dd></div>}
          {showQc && <div><dt>Average QC time</dt><dd className="overview-metric-value">
            {overview.averageQcHours == null ? 'No measured reviews' : `${overview.averageQcHours.toLocaleString('en-IN')} working h`}
            {overview.qcTargetHours != null && <small className="overview-metric-detail muted">Target {overview.qcTargetHours} working h</small>}
          </dd></div>}
          {acceptance && <div><dt>Vendor acceptance rate · 90 d</dt><dd title={acceptance.decisions + ' recorded decisions'}>
            {acceptance.rate == null ? '—' : percent(acceptance.rate)}</dd></div>}
        </dl></section>}
      </div>
    </div>
  </section>;
}
