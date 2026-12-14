import { useEffect, useState } from 'react';
import { api } from '../api';

const identityLabels: Record<string, string> = {
  pan: 'PAN', gstin: 'GSTIN', gstStatus: 'GST registration', gstDeclaration: 'GST declaration', entityType: 'Business type',
};

type Request = { id: string; data: Record<string, string> };

export default function AdminProfileChange({ tenantId, onReviewed }: { tenantId: string; onReviewed: () => void }) {
  const [request, setRequest] = useState<Request | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const path = '/admin/vendors/' + tenantId + '/profile-changes';
  useEffect(() => {
    void api.request<{ request: Request | null }>(path)
      .then(result => setRequest(result.request))
      .catch(e => setError(e.message));
  }, [path]);

  async function review(decision: 'APPROVED' | 'REJECTED') {
    if (!request) return;
    setBusy(true);
    setError('');
    try {
      await api.request(path + '/' + request.id + '/review', { method: 'POST', body: JSON.stringify({ decision, reason }) });
      setRequest(null);
      onReviewed();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }

  return <>
    {error && <div role="alert" className="alert error">{error}</div>}
    {request && <section>
      <h4>Business details awaiting verification</h4>
      {Object.keys(request.data).some(key => identityLabels[key]) && <p>Check the proposed identity against the supporting documents before approving.
        {request.data.gstStatus === 'NOT_REGISTERED' && ' Approval will remove the current GSTIN.'}</p>}
      <dl className="admin-agreement-fields">
        {Object.entries(request.data).map(([key, value]) =>
          <div key={key}><dt>{identityLabels[key] || key.replace(/[A-Z]/g, letter => ' ' + letter.toLowerCase())}</dt><dd>{value || '—'}</dd></div>)}
      </dl>
      <label className="field">Reason for rejection<input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></label>
      <button className="btn primary small" disabled={busy} onClick={() => void review('APPROVED')}>Approve business changes</button>
      <button className="btn small" disabled={busy || !reason.trim()} onClick={() => void review('REJECTED')}>Reject business changes</button>
    </section>}
  </>;
}
