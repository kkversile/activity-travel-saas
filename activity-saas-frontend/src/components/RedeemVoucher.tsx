import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, bookingVisitLabel } from './Ui';

export default function RedeemVoucher({ primary, openFromHash, onRedeemed }: {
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
  const [voucherResult, setVoucherResult] = useState<{
    bookingId: string;
    publicCode?: string;
    bookingCode: string;
    status: string;
    serviceDate: string;
    guestName: string | null;
    productName: string;
    redeemed: boolean;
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

  async function checkVoucher() {
    const code = voucherCode.trim();
    if (!code || voucherBusy) return;
    const seq = ++voucherRequest.current;
    setVoucherBusy(true);
    setVoucherError('');
    setVoucherResult(null);
    try {
      const result = await api.request<NonNullable<typeof voucherResult>>(
        '/vendor/fulfilment/voucher-lookup/' + encodeURIComponent(code),
      );
      if (seq === voucherRequest.current) setVoucherResult(result);
    } catch (e) {
      if (seq === voucherRequest.current) setVoucherError(e instanceof Error ? e.message : String(e));
    } finally {
      setVoucherBusy(false);
    }
  }
  async function redeemVoucher() {
    if (!voucherResult || voucherBusy || voucherResult.redeemed || voucherResult.status !== 'CONFIRMED') return;
    setVoucherBusy(true);
    setVoucherError('');
    try {
      await api.request(`/vendor/manifest/bookings/${voucherResult.bookingId}/check-in`, { method: 'POST', body: JSON.stringify({ voucherCode: voucherCode.trim() }) });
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
      onClick={() => voucherDialog.current?.showModal()}
    >
      Redeem voucher
    </button>

    <dialog
      ref={voucherDialog}
      className="partner-voucher-dialog"
      aria-labelledby={titleId}
      onClose={() => {
        ++voucherRequest.current;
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
          aria-label="Close voucher lookup"
          onClick={() => voucherDialog.current?.close()}
        >
          ×
        </button>
      </header>
      {voucherError && (
        <div className="alert error" role="alert">
          {voucherError}
        </div>
      )}
      <p className="muted">
        Scan the QR with your phone camera and paste the code, or enter the printed voucher code. Check the guest and date before admission.
      </p>
      <div className="booking-voucher-lookup">
        <label htmlFor={codeId}>Voucher code</label>
        <input
          id={codeId}
          disabled={voucherBusy}
          aria-label="Voucher code"
          value={voucherCode}
          onChange={(event) => {
            setVoucherResult(null);
            setVoucherError('');
            setVoucherCode(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void checkVoucher();
          }}
          placeholder="Enter voucher code"
        />
        <button
          type="button"
          className="btn accent"
          disabled={voucherBusy || !voucherCode.trim()}
          onClick={() => void checkVoucher()}
        >
          {voucherBusy ? 'Checking…' : 'Check code'}
        </button>
      </div>
      {voucherResult && (
        <div className="booking-voucher-result" role="status">
          <div>
            <b>{voucherResult.productName}</b>
            <span>
              {voucherResult.publicCode || voucherResult.bookingCode} · {bookingVisitLabel(voucherResult)} · {voucherResult.guestName || 'Guest'}
            </span>
          </div>
          {voucherResult.status === 'COMPLETED' ? (
            <Badge value="COMPLETED" />
          ) : voucherResult.redeemed ? (
            <Badge value="REDEEMED" />
          ) : voucherResult.status === 'CONFIRMED' ? (
            <button type="button" className="btn accent small" disabled={voucherBusy} onClick={() => void redeemVoucher()}>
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
