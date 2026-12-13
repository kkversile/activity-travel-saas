import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, Panel } from '../components/Ui';

type Agreement = {
  model: 'COMMISSIONABLE' | 'NET_RATE' | null;
  commissionPercent: string | null;
  effectiveFrom: string | null;
  manager: string | null;
  payout: { cycleMode: string; weeklyDay: number | null; settlementDelayDays: number } | null;
  channels: { key: string; name: string; active: boolean; products: number }[];
  boosts: { id: string; product: string; plan: string; agreement: number; offered: number; from: string | null; to: string | null; weekdays: string[]; status: string }[];
  canRequest: boolean;
  request: { reason: string; createdAt: string; reviewedAt: string | null } | null;
};
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const date = (value: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(value));
function payoutName(payout: Agreement['payout']) {
  if (payout?.cycleMode === 'WEEKLY') return payout.weeklyDay == null ? 'Weekly' : 'Weekly · ' + weekdays[payout.weeklyDay];
  if (payout?.cycleMode === 'DAILY') return 'Daily';
  if (payout?.cycleMode === 'FORTNIGHTLY') return 'Fortnightly';
  if (payout?.cycleMode === 'POST_SERVICE') return payout.settlementDelayDays ? 'After service · ' + payout.settlementDelayDays + ' days' : 'After service';
  return payout ? 'Manual' : 'Not configured';
}

export default function PartnerAgreement() {
  const [agreement, setAgreement] = useState<Agreement>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api.request<Agreement>('/vendor/agreement').then(value => { if (active) setAgreement(value); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, []);
  async function requestChange(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api.request('/vendor/agreement/channel-request', { method: 'POST', body: JSON.stringify({ reason }) });
      setNotice('Your request is in the Supply work queue.'); setFormOpen(false); setReason('');
      setAgreement(await api.request<Agreement>('/vendor/agreement'));
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  if (!agreement) return error ? <ErrorBox error={error} /> : <Loading text="Loading agreement…" />;
  const commission = agreement.model === 'COMMISSIONABLE';
  const model = commission ? 'Commission' : agreement.model === 'NET_RATE' ? 'Net rate' : 'Not configured';
  const pending = Boolean(agreement.request && !agreement.request.reviewedAt);
  return <div className="vendor-agreement">
    <header className="partner-page-header"><div><h1>Agreement</h1><p>Your commercial terms, payout schedule and sales channels.</p></div></header>
    {error && <ErrorBox error={error} />}
    {notice && <p className="alert success" role="status">{notice}</p>}
    <div className="kpi-row three">
      <div className="kpi-card"><span>Model</span><strong>{model}</strong><small>{commission ? 'You set selling prices' : agreement.model ? 'You set the net rate you receive' : 'Contact Supply for your terms'}</small></div>
      <div className="kpi-card"><span>Agreement commission</span><strong>{commission && agreement.commissionPercent != null ? Number(agreement.commissionPercent) + '%' : '—'}</strong>
        <small>{commission ? 'Based on your selling price after vendor-funded discounts' : 'No agreement commission for net rates'}</small></div>
      <div className="kpi-card"><span>Payout cycle</span><strong>{payoutName(agreement.payout)}</strong></div>
    </div>
    <Panel title="Key terms"><dl className="agreement-terms">
      <div><dt>Effective from</dt><dd>{agreement.effectiveFrom ? date(agreement.effectiveFrom) : 'Not recorded'}</dd></div>
      <div><dt>Renewal</dt><dd>Contact Supply for renewal terms</dd></div>
      <div><dt>Supply manager</dt><dd>{agreement.manager || 'Supply team'}</dd></div>
      {commission && <div><dt>Commission is charged on</dt><dd>The selling price after vendor-funded discounts.</dd></div>}
      <div><dt>Rate parity</dt><dd>Keep published rates in line with your agreement. An entered MRP is the maximum ticket price.</dd></div>
      <div><dt>Vendor cancellation</dt><dd>The booking’s cancellation and weather policy determines the guest outcome.</dd></div>
      <div><dt>Booking acceptance</dt><dd>On-request bookings have up to 24 hours, according to the rate plan.</dd></div>
    </dl></Panel>
    <Panel title="Where your products are sold">
      <p className="muted">Voya manages channel access. Status reflects active mappings for your live products. {commission
        ? 'For the same selling price and vendor-funded discount, your payout is the same across channels. Voya funds eligible agent discounts and commissions from its share.'
        : 'You receive your agreed net rate. Channel prices are subject to your MRP.'}</p>
      <dl className="agreement-terms">{agreement.channels.map(channel => <div key={channel.key}><dt>{channel.name}{channel.active && <small> · {channel.products} live {channel.products === 1 ? 'product' : 'products'}</small>}</dt>
        <dd><Badge value={channel.active ? 'ON' : 'OFF'} /></dd></div>)}</dl>
      {agreement.request && <p role="status"><b>{pending ? 'Request awaiting Supply review' : 'Request reviewed'}</b> · {date(agreement.request.reviewedAt || agreement.request.createdAt)} · {agreement.request.reason}</p>}
      {agreement.canRequest && !pending && !formOpen && <button className="btn" type="button" onClick={() => setFormOpen(true)}>Ask to change channels</button>}
      {formOpen && <form className="agreement-request" onSubmit={requestChange}>
        <label className="field"><span>Which channels would you like to change?</span><textarea value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={500} required rows={3} /></label>
        <div className="inline-fields"><button className="btn primary" disabled={busy || reason.trim().length < 5}>Send request</button><button className="btn" type="button" disabled={busy} onClick={() => setFormOpen(false)}>Cancel</button></div>
      </form>}
    </Panel>
    <Panel title="Commission boosts you’re offering">
      {!commission ? <p>This applies to vendors on a commission agreement.</p> : !agreement.boosts.length ? <p>No commission boosts on your live rate plans.</p> :
        <div className="table-wrap"><table><thead><tr><th>Product · rate plan</th><th>Agreement</th><th>Offered</th><th>When</th><th>Status</th></tr></thead>
          <tbody>{agreement.boosts.map(boost => <tr key={boost.id}><td>{boost.product}<small>{boost.plan}</small></td><td>{boost.agreement}%</td><td>{boost.offered}%</td>
            <td>{boost.from && boost.to ? date(boost.from) + ' – ' + date(boost.to) : 'Always'}{boost.weekdays.length > 0 && boost.weekdays.length < 7 && <small>{boost.weekdays.map(day => day[0] + day.slice(1).toLowerCase()).join(', ')}</small>}</td><td><Badge value={boost.status} /></td></tr>)}</tbody>
        </table></div>}
      {commission && <p className="muted">Manage boosts in the rate plan’s pricing step. An eligible boost can improve ranking and lower the agent’s buy price. Bookings already made keep their original commission. Ask Supply about changes to your base agreement.</p>}
    </Panel>
  </div>;
}
