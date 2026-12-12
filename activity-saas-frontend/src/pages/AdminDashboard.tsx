import { useEffect, useState } from 'react';
import { api } from '../api';

type Summary = { vendors: number; pendingVendors: number; products?: number; reviewActivities: number; bookings: number; pendingBookings: number; gmv30d?: number; netRevenue30d?: number; periodLabel?: string; periodBookings?: number; dailyGmv?: Array<{ date: string; value: number }>; channelMix?: Array<{ channel: string; count: number; value?: number }>; topVendors?: Array<{ name: string; category: string; bookings: number; value: number; netRevenue: number; margin: number | null; rating: number | null }>; approvals?: { total: number; vendors: number; products: number; agents: number; refunds: number; payouts: number }; alerts?: string[] };
type LookupPage = 'vendors' | 'agents' | 'products' | 'matching' | 'bookings' | 'settlements' | 'commercial' | 'promotions' | 'approvals' | 'audit' | 'users' | 'distribution';
export default function AdminDashboard({ onNavigate }: { onNavigate: (page: LookupPage | 'review', options?: { q?: string }) => void }) {
  const [data, setData] = useState<Summary | null>(null);
  const [period, setPeriod] = useState<'30d' | 'month' | 'fy'>('30d');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    api.request<Summary>(`/admin/dashboard?period=${period}`).then(result => {
      if (active) setData(result);
    }).catch((e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [period]);
  if (error && !data) return <div className="alert error">{error}</div>; if (!data) return <div className="loading">Loading admin dashboard…</div>;
  const periodLabel = data.periodLabel || (period === '30d' ? 'last 30 days' : period === 'month' ? 'this month' : 'FY to date');
  const money = (value: number) => '₹' + value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const trend = data.dailyGmv || [];
  const peak = Math.max(1, ...trend.map(day => day.value));
  const counts = data.approvals;
  const queue = [
    ['Vendors', counts?.vendors], ['Products', counts?.products], ['Travel agents', counts?.agents],
    ['Refunds', counts?.refunds], ['Payouts', counts?.payouts],
  ] as const;
  return <section className="admin-overview">
    <div className="admin-hero">
      <div><h2>Marketplace overview</h2><p className="muted">{periodLabel} · all channels</p></div>
      <div className="admin-dashboard-tools">
        <select aria-label="Period" value={period} onChange={event => setPeriod(event.target.value as typeof period)}>
          <option value="30d">Last 30 days</option><option value="month">This month</option><option value="fy">FY to date</option>
        </select>
        <button className="btn primary" onClick={() => onNavigate('approvals')}>Open work queue</button>
      </div>
    </div>
    <div className="kpi-row">
      <div className="kpi-card"><span>GMV</span><strong>{money(data.gmv30d ?? 0)}</strong><small>{periodLabel}</small></div>
      <div className="kpi-card"><span>Net revenue</span><strong>{money(data.netRevenue30d ?? 0)}</strong><small>Take rate {data.gmv30d && data.netRevenue30d != null ? (100 * data.netRevenue30d / data.gmv30d).toFixed(1) + '%' : '—'}</small></div>
      <div className="kpi-card"><span>Bookings</span><strong>{data.periodBookings ?? data.channelMix?.reduce((sum, ch) => sum + ch.count, 0) ?? '—'}</strong><small>{periodLabel}</small></div>
      <div className="kpi-card queue-total"><span>Work queue</span><strong>{counts?.total ?? '—'}</strong><small>Approvals waiting</small></div>
    </div>
    <div className="overview-columns">
      <div className="overview-stack">
        <section className="overview-card"><h3>GMV per day</h3>
          {trend.length && trend.some(day => day.value !== 0) ? <>
            <div className="overview-bars" role="img" aria-label={'Daily gross merchandise value, ' + periodLabel}>
              {trend.map(day => <span key={day.date} title={day.date + ' · ' + money(day.value)} style={{ height: (100 * day.value / peak) + '%' }} />)}
            </div>
            <div className="overview-range"><small>{trend[0].date}</small><small>{trend[trend.length - 1].date}</small></div>
            <details><summary>Daily amounts</summary><dl>{trend.map(day => <div key={day.date}><dt>{day.date}</dt><dd>{money(day.value)}</dd></div>)}</dl></details>
          </> : <p className="muted">{trend.length ? 'No GMV recorded in this period.' : 'Daily totals unavailable.'}</p>}
        </section>
        <section className="overview-card"><h3>By channel</h3>
          {data.channelMix?.length ? data.channelMix.map(ch => <div className="channel-value" key={ch.channel}>
            <b>{ch.channel.replaceAll('_', ' ')}</b>
            <progress aria-label={ch.channel + ' share of GMV'} value={ch.value ?? 0} max={Math.max(1, data.gmv30d ?? 0)} />
            <span>{ch.value != null ? money(ch.value) : ch.count + ' bookings'}</span>
          </div>) : <p className="muted">No bookings recorded for this period.</p>}
        </section>
        <section className="overview-card"><h3>Top vendors</h3><div className="table-wrap"><table>
          <thead><tr><th>Vendor</th><th>GMV</th><th>Bookings</th><th>Net revenue</th><th>Margin</th><th>Rating</th></tr></thead>
          <tbody>{data.topVendors?.map(v => <tr key={v.name}><td>{v.name}<small>{v.category}</small></td><td>{money(v.value)}</td><td>{v.bookings}</td><td>{money(v.netRevenue)}</td><td>{v.margin == null ? '—' : v.margin.toFixed(1) + '%'}</td><td>{v.rating == null ? '—' : v.rating.toFixed(1)}</td></tr>)}</tbody>
        </table></div>{!data.topVendors?.length && <p className="muted">No vendor bookings in this period.</p>}</section>
      </div>
      <div className="overview-stack">
        <section className="overview-card"><h3>Work queue</h3><dl>{queue.map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count ?? '—'}</dd></div>)}</dl><button className="btn small" onClick={() => onNavigate('review')}>Open product review queue</button></section>
        <section className="overview-card"><h3>Alerts</h3>{data.alerts?.length ? <ul>{data.alerts.map(alert => <li key={alert}>{alert}</li>)}</ul> : <p className="muted">No active operational alerts.</p>}</section>
        <section className="overview-card"><h3>Supply health</h3><dl>
          <div><dt>Vendor accounts</dt><dd>{data.vendors}</dd></div><div><dt>Products</dt><dd>{data.products ?? '—'}</dd></div>
          <div><dt>Pending vendor verification</dt><dd>{data.pendingVendors}</dd></div>
        </dl><button className="btn small" onClick={() => onNavigate('vendors')}>Review vendor onboarding</button></section>
      </div>
    </div>
  </section>;
}
