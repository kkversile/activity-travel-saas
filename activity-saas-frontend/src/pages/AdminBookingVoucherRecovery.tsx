import { useState } from 'react';
import { api, type VoucherGenerationStatus } from '../api';
import { ErrorBox } from '../components/Ui';

export default function AdminBookingVoucherRecovery({ bookingId, status, canRetry, onQueued, onRefresh }: {
  bookingId: string; status: VoucherGenerationStatus | null | undefined; canRetry: boolean;
  onQueued: (status: VoucherGenerationStatus) => void; onRefresh: () => Promise<void>;
}) {
  const [retried, setRetried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!status || status === 'NOT_REQUESTED' || (status === 'SUCCEEDED' && !retried)) return null;

  async function check(retry: boolean) {
    setBusy(true);
    setError('');
    try {
      if (retry) {
        const path = `/admin/fulfilment/${encodeURIComponent(bookingId)}/voucher/retry-failed`;
        const result = await api.request<{ generationStatus: VoucherGenerationStatus }>(path, { method: 'POST' });
        setRetried(true);
        onQueued(result.generationStatus);
      }
      await onRefresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not retry voucher generation.');
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Voucher generation">
    <h4>Voucher generation</h4>
    {status !== 'FAILED' && <p role="status">{status === 'SUCCEEDED' ? 'Voucher ready.'
      : status === 'PROCESSING' ? 'Generating the voucher.' : 'Voucher generation queued.'}</p>}
    {error && <ErrorBox error={error} />}
    <div className="row-actions">
      {status === 'FAILED' && canRetry && <button type="button" className="btn small" disabled={busy}
        onClick={() => void check(true)}>Retry voucher generation</button>}
      {status !== 'SUCCEEDED' && <button type="button" className="btn small" disabled={busy}
        onClick={() => void check(false)}>Refresh voucher status</button>}
    </div>
  </section>;
}
