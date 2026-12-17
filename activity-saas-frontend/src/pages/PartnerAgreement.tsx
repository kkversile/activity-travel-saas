import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from '../components/Ui';
import './partner-agreement.css';

type ChannelRequest = {
  reason: string;
  createdAt: string;
  reviewedAt: string | null;
  outcome: 'CHANGED' | 'DECLINED' | 'ACKNOWLEDGED' | null;
  reply: string | null;
};
type Agreement = {
  model: 'COMMISSIONABLE' | 'NET_RATE' | null;
  commissionPercent: string | number | null;
  effectiveFrom: string | null;
  renewalDate: string | null;
  autoRenews: boolean | null;
  rateParity: string | null;
  vendorCancellation: string | null;
  manager: string | null;
  documentAvailable: boolean;
  documentKind?: 'signed' | 'draft' | null;
  payout: { cycleMode: string; weeklyDay: number | null; settlementDelayDays: number; eligibilityTrigger: string } | null;
  channels: { key: string; name: string; status: 'On' | 'Blocked' | 'Off'; products: number }[];
  boosts: { id: string; product: string; plan: string; agreement: number; offered: number; from: string | null; to: string | null; weekdays: string[]; status: string }[];
  canRequest: boolean;
  request: ChannelRequest | null;
};

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const shortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const formatDate = (value: string) => date.format(new Date(value));
const channelDescriptions: Record<string, string> = {
  WEBSITE: 'Guests book directly',
  AGENTS: 'Sold through the Voya agent portal',
  MMT: 'Listed through Voya’s API',
  PARTNERS: 'Distributed through Voya’s partner API',
};
const settlementTriggers: Record<string, string> = {
  BOOKING_CONFIRMED: 'After bookings are confirmed',
  SERVICE_REDEEMED: 'After bookings are redeemed',
  SERVICE_COMPLETED: 'After activities are completed',
};
const requestOutcomes = {
  CHANGED: 'Channel change completed',
  DECLINED: 'Channel change declined',
  ACKNOWLEDGED: 'Request acknowledged',
};

function payoutName(payout: Agreement['payout']) {
  if (!payout) return 'Not configured';
  if (payout.cycleMode === 'WEEKLY') {
    const day = payout.weeklyDay == null ? undefined : weekdays[payout.weeklyDay];
    return day ? 'Weekly · ' + day : 'Weekly';
  }
  if (payout.cycleMode === 'DAILY') return 'Daily';
  if (payout.cycleMode === 'FORTNIGHTLY') return 'Fortnightly';
  if (payout.cycleMode === 'POST_SERVICE') return 'After service';
  return 'Manual';
}

function boostWindow(boost: Agreement['boosts'][number]) {
  const days = boost.weekdays.length > 0 && boost.weekdays.length < 7
    ? ' · ' + boost.weekdays.map(day => day[0] + day.slice(1).toLowerCase()).join(', ')
    : '';
  if (boost.from && boost.to) return shortDate.format(new Date(boost.from)) + ' – ' + shortDate.format(new Date(boost.to)) + days;
  if (boost.from) return 'From ' + formatDate(boost.from) + days;
  if (boost.to) return 'Until ' + formatDate(boost.to) + days;
  return 'Always' + days;
}

function Status({ value }: { value: string }) {
  return <span className={'agreement-status ' + value.toLowerCase()}>{value}</span>;
}

