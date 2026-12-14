import { SharedDatePicker } from './SharedDatePicker';
import { useEffect, useState } from 'react';
import { api, type WeatherReschedule } from '../api';
import { ErrorBox, Field, Loading, shortDate } from './Ui';

type Choices = { sessions: { id: string; serviceDate: string; localStartTime?: string; timezone: string }[] };

export default function WeatherReschedulePanel({ bookingId, offer, canBook, onChanged }: {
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
    <h4>{offer.status === 'RESCHEDULED' ? 'Rescheduled after weather disruption' : offer.status === 'REFUNDED' ? 'Weather refund requested' : 'Choose a new date after a weather disruption'}</h4>
    <p>{offer.reason}</p>
    {offer.status === 'PENDING' && <>
      <p>The original voucher is void. A replacement keeps the original booking price.{offer.refundAllowed && ' You can also request a full refund.'}</p>
      {error && <ErrorBox error={error} />}
      {canBook && <>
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
          {offer.refundAllowed && !confirmRefund && <button className="btn" type="button" disabled={busy} onClick={() => setConfirmRefund(true)}>Request full refund</button>}
        </div>
        {offer.refundAllowed && confirmRefund && <div className="actions">
          <p>Confirm the full refund to end the booking and close this rescheduling offer.</p>
          <button className="btn primary" type="button" disabled={busy} onClick={() => void resolve('refund')}>Confirm full refund</button>
          <button className="btn" type="button" disabled={busy} onClick={() => setConfirmRefund(false)}>Keep rescheduling offer</button>
        </div>}
      </>}
    </>}
  </section>;
}
