import { useEffect, useState } from 'react';
import { notifyReviewModeration } from '../useReviewRevision';
import { api } from '../api';
import { ErrorBox, Loading, Panel } from '../components/Ui';
import { GuestExtras, ReviewLink, type Feedback, type PrivateLink } from './GuestFeedback';

type Row = Feedback & {
  id: string; title?: string; reportReason?: string; moderationNote?: string; status: string;
  tenant: { name: string }; product: { productCode: string; currentRevision?: { productName: string } };
  booking?: { bookingCode: string };
};
const filters = { PENDING: 'Pending', REPORTED: 'Reported', PUBLISHED: 'Published', HIDDEN: 'Hidden' };
const root = '/admin/guest-reviews';

export default function AdminGuestReviews() {
  const [filter, setFilter] = useState('PENDING');
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<Row[]>();
  const [code, setCode] = useState('');
  const [link, setLink] = useState<PrivateLink>();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setRows(undefined); setError('');
    api.request<Row[]>(root + '?filter=' + filter + '&offset=' + offset)
      .then(list => { if (active) setRows(list); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [filter, offset, reload]);

  async function decide(id: string, status: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api.request(root + '/' + id, { method: 'PATCH', body: JSON.stringify({ status, reason: reasons[id] }) });
      notifyReviewModeration();
      setNotice(status === 'PUBLISHED' ? 'Review approved.' : 'Review hidden.');
      setReasons(previous => ({ ...previous, [id]: '' }));
      setReload(value => value + 1);
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  async function getLink() {
    setBusy(true); setError(''); setNotice(''); setLink(undefined);
    try { setLink(await api.request<PrivateLink>(root + '/link/' + encodeURIComponent(code.trim()), { method: 'POST' })); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  return <div className="gr-admin">
    <h2>Guest reviews</h2>
    <p>Check for personal details, inappropriate content and photo permissions. Only approved booking reviews appear on customer pages.</p>
    <details onToggle={event => { if (!event.currentTarget.open) setLink(undefined); }}><summary>Private invitation for a completed booking</summary>
      <form onSubmit={e => { e.preventDefault(); void getLink(); }}>
        <label>Booking code<input required value={code} disabled={busy} onChange={e => { setCode(e.target.value); setLink(undefined); }} /></label>
        <button className="btn" disabled={busy || !code.trim()}>Show private QR code</button>
      </form>
      {link && <ReviewLink link={link} />}
    </details>
    <div className="gr-tabs">{Object.entries(filters).map(([key, label]) =>
      <button className="btn" key={key} disabled={busy} aria-pressed={key === filter}
        onClick={() => { setFilter(key); setOffset(0); setNotice(''); }}>{label}</button>)}</div>
    {error && <ErrorBox error={error} />}
    {notice && <p role="status">{notice}</p>}
    {!rows && !error && <Loading />}
    {rows && !rows.length && <p>No {filter.toLowerCase()} reviews here.</p>}
    {rows?.map(item => <Panel key={item.id} title={item.product.currentRevision?.productName || item.product.productCode}>
      <div className="gr-comment">
        <strong>{item.tenant.name}</strong> · {item.booking?.bookingCode || 'Imported'} · {item.status}
        <p>{item.reviewerName || 'Guest'} · {item.rating}/5 · {new Date(item.reviewedAt).toLocaleDateString('en-IN')}</p>
        {item.title && <strong>{item.title}</strong>}<p>{item.comment}</p>
        <GuestExtras item={item} />
        {item.vendorReply && <blockquote>Host reply · {item.vendorReply}</blockquote>}
        {item.reportReason && <p role="alert">Vendor report · {item.reportReason}</p>}
        {item.moderationNote && <p>Last decision · {item.moderationNote}</p>}
        <label>Reason for decision<input maxLength={400} value={reasons[item.id] || ''}
          onChange={e => setReasons({ ...reasons, [item.id]: e.target.value })} /></label>
        <div className="gr-tabs">{(item.status !== 'PUBLISHED' || item.reportReason) &&
          <button className="btn primary" disabled={!reasons[item.id]?.trim() || busy} onClick={() => decide(item.id, 'PUBLISHED')}>
            {item.status === 'PUBLISHED' ? 'Keep published' : 'Approve'}</button>}
          {item.status !== 'HIDDEN' && <button className="btn" disabled={!reasons[item.id]?.trim() || busy} onClick={() => decide(item.id, 'HIDDEN')}>Hide review</button>}
        </div>
      </div>
    </Panel>)}
    <div className="gr-tabs">{offset > 0 && <button className="btn" onClick={() => setOffset(offset - 20)}>Previous</button>}
      {rows?.length === 20 && <button className="btn" onClick={() => setOffset(offset + 20)}>Next</button>}</div>
  </div>;
}
