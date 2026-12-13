import { useRef, useState, type FormEvent } from 'react';
import { api, type AdminBookingNote } from '../api';

type Contact = { vendorName: string; contactName: string | null; phone: string | null; source: string | null };
const outcomes = ['Reached vendor', 'No answer', 'Callback requested', 'Number unavailable'];

export default function AdminBookingVendorContact({ bookingId, onNoteSaved }: {
  bookingId: string; onNoteSaved: (note: AdminBookingNote) => void;
}) {
  const [contact, setContact] = useState<Contact>();
  const [outcome, setOutcome] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const attempt = useRef<{ note: string; id: string }>(null);
  const path = '/admin/bookings/' + encodeURIComponent(bookingId);

  async function openContact() {
    if (contact) {
      setContact(undefined);
      setError('');
      return;
    }
    setBusy(true);
    setError('');
    setSaved(false);
    try { setContact(await api.request<Contact>(path + '/vendor-contact')); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load the vendor contact.'); }
    finally { setBusy(false); }
  }

  async function recordCall(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contact?.phone || !outcome || busy) return;
    const note = `Vendor call · ${contact.vendorName} · ${outcome}` + (details.trim() ? '\n' + details.trim() : '');
    if (attempt.current?.note !== note) attempt.current = { note, id: crypto.randomUUID() };
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      const result = await api.request<AdminBookingNote>(path + '/notes', {
        method: 'POST', body: JSON.stringify({ note, requestId: attempt.current.id }),
      });
      attempt.current = null;
      setOutcome('');
      setDetails('');
      setSaved(true);
      onNoteSaved(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the call outcome.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="booking-vendor-contact" aria-label="Vendor contact">
    <button className="btn primary" type="button" onClick={() => void openContact()} aria-expanded={!!contact} disabled={busy}>
      {contact ? 'Close vendor contact' : 'Call vendor'}
    </button>
    {error && <p role="alert">{error}</p>}
    {contact && <>
      <h4>{contact.vendorName}</h4>
      {contact.phone ? <>
        <p>{[contact.contactName, contact.source].filter(Boolean).join(' · ')}</p>
        <div className="row-actions"><a className="btn" href={'tel:' + contact.phone}>Dial {contact.phone}</a></div>
        <form onSubmit={recordCall}>
          <label className="field"><span>Call outcome</span>
            <select value={outcome} onChange={event => { setOutcome(event.target.value); setSaved(false); }} disabled={busy} required>
              <option value="">Select outcome</option>
              {outcomes.map(value => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label className="field"><span>Call notes (optional)</span>
            <textarea value={details} onChange={event => setDetails(event.target.value)} maxLength={1500} disabled={busy} />
          </label>
          <button className="btn" type="submit" disabled={busy || !outcome}>Save call outcome</button>
          {saved && <p role="status">Call outcome saved to staff notes.</p>}
        </form>
      </> : <p role="status">No phone number is recorded for this booking’s vendor contact.</p>}
    </>}
  </section>;
}
