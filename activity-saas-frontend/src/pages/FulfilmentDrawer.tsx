import { useEffect, useRef, useState } from 'react';
import RedeemVoucher, { serviceToday } from '../components/RedeemVoucher';
import { api } from '../api';
import { helpLink } from '../vendorHelp';
import { downloadFile, Phone } from './DayGuestList';

export type FulfilmentRow = {
  bookingId: string;
  bookingCode: string;
  publicCode?: string;
  mode: string;
  status: string;
  generationStatus: string;
  readiness: { ready: boolean; reasonCodes: string[] };
  evidence: { id: string; kind: string; status: string; versionNumber: number; createdAt: string }[];
  vouchers: { id: string; version: number; status: string; voucherCode: string; fileId: string; generatedAt: string }[];
  booking: {
    leadName?: string;
    leadPhone?: string;
    customerName?: string;
    pax: number;
    status: string;
    serviceDate: string;
    serviceTimezone?: string | null;
    createdAt?: string;
    confirmedAt?: string;
    redeemedAt?: string;
    noShowAt?: string;
    openValidFrom?: string;
    openValidTo?: string;
    snapshot?: {
      productSnapshot?: { productName?: string };
      variantSnapshot?: { name?: string };
      sessionSnapshot?: { localStartTime?: string };
      fulfilmentPolicySnapshot?: { requiredEvidenceKinds?: string[]; evidenceMatchMode?: string };
    };
  };
};
const labels: Record<string, string> = {
  AUTO: 'Automatic',
  AFTER_FULFILMENT: 'After evidence',
  PNR_ONLY: 'PNR only',
  TICKET_QR: 'Ticket or QR',
  PENDING_VENDOR_CONFIRMATION: 'Awaiting acceptance',
  PENDING_MANUAL_CONFIRMATION: 'Awaiting review',
  PNR_REFERENCE: 'PNR',
  QR_TOKEN: 'QR token',
  TICKET_FILE: 'Traveller ticket',
  SUPPLIER_ATTACHMENT: 'Supplier attachment',
  VOUCHER_READY: 'Ready',
  WAITING_EVIDENCE: 'Needs evidence',
  PENDING: 'Queued',
  NOT_REQUESTED: 'Not requested',
  REDEEMED: 'Checked in',
  NO_SHOW: 'No-show',
  VOIDED: 'Void',
  SUPERSEDED: 'Replaced',
  REVIEW: 'Policy review',
  SUCCEEDED: 'Generated',
};
export const label = (value: string) =>
  labels[value] || (value ? value[0] + value.slice(1).toLowerCase().replace(/_/g, ' ') : '—');
export const bookingLabel = (row: FulfilmentRow) => row.publicCode || row.bookingCode;
export const dateLabel = (value?: string) =>
  value
    ? new Date(value).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
    : '—';
export function stateOf(row: FulfilmentRow) {
  if (row.status === 'VOIDED') return 'VOID';
  if (row.readiness.reasonCodes?.some((code) => code.startsWith('FULFILMENT_POLICY'))) return 'REVIEW';
  if (row.status === 'WAITING_EVIDENCE') return row.status;
  return row.vouchers.some((v) => v.status === 'CURRENT') ? 'VOUCHER_READY' : row.generationStatus;
}
export function Status({ value }: { value: string }) {
  const tone = ['CONFIRMED', 'REDEEMED'].includes(value)
    ? 'info'
    : ['CURRENT', 'VOUCHER_READY', 'COMPLETED', 'SUCCEEDED'].includes(value)
      ? 'ok'
      : /VOID|FAILED|REJECTED|EXPIRED|CANCELLED|NO_SHOW|REVIEW/.test(value)
        ? 'bad'
        : 'wait';
  return <span className={'fc-tag ' + tone}>{label(value)}</span>;
}

