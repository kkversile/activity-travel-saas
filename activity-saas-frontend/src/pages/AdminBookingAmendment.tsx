import { SharedDatePicker } from '../components/SharedDatePicker';
import { useRef, useState, type FormEvent } from 'react';
import { api, type BookingRescheduleRequest, type RescheduleSession } from '../api';
import { rescheduleSessionLabel } from '../components/BookingRescheduleDetails';
import { money } from '../components/Ui';

type Departure = RescheduleSession & { departureFingerprint: string };
type Availability = { lateFee?: number; bookingVersion: number; vendorConfirmationRequired: boolean; departures: Departure[] };

export default function AdminBookingAmendment({ bookingId, amount, currency, onAmended }: {
  bookingId: string; amount?: number; currency?: string;
  onAmended: (request: BookingRescheduleRequest) => void;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [availability, setAvailability] = useState<Availability>();
  const [sessionId, setSessionId] = useState('');
  const [reason, setReason] = useState('');
  const [settled, setSettled] = useState(false);
  const [vendorConfirmed, setVendorConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const attempt = useRef<{ body: string; key: string }>(null);
  const path = `/admin/bookings/${encodeURIComponent(bookingId)}/reschedule`;
  const departure = availability?.departures.find(item => item.sessionId === sessionId);
  const canAmend = Boolean((!availability?.lateFee || settled) && departure && reason.trim() && (!availability?.vendorConfirmationRequired || vendorConfirmed));

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not change the departure.'); }
    finally { setBusy(false); }
  }

  function resetDepartures() {
    setAvailability(undefined);
    setSessionId('');
    setVendorConfirmed(false);
    setSettled(false);
  }

  async function search() {
    resetDepartures();
    await run(async () => setAvailability(await api.request<Availability>(path + '/options?' + new URLSearchParams({ date }))));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canAmend || !availability || !departure) return;
    const changes = {
      sessionId: departure.sessionId, departureFingerprint: departure.departureFingerprint, bookingVersion: availability.bookingVersion,
      reason: reason.trim(), vendorConfirmed, ...(availability.lateFee && settled ? { settledLateFee: availability.lateFee } : {}),
    };
    const body = JSON.stringify(changes);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    const requestKey = attempt.current.key;
    await run(async () => {
      const updated = await api.request<BookingRescheduleRequest>(path + '/amend', {
        method: 'POST', body: JSON.stringify({ ...changes, requestKey }),
      });
      attempt.current = null;
      setOpen(false);
      setSaved(true);
      resetDepartures();
      setReason('');
      setDate('');
      onAmended(updated);
    });
  }

  return <section aria-label="Amend booking">
    {saved && <p role="status" className="alert success">Booking departure changed. A replacement voucher is being prepared.</p>}
    <button className="btn" type="button" aria-expanded={open} disabled={busy}
      onClick={() => { setOpen(!open); setSaved(false); }}>{open ? 'Close amendment' : 'Amend booking'}</button>
    {open && <form onSubmit={event => void submit(event)}>
      <p>Change the departure on the booked terms. Voya will replace the voucher after the change.</p>
      <label className="field"><span>New service date</span>
        <SharedDatePicker ariaLabel="New service date" placeholder="New service date" required value={date} disabled={busy} onChange={nextDate => { setDate(nextDate); resetDepartures(); }} />
      </label>
      <button className="btn small" type="button" onClick={() => void search()} disabled={busy || !date}>Find available departures</button>
      {availability?.departures.length === 0 && <p role="status">No departures are available on the booked terms for this date.</p>}
      {!!availability?.departures.length && <>
        <label className="field"><span>New departure</span>
          <select required value={sessionId} onChange={event => { setSessionId(event.target.value); setVendorConfirmed(false);
    setSettled(false); }} disabled={busy}>
            <option value="">Choose a departure</option>
            {availability.departures.map(item => <option key={item.sessionId} value={item.sessionId}>{rescheduleSessionLabel(item)}</option>)}
          </select>
        </label>
        {amount != null && <p>Booked price {money(amount, currency)}</p>}
        <label className="field"><span>Reason for change</span>
          <textarea required value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} disabled={busy} />
        </label>
        {Boolean(availability.lateFee) && <label className="booking-reschedule-confirmation">
          <input type="checkbox" checked={settled} onChange={e => setSettled(e.target.checked)} disabled={busy} />
          I verified that the ₹{availability.lateFee} late fee was settled separately. This action does not collect payment.
        </label>}
        {availability.vendorConfirmationRequired && <label className="booking-reschedule-confirmation">
          <input type="checkbox" checked={vendorConfirmed} onChange={event => setVendorConfirmed(event.target.checked)} disabled={busy} />
          Vendor accepted the new departure
        </label>}
        <button className="btn primary" type="submit" disabled={busy || !canAmend}>Confirm date change</button>
      </>}
      {error && <p role="alert">{error}</p>}
    </form>}
  </section>;
}
