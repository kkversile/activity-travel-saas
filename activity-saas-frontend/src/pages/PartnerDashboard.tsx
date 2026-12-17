import { CollectionBanner } from './Collections';
import { useContext, useEffect, useRef, useState } from 'react';
import { api, type VendorBooking } from '../api';
import RedeemVoucher from '../components/RedeemVoucher';
import { Badge, ErrorBox, Loading, Panel, money, shortDate } from '../components/Ui';
import { helpLink, VendorHelpContext } from '../vendorHelp';
import DayGuestList, { GuestActions, type GuestManifest } from './DayGuestList';
import { remaining } from './vendor-booking-views';
import './vendor-home.css';

type Departure = {
  id: string; productId?: string; sessionId?: string | null; serviceDate: string;
  time: string; pax: number; status: string; product: string; option: string;
  capacity?: number | null; manifestUrl: string;
};
type Summary = {
  bookingsToday: number; serviceBookingsToday?: number; guestsToday: number; todayDepartures: Departure[];
  vendorNetEarningsMtd: number; earningsBookingsMtd?: number;
  nextPayout: { amount: number; heldAmount?: number; dueDate: string; currency?: string } | null;
  payoutAccount?: { masked: string | null; bankName: string | null };
  vendorActionRequiredBookings?: number; rejectedListings: number; qualityIssueCount?: number;
  reviewsToReply?: number; expiredDocuments?: number; documentsExpiring: number; kycAttention?: number;
  nearestExpiringDocument?: { type: string; expiresAt: string } | null;
  listings: number; liveListings: number; readinessScore: number;
  averageReviewRating90d?: number | null; reviewCount90d?: number;
  acceptanceWithinSla?: number | null; vendorCancellationsMtd?: number;
};
type TrendDay = { date: string; bookings: number };
type Decision = { id: string; productId: string; productName: string; optionName: string; decision: string; decisionComment: string; decidedAt: string };
type Task = { title: string; detail: string; href: string; action: string; tone?: 'red' | 'blue' };
type Slot = { departure: Departure; guests: number; checkedIn: number; options: Set<string> };

const dashboardMoney = (amount: number, currency = 'INR') => Number.isInteger(amount)
  ? new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(amount)
  : money(amount, currency);

function vendorLink(path: string, query: Record<string, string> = {}, hash = '') {
  const params = new URLSearchParams(query);
  if (api.activeOutletId) params.set('outletId', api.activeOutletId);
  return import.meta.env.BASE_URL + 'vendor/' + path + (params.size ? '?' + params : '') + hash;
}

function groupDepartures(departures: Departure[]) {
  const slots = new Map<string, Slot>();
  for (const row of departures) {
    const key = row.sessionId || JSON.stringify([row.serviceDate, row.time, row.productId || row.product, row.option]);
    const slot = slots.get(key) || { departure: row, guests: 0, checkedIn: 0, options: new Set<string>() };
    slot.guests += row.pax;
    if (row.status === 'REDEEMED' || row.status === 'COMPLETED') slot.checkedIn += row.pax;
    slot.options.add(row.option);
    slots.set(key, slot);
  }
  return [...slots.values()].sort((a, b) => a.departure.time.localeCompare(b.departure.time));
}

