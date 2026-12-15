import { useState } from 'react';
import { api } from '../api';
import type { GuestListLocation, SavedPickupDetails } from '../../../activity-saas-backend/src/common/booking-pickup';
import './fulfilment.css';

type Guest = {
  publicCode?: string;
  bookingCode: string;
  pax: number;
  ticketMix?: string;
  leadTravellerName: string | null;
  leadPhone?: string;
  pickup: SavedPickupDetails | null;
  pnrReference: string | null;
  voucherStatus: string;
  checkInStatus: string;
};
export type GuestManifest = {
  sessions: {
    sessionId: string;
    localStartTime: string | null;
    capacity?: number;
    dateOnly?: boolean;
    product: { productName?: string; address?: string };
    variant: { name?: string };
    pickupGroups: { key: string; location: GuestListLocation; bookings: Guest[] }[];
  }[];
};

export async function downloadFile(path: string, filename: string) {
  const blob = await api.blob(path);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function GuestActions({ query, csv = false }: { query: string; csv?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [staff, setStaff] = useState<{ id: string; fullName: string; simulated?: boolean }[]>();
  const simulated = staff?.[0]?.simulated === true;
  const [attachment, setAttachment] = useState<File>();
  const [recipient, setRecipient] = useState('');
  const [notice, setNotice] = useState('');
  const params = new URLSearchParams(query);
  const date = params.get('serviceDate');
  // Staff sign in using their own permissions. Keep contact data out of shared links.
  const shared = new URLSearchParams({ serviceDate: date || '' });
  const session = params.get('sessionId');
  if (session) shared.set('sessionId', session);
  if (api.activeOutletId) shared.set('outletId', api.activeOutletId);
  const link = window.location.origin + import.meta.env.BASE_URL + 'vendor/fulfilment?' + shared;
  async function run(action: 'pdf' | 'csv' | 'staff' | 'send') {
    setBusy(true);
    setNotice('');
    try {
      if (action === 'staff') {
        if (!api.activeOutletId) {
          setNotice('Select one outlet before sharing a guest list.');
          return;
        }
        const list = await api.request<NonNullable<typeof staff>>('/vendor/manifest/recipients');
        setRecipient('');
        setStaff(list);
        setAttachment(undefined);
        if (!list.length && typeof navigator.share === 'function' && typeof navigator.canShare === 'function') {
          // Prepare before the next click so the native share sheet has user activation.
          const pdf = await api.blob('/vendor/manifest/export.pdf?' + query);
          const file = new File([pdf], 'manifest-' + date + '.pdf', { type: 'application/pdf' });
          if (navigator.canShare({ files: [file] })) setAttachment(file);
        }
      } else if (action === 'send') {
        const person = staff?.find(member => member.id === recipient);
        if (!person) return;
        const receipt = await api.request<{ sent: boolean; simulated?: boolean; receiptId?: string; bytes?: number }>('/vendor/manifest/whatsapp?' + query, {
          method: 'POST',
          body: JSON.stringify({ staffId: recipient, simulated }),
        });
        setStaff(undefined);
        setRecipient('');
        setNotice(receipt.simulated
          ? `WhatsApp demo · ${person.fullName} · ${date} · PDF ${Math.ceil((receipt.bytes || 0) / 1024)} KB · Receipt ${receipt.receiptId?.slice(0, 8)}. No message was sent.`
          : receipt.sent ? 'Guest list submitted for WhatsApp delivery.' : 'Delivery was not confirmed.');
      } else {
        await downloadFile('/vendor/manifest/export.' + action + '?' + query, 'manifest-' + date + '.' + action);
      }
    } catch (e) {
      setNotice((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {csv && (
        <button className="btn" disabled={busy} onClick={() => void run('csv')}>
          Export CSV
        </button>
      )}
      <button className="btn" disabled={busy} onClick={() => void run('pdf')}>
        Download PDF
      </button>
      <button className="btn" disabled={busy} onClick={() => void run('staff')}>
        Send to staff on WhatsApp
      </button>
      {staff && !staff.length && (
        <div className="fc-share">
          {attachment ? <>
            Choose WhatsApp and an authorized staff member. The PDF includes guest phone numbers.
            <button className="btn primary small" disabled={busy} onClick={async () => {
              setBusy(true);
              try {
                await navigator.share({ files: [attachment], title: 'Guest list · ' + date });
                setStaff(undefined);
                setAttachment(undefined);
              } catch (error) {
                if ((error as Error).name !== 'AbortError') setNotice('Sharing failed. Download the PDF or share the sign-in link.');
              } finally {
                setBusy(false);
              }
            }}>Share PDF</button>
          </> : 'Direct delivery is unavailable. Share a sign-in link with authorized staff or attach the downloaded PDF in WhatsApp.'}
          <a
            className="btn small"
            target="_blank"
            rel="noopener noreferrer"
            href={'https://wa.me/?text=' + encodeURIComponent('Voya guest list · ' + date + ' ' + link)}
          >
            Share sign-in link
          </a>
          <button className="btn small" onClick={() => { setStaff(undefined); setAttachment(undefined); }}>
            Cancel
          </button>
        </div>
      )}
      {staff && staff.length > 0 && (
        <div className="fc-share">
          <span>{simulated ? `WhatsApp demo · Simulate sharing the ${date} guest list. No message will be sent.`
            : `Share the ${date} guest list including phone numbers with`}</span>
          <select
            aria-label="Authorized staff"
            value={recipient}
            disabled={busy}
            onChange={(event) => setRecipient(event.target.value)}
          >
            <option value="">Choose staff member</option>
            {staff.map((person) => (
              <option value={person.id} key={person.id}>
                {person.fullName}
              </option>
            ))}
          </select>
          <button className="btn primary" disabled={busy || !recipient} onClick={() => void run('send')}>
            {simulated ? 'Simulate WhatsApp delivery' : 'Send PDF'}
          </button>
          <button
            className="btn"
            disabled={busy}
            onClick={() => {
              setStaff(undefined);
              setRecipient('');
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {notice && (
        <span className="fc-share" role="status">
          {notice}
        </span>
      )}
    </>
  );
}

export function Phone({ number }: { number?: string }) {
  return number ? <a href={'tel:' + number.replace(/[^+0-9]/g, '')}>{number}</a> : <>—</>;
}

export default function DayGuestList({ manifest }: { manifest: GuestManifest | null }) {
  if (!manifest?.sessions.length) return <p className="empty">No bookings on this guest list.</p>;
  return (
    <div className="table-wrap" role="region" aria-label="Guest list by pickup address" tabIndex={0}>
      <table className="guest-manifest fc-table">
        <thead>
          <tr>
            {['Lead guest', 'Phone', 'Guests', 'Pickup contact', 'PNR', 'Voucher', 'Check-in'].map((title) => (
              <th key={title} scope="col" className={title === 'Guests' ? 'fc-num' : ''}>
                {title}
              </th>
            ))}
          </tr>
        </thead>
        {manifest.sessions.flatMap((session) => {
          const rows = session.pickupGroups.flatMap((group) => group.bookings);
          const guests = rows.reduce((total, row) => total + row.pax, 0);
          const checked = rows.reduce((total, row) => total + (row.checkInStatus === 'REDEEMED' ? row.pax : 0), 0);
          const time = session.localStartTime || (session.dateOnly ? 'Date only' : 'Time unavailable');
          return session.pickupGroups.map((group, index) => {
            const location = group.location;
            const venue = typeof session.product.address === 'string' ? session.product.address : '';
            return (
              <tbody key={JSON.stringify([session.sessionId, group.key])}>
                {!index && (
                  <tr className="guest-manifest-location">
                    <th colSpan={7} scope="rowgroup">
                      <div className="fc-session">
                        <div>
                          {time} · {session.product.productName || 'Experience'}
                          <small>{session.variant.name}</small>
                        </div>
                        <div>
                          {guests}
                          {session.capacity ? ' of ' + session.capacity : ''} {(session.capacity || guests) === 1 ? 'guest' : 'guests'} · {checked} checked in
                          <progress value={checked} max={guests || 1} aria-label="Guests checked in" />
                        </div>
                      </div>
                    </th>
                  </tr>
                )}
                <tr className="guest-manifest-location">
                  <th colSpan={7} scope="rowgroup">
                    {location.kind === 'pickup'
                      ? location.address
                        ? 'Pickup · ' + location.address
                        : 'Pickup address unavailable'
                      : location.address
                        ? 'Meet at venue · ' + location.address
                        : venue
                          ? 'Product address · ' + venue
                          : 'Meeting point not provided'}
                    {location.postalCode && ' · PIN ' + location.postalCode}
                  </th>
                </tr>
                {group.bookings.map((row) => (
                  <tr key={row.bookingCode}>
                    <td data-label="Lead guest">
                      {row.leadTravellerName || '—'}
                      <small className="fc-code">{row.publicCode || row.bookingCode}</small>
                      {row.publicCode && <small>Ref. {row.bookingCode}</small>}
                    </td>
                    <td data-label="Phone">
                      <Phone number={row.leadPhone} />
                    </td>
                    <td data-label="Guests" className="fc-num">
                      {row.pax}
                      <small>{row.ticketMix}</small>
                    </td>
                    <td data-label="Pickup contact">
                      {row.pickup?.landmark && <div>{row.pickup.landmark}</div>}
                      {row.pickup?.phone && <Phone number={row.pickup.phone} />}
                      {!row.pickup?.landmark &&
                        !row.pickup?.phone &&
                        (location.kind === 'pickup' ? 'Unavailable' : '—')}
                    </td>
                    <td data-label="PNR">{row.pnrReference || '—'}</td>
                    <td data-label="Voucher">
                      <span
                        className={
                          'fc-tag ' +
                          (row.voucherStatus === 'READY' ? 'ok' : row.voucherStatus === 'FAILED' ? 'bad' : 'wait')
                        }
                      >
                        {row.voucherStatus === 'READY'
                          ? 'Ready'
                          : row.voucherStatus === 'FAILED'
                            ? 'Failed'
                            : row.voucherStatus === 'NOT_REQUESTED'
                              ? 'Not requested'
                              : 'Processing'}
                      </span>
                    </td>
                    <td data-label="Check-in">
                      {row.checkInStatus === 'REDEEMED' ? (
                        <span className="fc-tag ok">Checked in</span>
                      ) : (
                        <span className="fc-tag info">Not checked in</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            );
          });
        })}
      </table>
    </div>
  );
}