export function FulfilmentDrawer({
  initial,
  canManage,
  close,
  refresh,
}: {
  initial: FulfilmentRow;
  canManage: boolean;
  close: () => void;
  refresh: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [row, setRow] = useState(initial);
  const [file, setFile] = useState<File>();
  const [reference, setReference] = useState('');
  const [kind, setKind] = useState('pnr');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const base = '/vendor/fulfilment/' + initial.bookingId;
  const booking = row.booking;
  const policy = booking.snapshot?.fulfilmentPolicySnapshot;
  const requirements = policy?.requiredEvidenceKinds || [];
  const current = row.vouchers.find((v) => v.status === 'CURRENT');
  const blocked = stateOf(row) === 'REVIEW';
  const pending = ['PENDING', 'PROCESSING'].includes(row.generationStatus);
  const editable = canManage && !blocked && booking.status === 'CONFIRMED' && !pending && row.status !== 'VOIDED';
  const query = new URLSearchParams({ q: bookingLabel(row), booking: row.bookingId, queue: 'ALL' });
  if (api.activeOutletId) query.set('outletId', api.activeOutletId);
  const events = [
    { date: booking.createdAt, title: 'Booking created' },
    { date: booking.confirmedAt, title: 'Confirmed' },
    ...row.evidence.map((item) => ({ date: item.createdAt, title: label(item.kind) + ' added' })),
    ...row.vouchers.map((item) => ({ date: item.generatedAt, title: 'Voucher v' + item.version + ' generated' })),
    { date: booking.redeemedAt, title: 'Checked in' },
    { date: booking.noShowAt, title: 'Guest marked as a no-show' },
  ]
    .filter((item) => item.date)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (!pending) return;
    let active = true;
    const timer = window.setInterval(() => {
      api
        .request<FulfilmentRow>(base)
        .then((next) => {
          if (active) setRow(next);
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    }, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [pending, base]);

  async function submit(action: string) {
    if (busy || !editable) return;
    setError('');
    setBusy(true);
    try {
      const request: RequestInit = { method: 'POST' };
      if (action === 'ticket' || action === 'attachment') {
        if (!file) return;
        const body = new FormData();
        body.append('file', file);
        body.append('travellerVisible', String(action === 'ticket'));
        request.body = body;
      } else if (action !== 'retry') {
        if (!reference.trim()) return;
        request.body = JSON.stringify({ referenceValue: reference.trim(), travellerVisible: action === 'pnr' });
      }
      await api.request(base + (action === 'retry' ? '/voucher/retry' : '/evidence/' + action), request);
      setReference('');
      setFile(undefined);
      if (input.current) input.current.value = '';
      refresh();
      setRow(await api.request<FulfilmentRow>(base));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    setError('');
    try {
      const latest = await api.request<{ currentVoucher?: { fileId: string } }>(base + '/voucher');
      if (!latest.currentVoucher || latest.currentVoucher.fileId !== current?.fileId)
        throw new Error('Voucher changed. Reopen this booking for the latest version.');
      await downloadFile('/files/' + latest.currentVoucher.fileId + '/content', bookingLabel(row) + '-voucher.pdf');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      className="fc-drawer"
      ref={dialog}
      aria-labelledby="fc-title"
      onClose={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <article>
        <header className="fc-head">
          <div>
            <h2 id="fc-title">{booking.snapshot?.productSnapshot?.productName || 'Fulfilment details'}</h2>
            <p>
              {bookingLabel(row)} {row.publicCode && ' · Ref. ' + row.bookingCode}
            </p>
          </div>
          <button className="fc-close" aria-label="Close" onClick={() => dialog.current?.close()}>
            ×
          </button>
        </header>
        <div className="fc-tools">
          <Status value={booking.status} />
          <Status value={stateOf(row)} />
        </div>
        {booking.status === 'NO_SHOW' && !booking.noShowAt && (
          <p>No check-in recorded by the end of the service day. Refunds and payouts are unchanged.</p>
        )}
        <dl>
          <dt>Service</dt>
          <dd>
            {booking.openValidFrom
              ? dateLabel(booking.openValidFrom) + ' – ' + dateLabel(booking.openValidTo)
              : [dateLabel(booking.serviceDate), booking.snapshot?.sessionSnapshot?.localStartTime]
                  .filter(Boolean)
                  .join(' · ')}
          </dd>
          <dt>Lead guest</dt>
          <dd>
            {booking.leadName || '—'} · {booking.pax} {booking.pax === 1 ? 'guest' : 'guests'}
          </dd>
          {canManage && (
            <>
              <dt>Phone</dt>
              <dd>
                <Phone number={booking.leadPhone} />
              </dd>
            </>
          )}
          {booking.customerName && booking.customerName !== booking.leadName && (
            <>
              <dt>Purchaser</dt>
              <dd>{booking.customerName}</dd>
            </>
          )}
          <dt>Fulfilment</dt>
          <dd>{label(row.mode)}</dd>
        </dl>
        {error && <p role="alert">{error}</p>}
        {current && row.status !== 'VOIDED' && (
          <button className="btn primary" disabled={busy} onClick={() => void download()}>
            Download voucher
          </button>
        )}
        {editable &&
          row.readiness.ready &&
          (row.generationStatus === 'FAILED' ||
            (!current && row.status === 'READY_FOR_VOUCHER' && row.generationStatus === 'NOT_REQUESTED')) && (
            <button className="btn primary" disabled={busy} onClick={() => void submit('retry')}>
              {row.generationStatus === 'FAILED' ? 'Retry voucher' : 'Generate voucher'}
            </button>
          )}
        <section>
          <h3>Evidence checklist</h3>
          {blocked ? (
            <p role="alert">
              The saved fulfilment policy is missing or inconsistent. Contact support to verify the original terms
              before issuing a voucher.
            </p>
          ) : requirements.length ? (
            <>
              <p>
                {policy?.evidenceMatchMode === 'ANY'
                  ? 'Provide any one of these items.'
                  : 'All listed items are required.'}
              </p>
              {requirements.map((kind) => (
                <div className="fc-line" key={kind}>
                  {label(kind)}
                  <b>
                    {row.evidence.some((item) => item.kind === kind && item.status === 'CURRENT')
                      ? 'Complete'
                      : row.readiness.ready
                        ? 'Optional'
                        : 'Needed'}
                  </b>
                </div>
              ))}
            </>
          ) : (
            <p>
              {row.mode === 'AUTO'
                ? 'No evidence required. Additional files are optional.'
                : 'No items specified in the saved policy.'}
            </p>
          )}
          {row.evidence.map((item) => (
            <div className="fc-line" key={item.id}>
              {label(item.kind)} · v{item.versionNumber}
              <Status value={item.status} />
            </div>
          ))}
        </section>
        {editable && (
          <section>
            <h3>Add or replace evidence</h3>
            {current && <p>Saving evidence replaces the current voucher and generates a new version.</p>}
            <div className="fc-tools">
              <select
                aria-label="Reference type"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value);
                  setReference('');
                }}
              >
                <option value="pnr">PNR</option>
                <option value="qr-token">QR token</option>
              </select>
              <input
                aria-label="Reference"
                value={reference}
                placeholder="Enter reference"
                maxLength={200}
                onChange={(e) => setReference(e.target.value)}
              />
              <button className="btn small" disabled={busy || !reference.trim()} onClick={() => void submit(kind)}>
                Save
              </button>
            </div>
            <p>
              Choose a PDF, JPEG or PNG up to 10 MB to enable upload. Tickets are visible to guests. Supplier
              attachments are private.
            </p>
            <input
              type="file"
              aria-label="Evidence file"
              ref={input}
              accept="application/pdf,image/jpeg,image/png"
              disabled={busy}
              onChange={(event) => {
                const next = event.target.files?.[0];
                setFile(undefined);
                setError('');
                if (!next) return;
                if (
                  !next.size ||
                  next.size > 10 * 1024 * 1024 ||
                  !['application/pdf', 'image/jpeg', 'image/png'].includes(next.type)
                ) {
                  event.target.value = '';
                  setError('Select a non-empty PDF, JPEG or PNG up to 10 MB.');
                } else setFile(next);
              }}
            />
            <div className="fc-tools">
              <button className="btn small" disabled={busy || !file} onClick={() => void submit('ticket')}>
                Upload traveller ticket
              </button>
              <button className="btn small" disabled={busy || !file} onClick={() => void submit('attachment')}>
                Upload supplier attachment
              </button>
            </div>
          </section>
        )}
        <section>
          <h3>Voucher history</h3>
          {!row.vouchers.length && <p>No vouchers issued.</p>}
          {row.vouchers.map((v) => (
            <div className="fc-line" key={v.id}>
              <div>
                v{v.version} · {v.voucherCode}
                <small>{dateLabel(v.generatedAt)}</small>
              </div>
              <Status value={v.status} />
            </div>
          ))}
        </section>
        <section>
          <h3>Activity</h3>
          {events.map((event, i) => (
            <div className="fc-line" key={i}>
              {event.title}
              <small>{new Date(event.date!).toLocaleString('en-GB')}</small>
            </div>
          ))}
        </section>
        <footer className="fc-tools">
          {canManage && !!current && booking.status === 'CONFIRMED' && serviceToday(booking) && (
            <RedeemVoucher primary booking={{ id: row.bookingId, bookingCode: row.bookingCode, publicCode: row.publicCode }}
              onRedeemed={() => { dialog.current?.close(); refresh(); }} />
          )}
          <a className="btn small" href={import.meta.env.BASE_URL + 'vendor/bookings?' + query}>
            Booking details &amp; actions
          </a>
          <a className="btn small" href={helpLink(bookingLabel(row))}>
            Report a problem
          </a>
        </footer>
      </article>
    </dialog>
  );
}
