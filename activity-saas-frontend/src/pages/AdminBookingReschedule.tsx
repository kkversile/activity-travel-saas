import { useState } from 'react';
import { api, type BookingRescheduleRequest } from '../api';
import BookingRescheduleDetails from '../components/BookingRescheduleDetails';
import { money } from '../components/Ui';

export default function AdminBookingReschedule({ bookingId, request, canDecide, canApprove = true, vendorConfirmationRequired, amount, currency, onDecision }: {
  bookingId: string;
  request: BookingRescheduleRequest;
  canDecide: boolean;
  canApprove?: boolean;
  vendorConfirmationRequired: boolean;
  amount?: number;
  currency?: string;
  onDecision: (request: BookingRescheduleRequest) => void;
}) {
  const [note, setNote] = useState('');
  const [vendorConfirmed, setVendorConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function decide(decision: 'APPROVED' | 'REJECTED') {
    if (busy || !note.trim() || (decision === 'APPROVED' && (!canApprove || (vendorConfirmationRequired && !vendorConfirmed)))) return;
    setBusy(true);
    setError('');
    try {
      const updated = await api.request<BookingRescheduleRequest>(
        `/admin/bookings/${encodeURIComponent(bookingId)}/reschedule/${encodeURIComponent(request.id)}/decision`,
        { method: 'POST', body: JSON.stringify({ decision, note: note.trim(), vendorConfirmed }) },
      );
      onDecision(updated);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not record the reschedule decision.');
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Reschedule request">
    <h4>Reschedule request</h4>
    <BookingRescheduleDetails request={request} />
    {request.status === 'PENDING' && canDecide && <>
      {canApprove && <p>{amount == null ? 'Booked price unavailable' : 'Booked price ' + money(amount, currency)}. Approval moves the reservation and starts voucher replacement.</p>}
      <label className="field"><span>Decision note</span>
        <textarea value={note} onChange={event => setNote(event.target.value)} maxLength={2000} disabled={busy} required />
      </label>
      {canApprove && vendorConfirmationRequired && <label className="booking-reschedule-confirmation">
        <input type="checkbox" checked={vendorConfirmed} onChange={event => setVendorConfirmed(event.target.checked)} disabled={busy} />
        Vendor accepted the requested time
      </label>}
      {error && <p role="alert">{error}</p>}
      <div className="row-actions">
        {canApprove && <button className="btn primary" type="button" onClick={() => void decide('APPROVED')}
          disabled={busy || !note.trim() || (vendorConfirmationRequired && !vendorConfirmed)}>Approve reschedule</button>}
        <button className="btn" type="button" onClick={() => void decide('REJECTED')}
          disabled={busy || !note.trim()}>Decline request</button>
      </div>
    </>}
  </section>;
}
