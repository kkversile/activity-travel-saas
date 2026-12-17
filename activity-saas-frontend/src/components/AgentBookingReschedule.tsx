import { SharedDatePicker } from './SharedDatePicker';
import { useRef, useState, type FormEvent } from 'react';
import { api, type AgentBooking, type BookingRescheduleRequest, type RescheduleSession } from '../api';
import BookingRescheduleDetails, { rescheduleSessionLabel } from './BookingRescheduleDetails';

export default function AgentBookingReschedule({ booking, canBook, onChange }: {
  booking: AgentBooking; canBook: boolean; onChange: (request: BookingRescheduleRequest) => void;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [sessions, setSessions] = useState<RescheduleSession[]>();
  const [sessionId, setSessionId] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = useRef<{ body: string; key: string }>(null);
  const path = `/agent/bookings/${encodeURIComponent(booking.id)}/reschedule`;
  const request = booking.rescheduleRequest;
  const pending = request?.status === 'PENDING';
  const eligible = booking.recordType === 'CANONICAL' && booking.status === 'CONFIRMED'
    && (booking.snapshot?.productSnapshot?.amendmentPolicy === 'DATE_CHANGE_24H' || booking.snapshot?.productSnapshot?.amendmentPolicy === 'CUSTOM') && !booking.openValidFrom;
  if (!request && (!eligible || !canBook)) return null;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update the reschedule request.'); }
    finally { setBusy(false); }
  }

  async function search() {
    setSessionId('');
    setSessions(undefined);
    await run(async () => {
      setSessions(await api.request<RescheduleSession[]>(path + '/options?' + new URLSearchParams({ date })));
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sessionId || !reason.trim() || busy) return;
    const terms = { sessionId, reason: reason.trim() };
    const body = JSON.stringify(terms);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    const requestKey = attempt.current.key;
    await run(async () => {
      const result = await api.request<BookingRescheduleRequest>(path, { method: 'POST', body: JSON.stringify({ ...terms, requestKey }) });
      attempt.current = null;
      setOpen(false);
      setSessions(undefined);
      setSessionId('');
      setReason('');
      onChange(result);
    });
  }

  async function withdraw(id: string) {
    await run(async () => onChange(await api.request<BookingRescheduleRequest>(path + '/' + encodeURIComponent(id) + '/withdraw', { method: 'POST' })));
  }

  return <section aria-label="Reschedule request">
    <h4>Change departure</h4>
    {request && <BookingRescheduleDetails request={request} />}
    {pending && canBook && <button className="btn" type="button" onClick={() => void withdraw(request.id)} disabled={busy}>Withdraw request</button>}
    {!pending && eligible && canBook && <button className="btn" type="button" aria-expanded={open}
      onClick={() => setOpen(value => !value)} disabled={busy}>{open ? 'Close date change' : 'Request date change'}</button>}
    {error && <p role="alert">{error}</p>}
    {open && !pending && eligible && canBook && <form onSubmit={event => void submit(event)}>
      <label className="field"><span>New service date</span>
        <SharedDatePicker ariaLabel="New service date" placeholder="New service date" required value={date} disabled={busy} onChange={nextDate => { setDate(nextDate); setSessions(undefined); setSessionId(''); }} />
      </label>
      <button className="btn" type="button" onClick={() => void search()} disabled={busy || !date}>Find available times</button>
      {sessions?.length === 0 && <p role="status">No departures available on the booked terms for this date.</p>}
      {!!sessions?.length && <>
        <label className="field"><span>Departure</span>
          <select required value={sessionId} onChange={event => setSessionId(event.target.value)} disabled={busy}>
            <option value="">Choose a departure</option>
            {sessions.map(session => <option key={session.sessionId} value={session.sessionId}>{rescheduleSessionLabel(session)}</option>)}
          </select>
        </label>
        <label className="field"><span>Reason for request</span>
          <textarea required value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} disabled={busy} />
        </label>
        <p>Your existing booking stays confirmed while Admin reviews the request.</p>
        <button className="btn primary" type="submit" disabled={busy || !sessionId || !reason.trim()}>Send reschedule request</button>
      </>}
    </form>}
  </section>;
}
