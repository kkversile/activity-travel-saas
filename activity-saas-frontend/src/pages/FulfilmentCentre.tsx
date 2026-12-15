import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from '../components/Ui';
import RedeemVoucher from '../components/RedeemVoucher';
import { SharedDatePicker } from '../components/SharedDatePicker';
import DayGuestList, { GuestActions, type GuestManifest } from './DayGuestList';
import {
  FulfilmentDrawer,
  type FulfilmentRow,
  bookingLabel,
  dateLabel,
  label,
  Status,
  stateOf,
} from './FulfilmentDrawer';

const serviceDay = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const filters = {
  ALL: 'All',
  EVIDENCE: 'Needs evidence',
  PROCESSING: 'Voucher processing',
  FAILED: 'Voucher failed',
  READY: 'Voucher ready',
  TODAY: 'Today',
  REVIEW: 'Needs review',
};
type Queue = keyof typeof filters;
type Page = { items: FulfilmentRow[]; counts: Record<Queue, number>; take: number };

export default function FulfilmentCentre({ canManage = true }: { canManage?: boolean }) {
  const params = new URLSearchParams(window.location.search);
  const initial = params.get('serviceDate') || '';
  const [date, setDate] = useState(() =>
    /^\d{4}-\d{2}-\d{2}$/.test(initial) && Number.isFinite(Date.parse(initial)) ? initial : serviceDay(),
  );
  const [session, setSession] = useState(params.get('sessionId'));
  const guestQuery = 'serviceDate=' + date + (session ? '&sessionId=' + encodeURIComponent(session) : '');
  const [manifest, setManifest] = useState<GuestManifest>();
  const [queue, setQueue] = useState<Queue>('ALL');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const requestKey = new URLSearchParams({ page: String(page), queue, q: query }).toString();
  const [result, setResult] = useState<Page & { requestKey: string }>();
  const [selected, setSelected] = useState<FulfilmentRow>();
  const [error, setError] = useState('');
  const [guestError, setGuestError] = useState('');
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const refresh = () => setRevision((n) => n + 1);

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, query]);
  useEffect(() => {
    if (!canManage) return;
    let active = true;
    setManifest(undefined);
    setGuestError('');
    api
      .request<GuestManifest>('/vendor/manifest?' + guestQuery)
      .then((data) => {
        if (active) setManifest(data);
      })
      .catch((e) => {
        if (active) setGuestError(e.message);
      });
    return () => {
      active = false;
    };
  }, [guestQuery, revision, canManage]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api
      .request<Page>('/vendor/fulfilment?' + requestKey)
      .then((data) => {
        if (!active) return;
        const last = Math.max(1, Math.ceil(data.counts[queue] / data.take));
        if (page > last) setPage(last);
        else setResult({ ...data, requestKey });
      })
      .catch((e) => {
        if (active) {
          setError(e.message);
          setResult(undefined);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [requestKey, queue, page, revision]);
  useEffect(() => {
    const timer = window.setInterval(
      () => {
        if (!document.hidden) refresh();
      },
      result?.counts.PROCESSING ? 8000 : 60000,
    );
    return () => window.clearInterval(timer);
  }, [result?.counts.PROCESSING]);

  const guests = manifest?.sessions.flatMap((session) => session.pickupGroups.flatMap((group) => group.bookings));
  const totalGuests = guests?.reduce((n, row) => n + row.pax, 0);
  const counts = result?.counts;
  const pages = Math.max(1, Math.ceil((counts?.[queue] || 0) / (result?.take || 20)));
  function filter(key: Queue) {
    setQueue(key);
    setPage(1);
  }
  return (
    <div className="fc-page">
      <header className="fc-head">
        <div>
          <h1>Fulfilment Centre</h1>
          <p>Manage guest lists, supplier tickets and vouchers.</p>
        </div>
        {canManage && <RedeemVoucher primary onRedeemed={refresh} />}
      </header>
      <div className="fc-metrics">
        <button onClick={() => filter('EVIDENCE')}>
          Needs evidence<strong>{counts?.EVIDENCE ?? '—'}</strong>
          <small>{query ? 'Matching bookings' : 'All service dates'}</small>
        </button>
        <button onClick={() => filter('READY')}>
          Voucher ready<strong>{counts?.READY ?? '—'}</strong>
          <small>{query ? 'Matching bookings' : 'All service dates'}</small>
        </button>
        {canManage && (
          <div>
            Bookings on guest list<strong>{guests?.length ?? '—'}</strong>
            <small>
              {dateLabel(date)} · {totalGuests ?? '—'} {totalGuests === 1 ? 'guest' : 'guests'}
            </small>
          </div>
        )}
      </div>
      {canManage && (
        <section className="fc-panel" aria-label="Daily guest list">
          <div className="fc-tools">
            <h2>Guest list</h2>
            {session && (
              <button className="btn small" onClick={() => setSession(null)}>
                All departures
              </button>
            )}
            <SharedDatePicker
              value={date}
              onChange={(value) => {
                setSession(null);
                setDate(value || serviceDay());
              }}
              ariaLabel="Service date"
              placeholder="Service date"
              clearable={false}
            />
            <GuestActions key={guestQuery} query={guestQuery} csv />
          </div>
          {guestError ? (
            <ErrorBox error={guestError} />
          ) : manifest ? (
            <DayGuestList manifest={manifest} />
          ) : (
            <Loading text="Loading guest list…" />
          )}
        </section>
      )}
      <section className="fc-panel" aria-label="Booking fulfilment">
        <div className="fc-tools">
          <h2>Bookings</h2>
          <input
            type="search"
            maxLength={150}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search fulfilment bookings"
            placeholder="Search ID, reference, guest or product"
          />
        </div>
        <div className="fc-tabs" role="group" aria-label="Filter bookings">
          {(Object.keys(filters) as Queue[]).map((key) =>
            key === 'REVIEW' && !counts?.REVIEW && queue !== key ? null : (
              <button key={key} aria-pressed={queue === key} onClick={() => filter(key)}>
                {filters[key]} <b>{counts?.[key] ?? '—'}</b>
              </button>
            ),
          )}
        </div>
        {error && <ErrorBox error={error} />}
        {!error && result?.requestKey !== requestKey && <Loading />}
        {result?.requestKey === requestKey && (
          <>
            <div className="table-wrap" aria-busy={loading}>
              <table className="fc-table fc-queue">
                <thead>
                  <tr>
                    {['Booking', 'Product · lead guest', 'Service', 'Mode', 'Status', 'Voucher'].map((title) => (
                      <th scope="col" key={title}>
                        {title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((row) => (
                    <tr
                      key={row.bookingId}
                      onClick={(event) => {
                        trigger.current = event.currentTarget.querySelector('button');
                        setSelected(row);
                      }}
                    >
                      <td data-label="Booking">
                        <button className="fc-code" aria-haspopup="dialog">
                          {bookingLabel(row)}
                        </button>
                        {row.publicCode && <small>Ref. {row.bookingCode}</small>}
                      </td>
                      <td data-label="Product · lead guest">
                        {row.booking.snapshot?.productSnapshot?.productName || 'Experience'}
                        <small>
                          {row.booking.leadName} · {row.booking.pax} {row.booking.pax === 1 ? 'guest' : 'guests'}
                        </small>
                      </td>
                      <td data-label="Service">
                        {dateLabel(row.booking.openValidFrom || row.booking.serviceDate)}
                        <small>
                          {row.booking.openValidFrom
                            ? 'to ' + dateLabel(row.booking.openValidTo)
                            : row.booking.snapshot?.sessionSnapshot?.localStartTime}
                        </small>
                      </td>
                      <td data-label="Mode">{label(row.mode)}</td>
                      <td data-label="Status">
                        <Status value={row.booking.status} />
                      </td>
                      <td data-label="Voucher">
                        <Status value={stateOf(row)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!result.items.length && <p className="empty">No matching bookings.</p>}
            </div>
            <footer className="fc-tools">
              <small aria-live="polite">
                Page {page} of {pages} · {counts?.[queue]} {counts?.[queue] === 1 ? 'result' : 'results'}
              </small>
              <button className="btn small" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              <button className="btn small" disabled={loading || page >= pages} onClick={() => setPage(page + 1)}>
                Next
              </button>
            </footer>
          </>
        )}
      </section>
      {selected && (
        <FulfilmentDrawer
          key={selected.bookingId}
          initial={selected}
          canManage={canManage}
          refresh={refresh}
          close={() => {
            setSelected(undefined);
            trigger.current?.focus();
          }}
        />
      )}
    </div>
  );
}
