import { useState } from 'react';
import { api } from '../api';

type Delivery = { publishedAt: string; downloadedAt: string | null };
type Preview = { partnerName: string | null; reason: string | null; latest: Delivery | null };

export default function AdminPartnerVoucher({ bookingId, onDeliveryChanged, unpublished = false }: {
  bookingId: string; onDeliveryChanged: () => Promise<void>; unpublished?: boolean;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [requestId, setRequestId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = `/admin/bookings/${encodeURIComponent(bookingId)}/partner-voucher`;

  async function previewDelivery() {
    setBusy(true);
    setError('');
    try {
      setPreview(await api.request<Preview>(path));
      setRequestId(crypto.randomUUID());
      if (preview) await onDeliveryChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not check partner delivery.');
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (busy || !requestId || !preview || preview.reason) return;
    setBusy(true);
    setError('');
    try {
      const latest = await api.request<Delivery>(path, { method: 'POST', body: JSON.stringify({ requestId }) });
      setPreview({ ...preview, latest });
      setRequestId('');
      await onDeliveryChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not publish the voucher.');
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Partner voucher delivery">
    <div className="row-actions">
      <button className="btn" type="button" onClick={() => void previewDelivery()} disabled={busy}>
        {preview ? 'Refresh voucher delivery' : unpublished ? 'Send voucher' : 'Resend voucher'}
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
    {preview && <>
      <h4>{preview.partnerName ? `Voucher delivery to ${preview.partnerName}` : 'Voucher delivery'}</h4>
      {preview.reason && <p>{preview.reason}</p>}
      {preview.latest && <p role="status">{preview.latest.downloadedAt
        ? `Partner downloaded the voucher on ${new Date(preview.latest.downloadedAt).toLocaleString()}.`
        : 'Published to the partner feed. Waiting for the partner to download the voucher.'}</p>}
      {!preview.reason && requestId && <button className="btn primary" type="button" onClick={() => void publish()} disabled={busy}>
        {busy ? 'Publishing…' : 'Send to partner feed'}
      </button>}
    </>}
  </section>;
}
