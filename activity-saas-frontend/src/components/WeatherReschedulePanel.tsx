import { SharedDatePicker } from './SharedDatePicker';
import { useEffect, useState } from 'react';
import { api, type WeatherReschedule } from '../api';
import { ErrorBox, Field, Loading, money, shortDate } from './Ui';

type Choices = { automatic?: boolean; sessions: { id: string; serviceDate: string; localStartTime?: string; timezone: string }[] };

export default function WeatherReschedulePanel({ bookingId, offer, canBook, onChanged, amount, method, currency, refundStatus }: {
  amount: number; currency?: string; method?: string; refundStatus?: string;
  bookingId: string; offer: WeatherReschedule; canBook: boolean; onChanged: (action: 'reschedule' | 'refund') => Promise<void>;
}) {
  const [date, setDate] = useState('');
  const [choices, setChoices] = useState<Choices | null>(null);
  const [sessionId, setSessionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRefund, setConfirmRefund] = useState(false);
  const [error, setError] = useState('');
  const path = `/agent/bookings/${bookingId}/weather/${offer.id}`;

  useEffect(() => {
    if (!canBook || offer.status !== 'PENDING') return;
    let active = true;
    setChoices(null); setSessionId(''); setError('');
    api.request<Choices>(path + (date ? `?date=${encodeURIComponent(date)}` : ''))
      .then(result => { if (active) setChoices(result); })
      .catch(error => { if (active) { setChoices({ sessions: [] }); setError(error.message); } });
    return () => { active = false; };
  }, [path, date, canBook, offer.status]);

  async function resolve(action: 'reschedule' | 'refund') {
    setBusy(true); setError('');
    try {
      await api.request(`${path}/${action}`, { method: 'POST', ...(action === 'reschedule' ? { body: JSON.stringify({ sessionId }) } : {}) });
      await onChanged(action);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  return <section className="experience-step-card" aria-label="Weather disruption">
    <h4>{offer.status === 'RESCHEDULED' ? 'Rescheduled after weather disruption' : offer.status === 'PENDING'
      ? 'Choose a new date after a weather disruption' : refundStatus === 'CONFIRMED' ? 'Weather refund completed'
      : refundStatus === 'FAILED' ? 'Weather refund needs attention' : 'Weather refund requested'}</h4>
    <p>{offer.reason}</p>
    {offer.status === 'PENDING' && <>
      <p>The original voucher is void. A replacement keeps the original booking price.{offer.refundAllowed && ' You can also request a full refund.'}</p>
      {error && <ErrorBox error={error} />}
      {canBook && <>
        {!confirmRefund && <>
        <Field label="Find a specific replacement date"><SharedDatePicker ariaLabel="Find a specific replacement date" placeholder="Find a specific replacement date" clearable value={date} disabled={busy} onChange={nextDate => setDate(nextDate)} /></Field>
        {!choices ? <Loading text="Checking available replacements…" /> : choices.sessions.length
          ? <Field label="Replacement date and time"><select value={sessionId} disabled={busy} onChange={event => setSessionId(event.target.value)}>
            <option value="">Choose a date or time</option>
            {choices.sessions.map(session => <option value={session.id} key={session.id}>
              {shortDate(session.serviceDate)}{session.localStartTime ? ` · ${session.localStartTime}` : ''} · {session.timezone}
            </option>)}
          </select></Field>
          : <p role="status">No replacement has enough space{date ? ' on this date' : ' in the current availability'}. Check another date.</p>}
        <div className="actions">
          <button className="btn accent" type="button" disabled={!sessionId || busy} onClick={() => void resolve('reschedule')}>Confirm new date</button>
          {offer.refundAllowed && <button className="btn" type="button" disabled={busy || !choices} onClick={() => setConfirmRefund(true)}>Request full refund</button>}
        </div>
        </>}
        {offer.refundAllowed && confirmRefund && <div className="booking-pay">
          <strong>Full refund · {money(amount,currency)}</strong>
          <p>Cancellation charge {money(0,currency)}{method && <> · Original payment · {method.replaceAll('_',' ')}</>}</p>
          <p>{choices?.automatic ? 'Voya will process the refund automatically. ' : choices?.automatic === false ? 'This request will go to Finance for review. ' : ''}
            Confirm only after the guest chooses a refund. This ends the booking and closes the rescheduling offer.</p>
          <div className="actions">
          <button className="btn primary" type="button" disabled={busy} onClick={() => void resolve('refund')}>Confirm full refund</button>
          <button className="btn" type="button" disabled={busy} onClick={() => setConfirmRefund(false)}>Keep rescheduling offer</button>
          </div>
        </div>}
      </>}
    </>}
  </section>;
}
