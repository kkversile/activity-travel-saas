import { useEffect, useState } from 'react';
import { api } from '../api';
import './teamSettings.css';

type List = {
  serviceDate: string;
  bookings: Array<{
    bookingCode: string;
    customerName: string;
    pax: number;
    status: string;
    outlet?: { name: string };
    product: { currentRevision?: { productName: string } };
    session?: { localStartTime: string };
  }>;
};
type Voucher = {
  bookingId: string;
  publicCode?: string;
  bookingCode: string;
  guestName: string;
  productName: string;
  redeemed: boolean;
  requiresVoucherCode?: boolean;
  ticketMix?: string;
  localStartTime?: string;
  status: string;
};
export function CheckInDesk({ logout, readOnly, change }: { logout: () => void; readOnly: boolean; change: () => void }) {
  const [data, setData] = useState<List>();
  const [code, setCode] = useState('');
  const [proof, setProof] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [match, setMatch] = useState<Voucher>();
  async function load() {
    try {
      setData(await api.request<List>('/vendor/manifest/today'));
    } catch (e) {
      setError((e as Error).message);
      setData(undefined);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  async function submit() {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!match) {
        setProof('');
        setMatch(await api.request<Voucher>('/vendor/fulfilment/voucher-lookup/' + encodeURIComponent(code.trim())));
      } else {
        await api.request('/vendor/manifest/bookings/' + match.bookingId + '/check-in', { method: 'POST', body: JSON.stringify({ voucherCode: (match.requiresVoucherCode ? proof : code).trim() }) });
        setNotice('Checked in · ' + (match.publicCode || match.bookingCode));
        setMatch(undefined);
        setCode('');
        await load();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="vendor-theme-scope ts-desk ts-page">
      <header className="ts-actions">
        <h1>Today’s guest list</h1>
        <button className="btn" onClick={change}>
          Change password
        </button>
        <button className="btn" onClick={logout}>
          Sign out
        </button>
      </header>
      <p>{data?.serviceDate} · IST · Assigned outlets only</p>
      {error && <div role="alert">{error}</div>}
      {notice && <div role="status">{notice}</div>}
      <form
        className="ts-box"
        onSubmit={(e) => {
          e.preventDefault();
          if (!match) void submit();
        }}
      >
        <label>
          Voucher code or booking ID
          <input
            required
            value={code}
            disabled={busy}
            onChange={(e) => {
              setCode(e.target.value);
              setMatch(undefined);
            }}
          />
        </label>
        {!match ? (
          <button className="btn primary" disabled={busy || !code.trim()}>
            Find voucher
          </button>
        ) : (
          <>
            <p>
              {match.guestName} · {match.publicCode || match.bookingCode} · {[match.productName, match.ticketMix, match.localStartTime].filter(Boolean).join(' · ')}
            </p>
            {match.requiresVoucherCode && !match.redeemed && match.status === 'CONFIRMED' && (
              <label>Guest’s current voucher code
                <input value={proof} disabled={busy || readOnly} onChange={e => setProof(e.target.value)} />
              </label>
            )}
            {match.redeemed || match.status !== 'CONFIRMED' ? (
              <strong>{match.redeemed ? 'Already checked in' : match.status}</strong>
            ) : (
              <button type="button" className="btn primary" disabled={busy || readOnly || (match.requiresVoucherCode && !proof.trim())} onClick={() => void submit()}>
                Confirm check-in
              </button>
            )}
          </>
        )}
      </form>
      <button
        className="btn"
        onClick={() => {
          setError('');
          void load();
        }}
      >
        Refresh guest list
      </button>
      {data && !data.bookings.length && <p>No confirmed visits today.</p>}
      {data?.bookings.map((b) => (
        <article className="ts-box" key={b.bookingCode}>
          <b>
            {b.session?.localStartTime} · {b.customerName} · {b.pax} guests
          </b>
          <p>
            {b.product.currentRevision?.productName} · {b.outlet?.name} · {b.bookingCode} · {b.status}
          </p>
        </article>
      ))}
    </main>
  );
}
