import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from './Ui';

type RecordResponse = {
  record: {
    effectiveFrom: string | null;
    renewalDate: string | null;
    autoRenews: boolean | null;
    rateParity: string | null;
    vendorCancellation: string | null;
    fileAsset: { originalName: string; archivedAt: string | null } | null;
  } | null;
};

export default function AdminVendorAgreement({ vendorId }: { vendorId: string }) {
  const [open, setOpen] = useState(false);
  return <details className="advanced-details" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Signed agreement and terms</summary>
    {open && <AgreementForm vendorId={vendorId} />}
  </details>;
}

function AgreementForm({ vendorId }: { vendorId: string }) {
  const path = '/admin/vendors/' + encodeURIComponent(vendorId) + '/agreement';
  const [data, setData] = useState<RecordResponse>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    api.request<RecordResponse>(path).then(result => { if (active) setData(result); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [path]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const body = new FormData(event.currentTarget);
    const form = event.currentTarget;
    for (const key of ['effectiveFrom', 'renewalDate', 'autoRenews']) {
      if (!body.get(key)) body.delete(key);
    }
    const file = body.get('file');
    if (file instanceof File && !file.size) body.delete('file');
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      setData(await api.request<RecordResponse>(path, { method: 'PUT', body }));
      const uploaded = form.elements.namedItem('file');
      if (uploaded instanceof HTMLInputElement) uploaded.value = '';
      setSaved(true);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!data) return error ? <ErrorBox error={error} /> : <Loading text="Loading agreement…" />;
  const record = data.record;
  const pdf = record?.fileAsset && !record.fileAsset.archivedAt ? record.fileAsset.originalName : null;
  return <form onSubmit={save}>
    <p className="muted">Use the dates and wording in the signed vendor agreement. The vendor can download the PDF you upload here.</p>
    {error && <ErrorBox error={error} />}
    {saved && <p role="status">Agreement record saved.</p>}
    <div className="form-grid three">
      <label className="field"><span>Effective date</span><input type="date" name="effectiveFrom" defaultValue={record?.effectiveFrom?.slice(0, 10) ?? ''} /></label>
      <label className="field"><span>Renewal date</span><input type="date" name="renewalDate" defaultValue={record?.renewalDate?.slice(0, 10) ?? ''} /></label>
      <label className="field"><span>Renewal type</span><select name="autoRenews" defaultValue={record?.autoRenews == null ? '' : String(record.autoRenews)}>
        <option value="">Not recorded</option><option value="true">Automatic</option><option value="false">Manual</option>
      </select></label>
    </div>
    <label className="field"><span>Rate parity terms</span><textarea name="rateParity" rows={2} maxLength={500} defaultValue={record?.rateParity ?? ''} /></label>
    <label className="field"><span>Vendor cancellation terms</span><textarea name="vendorCancellation" rows={2} maxLength={500} defaultValue={record?.vendorCancellation ?? ''} /></label>
    <label className="field"><span>{pdf ? 'Replace signed agreement PDF' : 'Signed agreement PDF'}</span>
      <input type="file" name="file" accept="application/pdf,.pdf" />
      {pdf && <small>On file · {pdf}</small>}
    </label>
    <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save agreement record'}</button>
  </form>;
}
