import { useRef, useState, type FormEvent } from 'react';
import { api, type AdminBooking, type AdminBookingNote } from '../api';
import { bookingVisitLabel, ErrorBox } from '../components/Ui';
import { bookingAttentionIsUrgent, bookingDeadlineLabel, bookingDisplayChannel, bookingDisplayStatus, bookingStatus, bookingTestPaymentLabel } from './admin-booking-presentation';
import { readable } from './vendor-booking-views';

export default function AdminBookingSummary({ booking, canOperate, onNoteSaved }: {
  booking: AdminBooking; canOperate: boolean; onNoteSaved: (note: AdminBookingNote) => void;
}) {
  const notes = booking.notes ?? [];
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef('');
  const economics = booking.economicsSnapshot;
  const currency = economics?.currency || booking.currency;
  const status = bookingDisplayStatus(booking);
  const channel = bookingDisplayChannel(booking);
  const testPayment = bookingTestPaymentLabel(booking);
  const hasRecordedPayment = !booking.mockPayment && booking.timeline.some(event => event.eventType === 'WEBSITE_PAYMENT_CONFIRMED');
  const hasAgent = booking.agentTenant || booking.snapshot?.agentSnapshot?.tenantId || economics?.agentCommercialModel;
  const statement = booking.archiveSettlement;
  function amount(value: unknown, unit: string | undefined) {
    if (value == null || !unit) return '—';
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: unit }).format(n);
  }

  async function saveNote(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || saving) return;
    setSaving(true);
    setError('');
    try {
      requestId.current ||= crypto.randomUUID();
      const saved = await api.request<AdminBookingNote>(`/admin/bookings/${booking.id}/notes`, {
        method: 'POST', body: JSON.stringify({ note: draft.trim(), requestId: requestId.current }),
      });
      onNoteSaved(saved);
      setDraft('');
      requestId.current = '';
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return <>
    <p className="admin-booking-summary-meta">
      {[booking.snapshot?.productSnapshot?.productName || booking.product?.productCode, bookingVisitLabel(booking), channel].filter(Boolean).join(' · ')}
    </p>
    <span className={`admin-booking-status is-${status.tone}`}>{status.label}</span>
    {booking.attentionReasons?.map(reason => <p className={`admin-booking-alert${bookingAttentionIsUrgent(reason, booking.hasOpenDispute) ? ' is-urgent' : ''}`} key={reason}>
      {reason === 'Vendor confirmation due' ? bookingDeadlineLabel(booking.confirmationDueAt) : reason}
    </p>)}
    <dl className="booking-facts">
      <dt>Vendor</dt><dd>{booking.vendorTenant?.name || '—'}</dd>
      <dt>Guest</dt><dd>{booking.customerName}{booking.customerPhone && ` · ${booking.customerPhone}`}</dd>
      <dt>Channel</dt><dd>{channel}</dd>
      {booking.hasOpenDispute && <><dt>Booking status</dt><dd>{bookingStatus(booking.status).label}</dd></>}
      <dt>Voucher</dt><dd>{booking.status === 'CANCELLED' ? 'Voucher voided'
        : booking.status === 'CONFIRMATION_EXPIRED' ? 'No active voucher'
        : booking.voucherCode || 'Voucher pending'}</dd>
    </dl>
    <h4>Booked amounts</h4>
    <dl className="booking-facts booking-money">
      {testPayment && <><dt>Payment</dt><dd>{testPayment}</dd></>}
      <dt>{hasRecordedPayment ? 'Customer paid' : 'Booking amount'}</dt><dd>{amount(booking.amount, booking.currency)}</dd>
      <dt>Vendor payable</dt><dd>{amount(economics?.vendorPayable, currency)}</dd>
      {(hasAgent || Number(economics?.agentCommission)) ? <><dt>Agent commission</dt><dd>{amount(economics?.agentCommission, currency)}</dd></> : null}
      <dt>Voya margin</dt><dd>{amount(economics?.voyaRevenue, currency)}</dd>
    </dl>
    {statement && <section aria-label="Archived settlement">
      <h4>Archived settlement</h4>
      <dl className="booking-facts">
        <dt>Statement</dt><dd>{statement.code}</dd>
        <dt>Settlement status</dt><dd>{readable(statement.status)}</dd>
        <dt>Statement amount</dt><dd>{amount(statement.amount, booking.currency)}</dd>
      </dl>
    </section>}
    {notes.length > 0 && <section><h4>Staff notes</h4>{notes.map(note => <div className="booking-staff-note" key={note.id}>
      <p>{note.reason}</p><small>{new Date(note.createdAt).toLocaleString()}</small>
    </div>)}</section>}
    {canOperate && <button className="btn small" aria-expanded={editing} disabled={saving} onClick={() => setEditing(!editing)}>{editing ? 'Close note' : 'Add note'}</button>}
    {editing && <form onSubmit={saveNote}><label className="field"><span>Staff note</span>
      <textarea autoFocus required maxLength={2000} value={draft} disabled={saving} onChange={e => { setDraft(e.target.value); requestId.current = ''; }} />
      </label>{error && <ErrorBox error={error} />}<button className="btn primary" disabled={saving || !draft.trim()}>{saving ? 'Saving…' : 'Save note'}</button>
    </form>}
  </>;
}
