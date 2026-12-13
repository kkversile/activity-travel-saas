import { useState, type FormEvent } from 'react';
import { api, type AdminBooking } from '../api';
import { money } from '../components/Ui';

type Backup = {
  vendorName: string;
  productName: string;
  address?: string | null;
  startsAt: string;
  timezone: string;
  currency: string;
  amount: string;
  ratePlanId: string;
  sessionId: string;
};
type Preview = { candidate: Backup | null; expectedVersion: number };

export default function AdminBookingBackup({ id, onReassigned }: {
  id: string;
  onReassigned: (updated: AdminBooking) => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/admin/bookings/${encodeURIComponent(id)}/backup`;

  async function checkBackup() {
    setBusy(true);
    setError('');
    setPreview(undefined);
    try {
      setPreview(await api.request<Preview>(path));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not check backup vendors.');
    } finally {
      setBusy(false);
    }
  }

  async function reassign(event: FormEvent) {
    event.preventDefault();
    if (busy || !preview?.candidate || !reason.trim()) return;
    setBusy(true);
    setError('');
    try {
      const { ratePlanId, sessionId } = preview.candidate;
      const updated = await api.request<AdminBooking>(path, {
        method: 'POST',
        body: JSON.stringify({ ratePlanId, sessionId, expectedVersion: preview.expectedVersion, reason: reason.trim() }),
      });
      setReason('');
      setPreview(undefined);
      onReassigned(updated);
    } catch (cause) {
      setPreview(undefined);
      setError(cause instanceof Error ? cause.message : 'Could not reassign the booking.');
    } finally {
      setBusy(false);
    }
  }

  const candidate = preview?.candidate;
  return <section aria-label="Backup vendor">
    {error && <p role="alert">{error}</p>}
    {!candidate && <button className="btn" type="button" disabled={busy} onClick={() => void checkBackup()}>
      {busy ? 'Checking…' : 'Reassign to backup vendor'}
    </button>}
    {preview && !candidate && <p role="status">No backup vendor is available for the same option, time, price and cancellation terms.</p>}
    {candidate && <form onSubmit={reassign}>
      <h4>Backup vendor</h4>
      <p><b>{candidate.vendorName}</b> · {candidate.productName}</p>
      {candidate.address && <p>{candidate.address}</p>}
      <p>{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: candidate.timezone }).format(new Date(candidate.startsAt))} · {money(candidate.amount, candidate.currency)}</p>
      <label className="field"><span>Reason for reassignment</span><textarea value={reason} onChange={event => setReason(event.target.value)} required maxLength={2000} disabled={busy}/></label>
      <div className="row-actions">
        <button className="btn primary" disabled={busy || !reason.trim()}>{busy ? 'Reassigning…' : 'Confirm reassignment'}</button>
        <button className="btn" type="button" disabled={busy} onClick={() => { setPreview(undefined); setReason(''); }}>Close backup preview</button>
      </div>
    </form>}
  </section>;
}
