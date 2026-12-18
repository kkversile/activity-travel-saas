import { useAppUpdateBlock } from '../updates/updateBlockers';
import { ReviewLink, type PrivateLink } from './GuestFeedback';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { API_BASE } from '../api';
import { ErrorBox, Loading, money } from '../components/Ui';

type Booking = {
  bookingCode: string; status: string; serviceDate: string; localStartTime?: string; timezone?: string;
  productName?: string; amount: string; currency: string; voucherAvailable: boolean;
  cancellation?: { financialState: string; refundEntitlement: string };
  weather?: { id: string; reason: string; refundAllowed: boolean };
};
type Cancellation = { eligible: boolean; cancellationFingerprint?: string; refundEntitlement: string };
type Departure = { id: string; serviceDate: string; localStartTime?: string };
const storageKey = 'voya-new:manage-booking';
const root = API_BASE + '/storefront/manage-booking';
const statuses: Record<string, string> = {
  CONFIRMED: 'Confirmed', COMPLETED: 'Completed', CANCELLED: 'Cancelled', WEATHER_RESCHEDULING: 'Weather rescheduling',
};
const refundStatuses: Record<string, string> = {
  REFUND_PENDING: 'Refund processing', REFUNDED: 'Refunded', REFUND_FAILED: 'Refund needs review',
  CANCELLED_NO_REFUND: 'No refund under this policy',
};
const formatDate = (date: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date));
const linkMessage = 'Open the manage-booking link from your confirmation email.';

async function response(token: string, path = '', data?: object, signal?: AbortSignal) {
  const result = await fetch(root + path, { method: data ? 'POST' : 'GET', cache: 'no-store', referrerPolicy: 'no-referrer', signal,
    headers: { 'X-Booking-Manage-Token': token, ...(data && { 'Content-Type': 'application/json' }) },
    ...(data && { body: JSON.stringify(data) }),
  });
  if (!result.ok) {
    const body = await result.json().catch(() => ({}));
    throw new Error(typeof body.message === 'string' ? body.message : 'The request failed. Try again.');
  }
  return result;
}