export default function PartnerAgreement() {
  const [agreement, setAgreement] = useState<Agreement>();
  const [loadError, setLoadError] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [requestError, setRequestError] = useState('');
  const [notice, setNotice] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const requestButton = useRef<HTMLButtonElement>(null);
  const reopenFocus = useRef(false);
  useEffect(() => {
    let active = true;
    api.request<Agreement>('/vendor/agreement').then(value => { if (active) setAgreement(value); })
      .catch(error => { if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!formOpen && reopenFocus.current) {
      requestButton.current?.focus();
      reopenFocus.current = false;
    }
  }, [formOpen]);

  async function download() {
    setDownloading(true);
    setDownloadError('');
    try {
      const file = await api.blob('/vendor/agreement.pdf');
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = agreement?.documentKind === 'draft' ? 'voya-vendor-agreement-draft.pdf' : 'voya-vendor-agreement.pdf';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setDownloadError('Could not download the agreement. Please try again.');
    } finally {
      setDownloading(false);
    }
  }

  function closeRequest(restoreFocus = false) {
    reopenFocus.current = restoreFocus;
    setFormOpen(false);
    setReason('');
    setRequestError('');
  }

  async function requestChange(event: FormEvent) {
    event.preventDefault();
    if (busy || reason.trim().length < 5) return;
    setBusy(true);
    setRequestError('');
    setNotice('');
    try {
      const result = await api.request<{ submitted: boolean; request: Pick<ChannelRequest, 'reason' | 'createdAt'> }>('/vendor/agreement/channel-request', {
        method: 'POST', body: JSON.stringify({ reason: reason.trim() }),
      });
      setAgreement(current => current && { ...current, request: { ...result.request, reviewedAt: null, outcome: null, reply: null } });
      setNotice(result.submitted ? 'Your request was sent to Supply.' : 'A channel request is already awaiting review.');
      closeRequest();
    } catch (error) {
      setRequestError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!agreement) return loadError ? <ErrorBox error={loadError} /> : <Loading text="Loading agreement…" />;
  const commission = agreement.model === 'COMMISSIONABLE';
  const net = agreement.model === 'NET_RATE';
  const model = commission ? 'Commission' : net ? 'Net rate' : 'Not configured';
  const request = agreement.request;
  const pending = Boolean(request && !request.reviewedAt);
  const renews = agreement.autoRenews == null ? null : agreement.autoRenews ? 'auto-renews' : 'manual renewal';
  const renewal = [agreement.renewalDate && formatDate(agreement.renewalDate), renews].filter(Boolean).join(' · ');
  const payout = agreement.payout;
  const delay = payout?.settlementDelayDays;
  const payoutCaption = payout ? [
    settlementTriggers[payout.eligibilityTrigger],
    delay ? delay + (delay === 1 ? ' day delay' : ' days delay') : null,
  ].filter(Boolean).join(' · ') : 'Contact Supply for your payout schedule';
  const terms: [string, string][] = [
    ['Effective from', agreement.effectiveFrom ? formatDate(agreement.effectiveFrom) : 'Not recorded'],
    ['Renewal', renewal || 'Not recorded'],
    ...(commission ? [['Commission is charged on', 'The price guests pay after vendor-funded discounts'] as [string, string]] : []),
    ['Rate parity', agreement.rateParity || 'See your agreement or contact Supply'],
    ['If you cancel a confirmed booking', agreement.vendorCancellation || 'Refund or reschedule depends on the booking’s policy and channel'],
    ['Booking acceptance window', 'Set by the on-request rate plan'],
  ];

  return <div className="vendor-agreement">
    <header className="partner-page-header">
      <div><h1>Agreement</h1><p>Your commercial terms with Voya. Set at contracting by {agreement.manager || 'your supply manager'}.</p></div>
      <button className="btn agreement-download" type="button" disabled={downloading || !agreement.documentAvailable}
        onClick={() => void download()}
        aria-label={!downloading && agreement.documentKind === 'draft' ? 'Download draft agreement' : undefined}
        aria-describedby={agreement.documentAvailable ? undefined : 'agreement-document-status'}
        title={agreement.documentAvailable ? undefined : 'No signed agreement is on file'}>
        {downloading ? 'Downloading…' : agreement.documentKind === 'draft' ? 'Download draft' : 'Download agreement'}
      </button>
    </header>
    {!agreement.documentAvailable && <span className="sr-only" id="agreement-document-status">No signed agreement is on file.</span>}
    {downloadError && <ErrorBox error={downloadError} />}
    <div className="agreement-kpis">
      <div className="agreement-card agreement-kpi"><span>Model</span><strong>{model}</strong>
        <small>{commission ? 'You set guest prices; Voya keeps a commission' : net ? 'You set the net rate you receive' : 'Contact Supply for your terms'}</small></div>
      <div className="agreement-card agreement-kpi"><span>Commission</span>
        <strong>{commission && agreement.commissionPercent != null ? Number(agreement.commissionPercent) + '%' : '—'}</strong>
        <small>{commission ? 'Of the price guests pay after vendor-funded discounts, on commissionable rate plans' : net ? 'Your agreement uses net rates' : 'No commission rate on file'}</small></div>
      <div className="agreement-card agreement-kpi"><span>Payout cycle</span><strong>{payoutName(payout)}</strong><small>{payoutCaption}</small></div>
    </div>

    <section className="agreement-card agreement-section">
      <h2>Key terms</h2>
      <dl className="agreement-terms">{terms.map(([label, value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </section>

    <section className="agreement-card agreement-section">
      <h2>Where your products are sold <span className="agreement-heading-note">Set by Voya · availability varies by product</span></h2>
      <dl className="agreement-terms">{agreement.channels.map(channel => <div key={channel.key}>
        <dt>{channel.name}<small>{channel.status === 'On'
          ? channelDescriptions[channel.key] + ' · ' + channel.products + (channel.products === 1 ? ' eligible product' : ' eligible products')
          : channel.status === 'Blocked' ? 'Configured · no products currently eligible' : 'Not enabled for you'}</small></dt>
        <dd><Status value={channel.status} /></dd>
      </div>)}</dl>
      <p className="agreement-hint">{commission
        ? 'For the same selling price and vendor-funded discount, you receive the same payout on every channel. Voya funds eligible agent discounts and agent commissions from its share of each booking.'
        : net ? 'You receive your agreed net rate. Channel prices are subject to your MRP.' : 'Voya manages the channels available to your business.'}
        {agreement.canRequest && !pending && !formOpen && <> <button ref={requestButton} className="agreement-link" type="button"
          onClick={() => { setNotice(''); setFormOpen(true); }}>Ask to change channels</button></>}
      </p>
      {request && <p className="agreement-hint"><b>{pending ? 'Request awaiting Supply review'
        : requestOutcomes[request.outcome || 'ACKNOWLEDGED']}</b> · {formatDate(request.reviewedAt || request.createdAt)}
        <span className="agreement-request-text">{request.reason}</span>
        {request.reply && <span className="agreement-request-text"><b>Supply reply</b> {request.reply}</span>}</p>}
      {notice && <p className="agreement-hint" role="status">{notice}</p>}
      {formOpen && <form className="agreement-request" onSubmit={requestChange}>
        {requestError && <ErrorBox error={requestError} />}
        <label className="field"><span>Which channels would you like to change?</span>
          <textarea autoFocus value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={500} required rows={3} />
        </label>
        <div className="agreement-request-actions">
          <button className="btn primary" disabled={busy || reason.trim().length < 5}>{busy ? 'Sending…' : 'Send request'}</button>
          <button className="btn" type="button" disabled={busy} onClick={() => closeRequest(true)}>Cancel</button>
        </div>
      </form>}
    </section>

    <section className="agreement-card agreement-section">
      <h2>Commission boosts you're offering <span className="agreement-heading-note">Set in each rate plan’s pricing step</span></h2>
      {agreement.boosts.length > 0 ? <div className="agreement-table-scroll"><table className="agreement-table">
        <thead><tr><th scope="col">Product · rate plan</th><th scope="col" className="agreement-number">Agreement</th>
          <th scope="col" className="agreement-number">Offered</th><th scope="col">When</th><th scope="col">Status</th></tr></thead>
        <tbody>{agreement.boosts.map(boost => <tr key={boost.id}>
          <td>{boost.product}<small>{boost.plan}</small></td>
          <td className="agreement-number">{boost.agreement}%</td><td className="agreement-number"><b>{boost.offered}%</b></td>
          <td>{boostWindow(boost)}</td><td><Status value={boost.status} /></td>
        </tr>)}</tbody>
      </table></div> : <p className="agreement-hint">{commission ? 'No commission boosts on your live rate plans.' : 'Boosts are available for commissioned rate plans.'}</p>}
      {(commission || agreement.boosts.length > 0) && <p className="agreement-hint">Higher commission can improve ranking and lower the agent’s buy price. Boosts only increase the agreed rate. Ask your supply manager to change that rate.</p>}
    </section>
  </div>;
}
