import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading } from '../components/Ui';

type VendorRequest = {
  id: string;
  code: string;
  subject: string;
  status: string;
  messages: { id: string; authorName: string; fromStaff: boolean; body: string; createdAt: string }[];
};

const timestamp = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export default function AdminFeedVendorRequest({ sourceEventId, canOpenSupport, onClose }: {
  sourceEventId: string; canOpenSupport: boolean; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [request, setRequest] = useState<VendorRequest>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setLoading(true);
    api.request<VendorRequest>('/admin/distribution/feed-errors/' + encodeURIComponent(sourceEventId) + '/vendor-request', {
      signal: controller.signal,
    }).then(data => {
      if (!controller.signal.aborted) setRequest(data);
    }).catch(cause => {
      if (!controller.signal.aborted) setError((cause as Error).message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [sourceEventId, refresh]);

  return <dialog ref={dialog} className="admin-support-drawer" aria-labelledby="feed-vendor-request-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="modal-head">
      <div>
        <h3 id="feed-vendor-request-title">Vendor request{request && ' ' + request.code}</h3>
        {request && <p className="muted">{request.subject}</p>}
      </div>
      <button type="button" className="btn small" onClick={onClose}>Close</button>
    </div>
    {error && <ErrorBox error={error} />}
    {!request && loading && <Loading text="Loading vendor request…" />}
    {(request || error) && <div className="status-actions">
      {request && <Badge value={request.status} />}
      <button type="button" className="btn small" disabled={loading} onClick={() => setRefresh(value => value + 1)}>
        {loading ? 'Refreshing…' : 'Refresh conversation'}
      </button>
      {request && canOpenSupport && <a className="btn small" href={import.meta.env.BASE_URL + 'admin/support?' +
        new URLSearchParams({ ticketId: request.id })}>Open Support case</a>}
    </div>}
    {request?.messages.map(message => <article className="overview-card" key={message.id}>
      <strong>{message.authorName}</strong>
      <p className="muted">{message.fromStaff ? 'Voya staff' : 'Vendor'} · <time dateTime={message.createdAt}>
        {timestamp.format(new Date(message.createdAt))} IST
      </time></p>
      <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{message.body}</p>
    </article>)}
  </dialog>;
}
