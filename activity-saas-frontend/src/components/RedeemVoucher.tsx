import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, bookingVisitLabel } from './Ui';

type ServiceWindow = {
  serviceDate?: string | null; serviceTimezone?: string | null; openValidFrom?: string; openValidTo?: string;
};
function localDate(row: ServiceWindow, now: Date) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: row.serviceTimezone || 'Asia/Kolkata' }).format(now);
}
export function serviceFuture(row: ServiceWindow, now = new Date()) {
  const start = row.serviceDate || row.openValidFrom;
  return !!start && start.slice(0, 10) > localDate(row, now);
}
export function serviceToday(row: ServiceWindow, now = new Date()) {
  const date = localDate(row, now);
  if (row.serviceDate) return row.serviceDate.slice(0, 10) === date;
  return !!row.openValidFrom && !!row.openValidTo && row.openValidFrom.slice(0, 10) <= date && row.openValidTo.slice(0, 10) >= date;
}

export default function RedeemVoucher({ primary, openFromHash, onRedeemed, booking }: {
  booking?: { id: string; bookingCode: string; publicCode?: string | null };
  primary?: boolean;
  openFromHash?: boolean;
  onRedeemed?: () => void;
}) {
  const titleId = useId();
  const codeId = useId();
  const voucherDialog = useRef<HTMLDialogElement>(null);
  const voucherTrigger = useRef<HTMLButtonElement>(null);
  const [voucherError, setVoucherError] = useState('');
  const [voucherCode, setVoucherCode] = useState('');
  const [proof, setProof] = useState('');
  const [voucherResult, setVoucherResult] = useState<{
    bookingId: string;
    publicCode?: string;
    bookingCode: string;
    status: string;
    serviceDate: string;
    guestName: string | null;
    productName: string;
    redeemed: boolean;
    redeemedAt?: string;
    serviceTimezone?: string | null;
    ticketMix?: string;
    localStartTime?: string;
    requiresVoucherCode?: boolean;
  } | null>(null);
  const [voucherBusy, setVoucherBusy] = useState(false);
  const voucherRequest = useRef(0);

  useEffect(() => {
    if (!openFromHash || window.location.hash !== '#redeem-voucher') return;
    voucherDialog.current?.showModal();
    const url = new URL(window.location.href);
    url.hash = '';
    window.history.replaceState(window.history.state, '', url);
  }, [openFromHash]);

  async function checkVoucher(code = voucherCode.trim()) {
    setProof('');
    if (!code || voucherBusy) return;
    const seq = ++voucherRequest.current;
    setVoucherBusy(true);
    setVoucherError('');
    setVoucherResult(null);
    try {
      const result = await api.request<NonNullable<typeof voucherResult>>(
        '/vendor/fulfilment/voucher-lookup/' + encodeURIComponent(code),
      );
      if (booking && result.bookingId !== booking.id) throw new Error('This voucher belongs to a different booking.');
      if (seq === voucherRequest.current) setVoucherResult(result);
    } catch (e) {
      if (seq === voucherRequest.current) setVoucherError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === voucherRequest.current) setVoucherBusy(false);
    }
  }
  async function redeemVoucher() {
    const code = (voucherResult?.requiresVoucherCode ? proof : voucherCode).trim();
    if (!code || !voucherResult || voucherBusy || voucherResult.redeemed || voucherResult.status !== 'CONFIRMED') return;
    setVoucherBusy(true);
    setVoucherError('');
    try {
      await api.request(`/vendor/manifest/bookings/${voucherResult.bookingId}/check-in`, { method: 'POST', body: JSON.stringify({ voucherCode: code }) });
      setVoucherResult((current) =>
        current?.bookingId === voucherResult.bookingId ? { ...current, redeemed: true, status: 'REDEEMED' } : current,
      );
      onRedeemed?.();
    } catch (e) {
      setVoucherError(e instanceof Error ? e.message : String(e));
    } finally {
      setVoucherBusy(false);
    }
  }

  return <>
    <button
      type="button"
      className={primary ? "btn primary" : "btn"}
      ref={voucherTrigger}
      onClick={() => {
        voucherDialog.current?.showModal();
        if (booking) {
          const reference = booking.publicCode || booking.bookingCode;
          setVoucherCode(reference);
          void checkVoucher(reference);
        }
      }}
    >
      {booking ? 'Check in guests' : 'Redeem voucher'}
    </button>

    <dialog
      ref={voucherDialog}
      className="partner-voucher-dialog"
      aria-labelledby={titleId}
      onCancel={event => {
        // React propagates dialog events to the surrounding booking or fulfilment drawer.
        event.stopPropagation();
        if (voucherBusy) event.preventDefault();
      }}
      onClose={event => {
        event.stopPropagation();
        ++voucherRequest.current;
        setVoucherBusy(false);
        setProof('');
        setVoucherCode('');
        setVoucherResult(null);
        setVoucherError('');
        voucherTrigger.current?.focus();
      }}
    >
      <header className="partner-voucher-dialog-header">
        <h2 id={titleId}>Redeem voucher</h2>
        <button
          type="button"
          className="btn small"
          disabled={voucherBusy}
          aria-label="Close voucher lookup"
          onClick={() => voucherDialog.current?.close()}
        >
          ×
        </button>
      </header>
      {voucherError && (
        <div className={/service date|OPEN_TICKET_(EXPIRED|NOT_YET_VALID)/i.test(voucherError) ? 'alert voucher-date-warning' : 'alert error'} role="alert">
          {voucherError === 'OPEN_TICKET_EXPIRED' ? 'This open ticket has expired.' : voucherError === 'OPEN_TICKET_NOT_YET_VALID' ? 'This open ticket is not valid yet.' : voucherError}
        </div>
      )}
      <p className="muted">
        Scan the QR with your phone camera and paste the code, or enter a booking ID or printed voucher code. Check the guest and date before admission.
      </p>
      <div className="booking-voucher-lookup">
        <label htmlFor={codeId}>Voucher code or booking ID</label>
        <input
          id={codeId}
          disabled={voucherBusy}
          value={voucherCode}
          onChange={(event) => {
            setVoucherResult(null);
            setVoucherError('');
            setVoucherCode(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void checkVoucher();
          }}
          placeholder="Enter code or booking ID"
        />
        <button
          type="button"
          className="btn accent"
          disabled={voucherBusy || !voucherCode.trim()}
          onClick={() => void checkVoucher()}
        >
          {voucherBusy ? 'Checking…' : 'Check'}
        </button>
      </div>
      {voucherResult && (
        <div className="booking-voucher-result" role="status">
          <div>
            <b>{voucherResult.productName}</b>
            <span>
              {voucherResult.publicCode || voucherResult.bookingCode} · {bookingVisitLabel(voucherResult)} · {voucherResult.guestName || 'Guest'}
            </span>
            <span>{[voucherResult.ticketMix, voucherResult.localStartTime].filter(Boolean).join(' · ')}</span>
            {voucherResult.requiresVoucherCode && !voucherResult.redeemed && voucherResult.status === 'CONFIRMED' && (
              <label>Guest’s current voucher code
                <input required value={proof} disabled={voucherBusy} onChange={e => { setProof(e.target.value); setVoucherError(''); }} />
              </label>
            )}
          </div>
          {voucherResult.redeemed ? (
            <div className="voucher-prior-entry">
              <strong>Already checked in</strong>
              {voucherResult.redeemedAt && (
                <time dateTime={voucherResult.redeemedAt}>
                  {new Intl.DateTimeFormat('en-GB', {
                    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
                    timeZone: voucherResult.serviceTimezone || 'Asia/Kolkata', timeZoneName: 'short',
                  }).format(new Date(voucherResult.redeemedAt))}
                </time>
              )}
              {voucherResult.status === 'COMPLETED' && <span>Completed</span>}
            </div>
          ) : voucherResult.status === 'COMPLETED' ? (
            <span>Completed</span>
          ) : voucherResult.status === 'CONFIRMED' ? (
            <button type="button" className="btn accent small" disabled={voucherBusy || (voucherResult.requiresVoucherCode && !proof.trim())} onClick={() => void redeemVoucher()}>
              Confirm check-in
            </button>
          ) : (
            <Badge value={voucherResult.status} />
          )}
        </div>
      )}
    </dialog>

  </>;
}