const numberLabel = (count: number, single: string, plural = single + 's') => count + ' ' + (count === 1 ? single : plural);
const documentLabel = (key: string) => key === 'PUBLIC_LIABILITY_INSURANCE' ? 'Public liability insurance' : key.replaceAll('_', ' ').toLowerCase();
const dayLabel = (date: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(date));
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export default function PartnerDashboard({ onAddProduct, greetingName, businessName, reviewRevision, canViewManifest = true, canViewSocial = true }: {
  onAddProduct?: () => void; greetingName?: string; businessName?: string; reviewRevision?: number; canViewManifest?: boolean; canViewSocial?: boolean;
}) {
  const help = useContext(VendorHelpContext);
  const [summary, setSummary] = useState<Summary>();
  const [days, setDays] = useState<TrendDay[]>([]);
  const [pending, setPending] = useState<VendorBooking[]>([]);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [socialCount, setSocialCount] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [guestSlot, setGuestSlot] = useState<Departure | null>(null);
  const [manifest, setManifest] = useState<GuestManifest | null>(null);
  const [guestError, setGuestError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const guestDialog = useRef<HTMLDialogElement>(null);
  const guestTrigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let active = true;
    api.request<Summary>('/dashboard/summary').then(data => { if (active) { setSummary(data); setError(''); } })
      .catch(cause => { if (active) setError(errorText(cause)); })
      .finally(() => { if (active) setLoading(false); });
    api.request<{ days: TrendDay[] }>('/dashboard/bookings-trend?dateBy=booking')
      .then(data => { if (active) setDays(data.days); }).catch(() => undefined);
    api.request<{ items: VendorBooking[] }>('/vendor/bookings/page?queue=ACTION&limit=5')
      .then(data => { if (active && Array.isArray(data.items)) setPending(data.items); }).catch(() => undefined);
    return () => { active = false; };
  }, [reviewRevision, revision]);

  useEffect(() => {
    let active = true;
    api.request<Decision[]>('/vendor/special-terms/decisions')
      .then(data => { if (active && Array.isArray(data)) setDecisions(data); }).catch(() => undefined);
    if (canViewSocial) api.request<{ posts: { plannedAt?: string; scheduledAt: string | null; canceledAt: string | null }[] }>('/vendor/social')
      .then(data => {
        if (active && Array.isArray(data.posts)) setSocialCount(data.posts.filter(post => post.plannedAt && !post.scheduledAt && !post.canceledAt).length);
      }).catch(() => undefined);
    return () => { active = false; };
  }, [canViewSocial]);

  useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    if (!guestSlot) return;
    let active = true;
    guestDialog.current?.showModal();
    api.request<GuestManifest>(guestSlot.manifestUrl.replace(/^\/api/, '').replace('/export.csv?', '?'))
      .then(data => { if (active) setManifest(data); })
      .catch(cause => { if (active) setGuestError(errorText(cause)); });
    return () => { active = false; };
  }, [guestSlot]);

  async function downloadManifest(departure: Departure) {
    setDownloading(true);
    setGuestError('');
    try {
      const blob = await api.blob(departure.manifestUrl.replace(/^\/api/, ''));
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'manifest-' + departure.serviceDate.slice(0, 10) + '.csv';
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (cause) {
      setGuestError(errorText(cause));
    } finally {
      setDownloading(false);
    }
  }

  const vendorTime = new Date(now);
  const dateOptions = { timeZone: 'Asia/Kolkata' } as const;
  const hour = Number(new Intl.DateTimeFormat('en-GB', { ...dateOptions, hour: 'numeric', hourCycle: 'h23' }).format(vendorTime));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const dashboardDate = new Intl.DateTimeFormat('en-GB', { ...dateOptions, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(vendorTime);
  const earningsMonth = new Intl.DateTimeFormat('en', { ...dateOptions, month: 'long' }).format(vendorTime);
  const name = (greetingName || 'there').trim().split(/\s+/)[0];
  const header = <header className="partner-page-header">
    <div><h1>{greeting}, {name}</h1><p>{[dashboardDate, businessName].filter(Boolean).join(' · ')}</p></div>
    <div className="partner-page-actions home-header-actions">
      {canViewManifest && <RedeemVoucher onRedeemed={() => setRevision(value => value + 1)} />}
      <a className="btn" href={vendorLink('availability', {}, '#block-dates')}>Block dates</a>
      <button className="btn primary" onClick={onAddProduct}>+ Add product</button>
    </div>
  </header>;

  if (loading) return <Loading text="Loading your business overview…" />;
  if (!summary) return <>{header}{error && <ErrorBox error={error} />}</>;

  const slots = groupDepartures(summary.todayDepartures);
  const bookingCount = summary.vendorActionRequiredBookings || 0;
  const bookingTasks = pending.slice(0, bookingCount);
  const documents = (summary.expiredDocuments || 0) + summary.documentsExpiring;
  const products = Math.max(summary.rejectedListings, summary.qualityIssueCount || 0);
  const reviews = summary.reviewsToReply || 0;
  const counts = [
    bookingCount ? bookingCount + ' to accept' : '',
    products ? numberLabel(products, 'product') : '',
    documents ? numberLabel(documents, 'document') : '',
    socialCount ? numberLabel(socialCount, 'social post') : '',
    reviews ? numberLabel(reviews, 'review') : '',
  ];
  const actionCount = bookingCount + products + documents + reviews + socialCount;
  const tasks: Task[] = [];
  if (products) tasks.push({ title: numberLabel(products, 'product quality item') + (products === 1 ? ' needs' : ' need') + ' attention', detail: 'Review product feedback and update the affected listings.', href: vendorLink('products'), action: 'Fix', tone: 'red' });
  if (socialCount) tasks.push({ title: numberLabel(socialCount, 'social post') + ' to approve', detail: 'Review planned posts in Social media.', href: vendorLink('social'), action: 'Review', tone: 'blue' });
  if (reviews) tasks.push({ title: numberLabel(reviews, 'new review') + ' to reply to', detail: 'Review recent guest feedback.', href: vendorLink('reviews'), action: 'Review', tone: 'blue' });
  if (summary.expiredDocuments) tasks.push({ title: numberLabel(summary.expiredDocuments, 'verified document') + ' expired', detail: 'Upload renewed documents in Business profile & KYC.', href: vendorLink('onboarding'), action: 'Upload', tone: 'red' });
  if (summary.documentsExpiring) {
    const expiring = summary.nearestExpiringDocument;
    tasks.push({ title: expiring && summary.documentsExpiring === 1
      ? documentLabel(expiring.type) + ' expires on ' + dayLabel(expiring.expiresAt)
      : numberLabel(summary.documentsExpiring, 'verified document') + ' nearing expiry',
      detail: 'Upload renewal in Business profile & KYC.', href: vendorLink('onboarding'), action: 'Upload' });
  }

  const peak = days.reduce<TrendDay | undefined>((busiest, day) => !busiest || day.bookings > busiest.bookings ? day : busiest, undefined);
  const total = days.reduce((count, day) => count + day.bookings, 0);
  const manager = help?.manager || 'Voya Supply team';
  const initials = manager.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase();
  const contact = help?.contact;
  const bank = [summary.payoutAccount?.bankName, summary.payoutAccount?.masked].filter(Boolean).join(' ');
  const payout = summary.nextPayout;
  const kycAttention = summary.kycAttention ?? (summary.expiredDocuments || 0);

  return <div className="partner-dashboard-page">
    <CollectionBanner/>
    {header}
    {error && <ErrorBox error={error} />}
    <div className="kpi-row four home-kpis">
      <a className="kpi-card" href={vendorLink('bookings', { queue: 'TODAY' })}><span>Guests today</span><strong>{summary.guestsToday}</strong><small>{numberLabel(summary.serviceBookingsToday ?? summary.bookingsToday, 'booking')} · {numberLabel(slots.length, 'departure')}</small></a>
      <a className="kpi-card attention" href="#home-tasks"><span>Needs your action</span><strong>{actionCount}</strong><small>{counts.filter(Boolean).join(' · ') || 'All caught up'}</small></a>
      <a className="kpi-card" href={vendorLink('payouts')}><span>You receive · {earningsMonth}</span><strong>{dashboardMoney(summary.vendorNetEarningsMtd)}</strong><small>{summary.earningsBookingsMtd == null ? 'Confirmed and completed bookings' : 'From ' + numberLabel(summary.earningsBookingsMtd, 'booking') + ' so far'}</small></a>
      <a className="kpi-card" href={vendorLink('payouts')}><span>Next payout</span><strong>{payout ? dashboardMoney(payout.amount, payout.currency) : '—'}</strong><small>{payout ? [dayLabel(payout.dueDate), bank && 'to ' + bank, payout.heldAmount ? money(payout.heldAmount, payout.currency) + ' on hold' : ''].filter(Boolean).join(' · ') : 'No payout scheduled'}</small></a>
    </div>
    <div className="partner-page-grid home-columns">
      <div className="partner-page-column">
        <Panel title="Today’s departures" action={<a className="home-panel-link" href={vendorLink('bookings')}>All bookings</a>}>
          {slots.map(({ departure, guests, checkedIn, options }) =>
            <div className="home-slot" key={departure.id}>
              <time>{departure.time}</time>
              <div>
                <b>{departure.product}</b>
                <div className="home-hint">{[...options].join(' / ')} · {numberLabel(guests, 'guest')}{departure.capacity ? ' of ' + departure.capacity : ''} · {checkedIn} checked in</div>
                {Boolean(departure.capacity) && <progress aria-label={departure.product + ' guest capacity'} value={Math.min(guests, departure.capacity!)} max={departure.capacity!} />}
              </div>
              {canViewManifest && departure.sessionId && <button className="btn small" onClick={event => {
                guestTrigger.current = event.currentTarget;
                setManifest(null);
                setGuestError('');
                setGuestSlot(departure);
              }}>Guest list</button>}
            </div>)}
          {!slots.length && <p className="home-hint">No departures scheduled for today.</p>}
          {canViewManifest && !slots.length && <a className="btn small home-guest-link" href={vendorLink('fulfilment')}>Guest list</a>}
        </Panel>

        <Panel title="Bookings, last 14 days" action={<span className="home-hint">{numberLabel(total, 'booking')}</span>}>
          {days.length > 0 && <div className="home-chart" aria-label="Daily booking trend">
            {days.map(day => <div key={day.date} className="home-chart-day" title={shortDate(day.date) + ': ' + numberLabel(day.bookings, 'booking')}>
              <b>{day.bookings}</b><i style={{ height: (day.bookings && peak?.bookings ? day.bookings / peak.bookings * 100 : 0) + '%' }} />
              <span>{Number(day.date.slice(8, 10))}</span>
            </div>)}
          </div>}
          {peak && <p className="home-hint home-chart-caption">By booking date · {dayLabel(days[0].date)} – {dayLabel(days[days.length - 1].date)}{peak.bookings > 0 && ' · busiest day ' + dayLabel(peak.date) + ' (' + peak.bookings + ')'}</p>}
        </Panel>
      </div>

      <div className="partner-page-column">
        <Panel title="Needs your action" id="home-tasks">
          {bookingTasks.map(row => {
            const code = row.publicCode || row.bookingCode;
            return <div className="home-todo" key={row.id}>
              <span className="home-dot" />
              <div><b>Accept booking {code}</b><span className="home-hint">{[row.snapshot?.productSnapshot?.productName, row.serviceDate && dayLabel(row.serviceDate), remaining(row, now)?.toLowerCase()].filter(Boolean).join(' · ')}</span></div>
              <a className="btn small" href={vendorLink('bookings', { queue: 'ACTION', q: code, booking: row.id })} aria-label={'Review booking ' + code}>Review</a>
            </div>;
          })}
          {bookingCount > bookingTasks.length && <div className="home-todo"><span className="home-dot" />
            <div><b>{numberLabel(bookingCount - bookingTasks.length, 'booking')} waiting for acceptance</b><span className="home-hint">Review before the confirmation deadline.</span></div>
            <a className="btn small" href={vendorLink('bookings', { queue: 'ACTION' })}>Review</a>
          </div>}
          {tasks.map(task => <div className="home-todo" key={task.title}>
            <span className={'home-dot ' + (task.tone || '')} />
            <div><b>{task.title}</b><span className="home-hint">{task.detail}</span></div>
            <a className="btn small" href={task.href} aria-label={task.action + ' · ' + task.title}>{task.action}</a>
          </div>)}
          {!actionCount && <p className="home-hint">All caught up</p>}
        </Panel>

        <Panel title="Your supply manager">
          <div className="home-manager">
            <span className="partner-avatar" aria-hidden="true">{initials}</span>
            <div><b>{manager}</b>{contact?.hours && <div className="home-hint">{contact.hours}</div>}</div>
          </div>
          {(contact?.phone || contact?.whatsapp || contact?.email) && <dl className="home-contact">
            {contact.phone && <><dt>Call</dt><dd><a href={'tel:' + contact.phone}>{contact.phone}</a></dd></>}
            {contact.whatsapp && <><dt>WhatsApp</dt><dd><a href={'https://wa.me/' + contact.whatsapp.replace(/\D/g, '')}>{contact.whatsapp}</a></dd></>}
            {contact.email && <><dt>Email</dt><dd><a href={'mailto:' + contact.email}>{contact.email}</a></dd></>}
          </dl>}
          <a className="btn small" href={helpLink()}>Raise a request</a>
        </Panel>

        <Panel title="Account health">
          <dl className="home-health">
            <div><dt>Live products</dt><dd>{summary.liveListings} of {summary.listings}</dd></div>
            <div><dt>Avg rating (90 days)</dt><dd>{summary.averageReviewRating90d == null ? '—' : <><span className="home-star">★</span> {summary.averageReviewRating90d.toFixed(1)} · {numberLabel(summary.reviewCount90d || 0, 'review')}</>}</dd></div>
            <div><dt>Accepted within deadline</dt><dd>{summary.acceptanceWithinSla == null ? '—' : summary.acceptanceWithinSla + '%'}</dd></div>
            <div><dt>Cancellations by you</dt><dd>{summary.vendorCancellationsMtd == null ? '—' : summary.vendorCancellationsMtd + ' this month'}</dd></div>
            <div><dt>Profile &amp; KYC</dt><dd><a href={vendorLink('onboarding')} className={kycAttention ? 'home-kyc warning' : 'home-kyc'}>{kycAttention ? kycAttention + ' need attention' : summary.readinessScore >= 100 ? 'Complete' : 'In progress'}</a></dd></div>
          </dl>
        </Panel>
      </div>
    </div>
    {decisions.length > 0 && <details className="home-decisions"><summary>Recent special terms decisions</summary>
      {decisions.map(row => <div className="home-todo" key={row.id}>
        <div><b>{row.productName} · {row.optionName} <Badge value={row.decision} /></b><span className="home-hint">{shortDate(row.decidedAt)} · {row.decisionComment}</span></div>
        <a className="btn small" href={vendorLink('products/' + encodeURIComponent(row.productId) + '/edit')}>Review</a>
      </div>)}
    </details>}
    <dialog ref={guestDialog} className="partner-voucher-dialog home-guest-dialog" aria-labelledby="home-guest-title" onClose={() => {
      setGuestSlot(null);
      guestTrigger.current?.focus();
    }}>
      {guestSlot && <>
        <header className="partner-voucher-dialog-header"><h2 id="home-guest-title">Guest list</h2><button className="btn small" aria-label="Close guest list" onClick={() => guestDialog.current?.close()}>×</button></header>
        <p className="home-hint">{guestSlot.product} · {guestSlot.time} · {dayLabel(guestSlot.serviceDate)}</p>
        {guestError && <ErrorBox error={guestError} />}
        {manifest ? <DayGuestList manifest={manifest} /> : !guestError && <Loading text="Loading guest list…" />}
        <div className="partner-page-actions">
          <a className="btn small" href={vendorLink('fulfilment')}>Day’s guest list</a>
          <GuestActions key={guestSlot.manifestUrl} query={guestSlot.manifestUrl.split('?')[1]} />
          <button className="btn small" disabled={downloading} onClick={() => void downloadManifest(guestSlot)}>{downloading ? 'Downloading…' : 'Export CSV'}</button>
        </div>
      </>}
    </dialog>
  </div>;
}
