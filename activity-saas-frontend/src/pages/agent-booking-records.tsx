import { useEffect, useState } from 'react';
import { api, type AgentBooking } from '../api';
import { Badge } from '../components/Ui';

function recordedCount(value: unknown) {
  const count = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

export function bookingPartySize(booking?: AgentBooking) {
  const summary = booking?.snapshot?.travellerSummary;
  const bookedCount = recordedCount(summary?.totalPax) || recordedCount(summary?.guestCount);
  if (bookedCount) return bookedCount;
  // Current snapshots store counts keyed by traveller type; older records may
  // only have individual traveller rows.
  const byTravellerType = ['ADULT', 'CHILD', 'SENIOR', 'YOUTH', 'INFANT', 'GROUP']
    .reduce((total, type) => total + recordedCount(summary?.[type]), 0);
  return byTravellerType || booking?.travellers?.reduce((total, traveller) =>
    total + (recordedCount(traveller.quantity) || 1), 0) || null;
}

export function bookingLeadTraveller(booking?: AgentBooking) {
  const lead = booking?.travellers?.find(traveller => traveller.isLead);
  return lead?.fullName?.trim() || null;
}

export function AgentBookingPayment({ booking }: { booking?: AgentBooking }) {
  if (!booking) return '—';
  const status = booking.paymentStatus;
  const refund = booking.cancellation?.refund?.status;
  return <>
    {status ? <Badge value={status} /> : 'Not recorded'}
    {(booking.mockPayment || (refund && !status?.includes('REFUND'))) && <small>
      {[booking.mockPayment ? 'Test gateway' : '',
        refund && !status?.includes('REFUND') ? 'Refund ' + refund.toLowerCase().replaceAll('_', ' ') : ''].filter(Boolean).join(' · ')}
    </small>}
  </>;
}

export function useAgentBookingReference(reference?: string | null) {
  const [match, setMatch] = useState<{ reference: string; booking: AgentBooking | null; failed?: boolean } | null>(null);
  useEffect(() => {
    if (!reference) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ q: reference, limit: '20' });
    void api.request<AgentBooking[]>('/agent/bookings?' + params, { signal: controller.signal })
      .then(rows => {
        if (controller.signal.aborted) return;
        const code = reference.toUpperCase();
        const booking = rows.find(row => row.bookingCode.toUpperCase() === code || row.publicCode?.toUpperCase() === code);
        setMatch({ reference, booking: booking ?? null });
      })
      .catch(() => {
        if (!controller.signal.aborted) setMatch({ reference, booking: null, failed: true });
      });
    return () => controller.abort();
  }, [reference]);
  return match?.reference === reference ? match : null;
}