export default function ManageBooking() {
  const fragment = useRef(window.location.hash.slice(1));
  const [review, setReview] = useState<PrivateLink>();
  const [token, setToken] = useState<string>();
  const [booking, setBooking] = useState<Booking>();
  const [cancellation, setCancellation] = useState<Cancellation>();
  const [departures, setDepartures] = useState<Departure[]>();
  const [replacement, setReplacement] = useState('');
  const [weatherRefund, setWeatherRefund] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [issue, setIssue] = useState({ subject: '', body: '' });
  useAppUpdateBlock(busy ? 'quiet' : cancellation || departures || weatherRefund || issue.subject || issue.body ? 'editing' : false);
  const [receipt, setReceipt] = useState<{ code: string; alreadyOpen: boolean }>();
  useEffect(() => {
    document.title = 'Manage booking | Voya';
    const supplied = fragment.current;
    let stored = '';
    try {
      if (supplied) {
        sessionStorage.removeItem(storageKey);
        if (/^[A-Za-z0-9_-]{43}$/.test(supplied)) sessionStorage.setItem(storageKey, supplied);
      }
      stored = sessionStorage.getItem(storageKey) || '';
    } catch { /* The link works in this page even if browser storage is disabled. */ }
    if (supplied) window.history.replaceState(window.history.state, '', window.location.pathname);
    setToken(supplied || stored);
  }, []);

  useEffect(() => {
    if (!token) return;
    const abort = new AbortController();
    response(token, '', undefined, abort.signal).then(result => result.json()).then(setBooking)
      .catch(cause => { if (!abort.signal.aborted) setError(cause.message); });
    return () => abort.abort();
  }, [token]);

  async function action(run: (key: string) => Promise<void>) {
    if (!token || busy) return;
    setBusy(true);
    setError('');
    try { await run(token); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  async function refresh(key: string) {
    const next: Booking = await (await response(key)).json();
    if (next.weather?.id !== booking?.weather?.id) { setDepartures(undefined); setReplacement(''); setWeatherRefund(false); }
    if (next.status !== booking?.status) setCancellation(undefined);
    setBooking(next);
  }
  async function voucher(key: string) {
    const file = await (await response(key, '/voucher')).blob();
    const url = URL.createObjectURL(file);
    const download = document.createElement('a');
    download.href = url;
    download.download = (booking?.bookingCode || 'voya') + '-voucher.pdf';
    download.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function reviewCancellation(key: string) {
    const outcome: Cancellation = await (await response(key, '/cancellation')).json();
    if (!outcome.eligible || !outcome.cancellationFingerprint) throw new Error('This booking can no longer be cancelled here.');
    setCancellation(outcome);
  }
  async function cancel(key: string) {
    if (!cancellation?.cancellationFingerprint) return;
    const updated = await response(key, '/cancellation', { expectedFingerprint: cancellation.cancellationFingerprint });
    setBooking(await updated.json());
    setCancellation(undefined);
  }
  async function getDepartures(key: string) {
    const result: { sessions: Departure[] } = await (await response(key, '/weather/' + booking?.weather?.id)).json();
    setDepartures(result.sessions);
  }
  async function changeWeather(key: string, data: { replacementId?: string }) {
    if (!booking?.weather) return;
    setBooking(await (await response(key, '/weather/' + booking.weather.id, data)).json());
    setDepartures(undefined); setReplacement(''); setWeatherRefund(false);
  }

  function reportIssue(event: FormEvent) {
    event.preventDefault();
    void action(async key => {
      setReceipt(await (await response(key, '/support', issue)).json());
      setIssue({ subject: '', body: '' });
    });
  }

  return <main className="storefront manage-booking">
    <div className="manage-booking-shell">
      <header className="manage-booking-header"><p className="manage-booking-brand">voya</p><h1>Manage booking</h1></header>
      {error && <ErrorBox error={error} />}
      {!booking ? token === undefined || (token && !error) ? <Loading text="Looking up your booking…" /> : <p>{linkMessage}</p> :
        <div className="manage-booking-card">
          <div className="manage-booking-title">
            <div><p className="muted">Booking {booking.bookingCode}</p><h2>{booking.productName || 'Your booking'}</h2></div>
            <strong role="status">{statuses[booking.status] || booking.status.replaceAll('_', ' ')}</strong>
          </div>
          <dl className="manage-booking-details">
            <div><dt>Activity date</dt><dd>{formatDate(booking.serviceDate)}
              {booking.localStartTime && <> · {booking.localStartTime}{booking.timezone ? ' (' + booking.timezone + ')' : ''}</>}</dd></div>
            <div><dt>Amount paid</dt><dd>{money(Number(booking.amount), booking.currency)}</dd></div>
          </dl>
          {booking.cancellation && <section className="storefront-order" aria-label="Refund status">
            <strong>{refundStatuses[booking.cancellation.financialState] || 'Refund status'}</strong>
            {Number(booking.cancellation.refundEntitlement) > 0 && <p>{money(Number(booking.cancellation.refundEntitlement), booking.currency)}</p>}
          </section>}
          {booking.weather && <section className="storefront-order storefront-form" aria-label="Weather options">
            <h3>Weather rescheduling</h3><p>{booking.weather.reason}</p>
            {departures ? <>
              {departures.length ? <>
                <label>Replacement departure<select value={replacement} onChange={event => setReplacement(event.target.value)}>
                  <option value="">Choose a departure</option>
                  {departures.map(item => <option key={item.id} value={item.id}>{formatDate(item.serviceDate)} {item.localStartTime}</option>)}
                </select></label>
                <button type="button" disabled={busy || !replacement || weatherRefund} onClick={() => void action(key => changeWeather(key, { replacementId: replacement }))}>Confirm new departure</button>
              </> : <p>There are no replacement departures available online.</p>}
            </> : <button type="button" disabled={busy || weatherRefund} onClick={() => void action(getDepartures)}>See replacement departures</button>}
            {booking.weather.refundAllowed && (weatherRefund ? <>
              <p>Cancel this booking and request a full refund?</p>
              <div className="manage-booking-actions">
                <button type="button" disabled={busy} onClick={() => void action(key => changeWeather(key, {}))}>Confirm full refund</button>
                <button type="button" className="secondary" disabled={busy} onClick={() => setWeatherRefund(false)}>Keep booking</button>
              </div>
            </> : <button type="button" className="secondary" disabled={busy} onClick={() => setWeatherRefund(true)}>Choose full refund</button>)}
          </section>}
          {cancellation && <section className="storefront-order" aria-label="Cancellation quote">
            <h3>Confirm cancellation</h3>
            <p>Refund under the booking policy: {money(Number(cancellation.refundEntitlement), booking.currency)}.</p>
            <div className="manage-booking-actions">
              <button type="button" disabled={busy} onClick={() => void action(cancel)}>Confirm cancellation</button>
              <button type="button" disabled={busy} className="secondary" onClick={() => setCancellation(undefined)}>Keep booking</button>
            </div>
          </section>}
          {booking.status === 'COMPLETED' && (review ? <ReviewLink link={review} /> :
            <button type="button" disabled={busy} onClick={() => void action(async key => {
              const result = await response(key, '/review-link', {});
              setReview(await result.json());
            })}>Review this experience</button>)}
          {booking.status === 'CONFIRMED' && !booking.voucherAvailable && <p className="muted">Your voucher will appear here when it is ready.</p>}
          <div className="manage-booking-actions">
            {booking.voucherAvailable && <button type="button" disabled={busy} onClick={() => void action(voucher)}>Download voucher</button>}
            {booking.status === 'CONFIRMED' && !cancellation && <button type="button" className="secondary" disabled={busy} onClick={() => void action(reviewCancellation)}>Review cancellation</button>}
            <button type="button" className="secondary" disabled={busy} onClick={() => void action(refresh)}>Refresh status</button>
          </div>
          <details className="storefront-order">
            <summary>Report a booking issue</summary>
            {receipt ? <p role="status">{receipt.alreadyOpen ? 'An open dispute already exists for this booking.' : 'Your issue was sent to Voya Support.'} Reference {receipt.code}.</p> :
              <form className="storefront-form" onSubmit={reportIssue}>
                <label>Subject<input required minLength={3} maxLength={120} value={issue.subject} onChange={event => setIssue({ ...issue, subject: event.target.value })} /></label>
                <label>What happened?<textarea required minLength={3} maxLength={4000} rows={3} value={issue.body} onChange={event => setIssue({ ...issue, body: event.target.value })} /></label>
                <button disabled={busy}>Send to support</button>
              </form>}
          </details>
        </div>}
    </div>
  </main>;
}
