import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { ErrorBox, Loading } from '../components/Ui';

export type CatalogueReviewTarget =
  { categoryId: string; subcategoryId?: string; name: string }
  | { kind: 'destination' | 'language'; key: string; name: string };
type ReferenceRevision = {
  productId: string; revisionId: string; productName: string; productCode: string; version: number; status: string; canOpen: boolean;
};
type Usage = {
  name: string; active: boolean; parentActive?: boolean; used: boolean;
  counts: { drafts: number; published: number; historical: number; vendors: number };
  revisions?: ReferenceRevision[];
};

export default function AdminTaxonomyReview({ target, canManage, canOpenProducts, onClose, onSaved }: {
  target: CatalogueReviewTarget; canManage: boolean; canOpenProducts: boolean; onClose: () => void; onSaved: (active: boolean) => void;
}) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [usage, setUsage] = useState<Usage>();
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [reason, setReason] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const reference = 'kind' in target;
  const base = reference ? '/product-entry/availability/' + target.kind : '/admin/catalogue/taxonomy/' + encodeURIComponent(target.categoryId);
  const subcategoryId = reference ? undefined : target.subcategoryId;
  const params = reference ? '?key=' + encodeURIComponent(target.key)
    : subcategoryId ? '?subcategoryId=' + encodeURIComponent(subcategoryId) : '';
  const showVendors = reference ? target.kind === 'destination' : !subcategoryId;
  useEffect(() => {
    const current = dialog.current;
    if (current && !current.open) current.showModal();
    return () => { if (current?.open) current.close(); };
  }, []);
  useEffect(() => {
    let current = true;
    setUsage(undefined);
    setLoadError('');
    void api.request<Usage>(base + '/usage' + params)
      .then(result => { if (current) setUsage(result); })
      .catch(error => { if (current) setLoadError((error as Error).message); });
    return () => { current = false; };
  }, [base, params, attempt]);

  const parentRetired = Boolean(subcategoryId && usage?.parentActive === false);
  const mayChange = usage && canManage && (usage.active ? !usage.used : !parentRetired);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !usage || !mayChange || reason.trim().length < 5) return;
    setBusy(true);
    setSaveError('');
    try {
      const result = await api.request<{ active: boolean }>(base + '/status', {
        method: 'PATCH',
        body: JSON.stringify({ active: !usage.active, ...(reference ? { key: target.key } : { subcategoryId }), reason: reason.trim() }),
      });
      onSaved(result.active);
    } catch (error) {
      setSaveError((error as Error).message);
      if (error instanceof ApiError && error.status === 409) setAttempt(value => value + 1);
    } finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="queue-credit-drawer" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="panel-head"><h3 id={title}>{target.name} usage</h3>
      <button type="button" className="btn small" onClick={onClose} disabled={busy}>Close review</button></div>
    {saveError && <ErrorBox error={saveError} />}
    {loadError ? <><ErrorBox error={loadError} />
      <button type="button" className="btn small" onClick={() => setAttempt(value => value + 1)}>Retry usage check</button>
    </> : !usage ? <Loading text="Checking catalogue usage…" /> : <>
      <dl className="queue-review-details">
        <div><dt>Draft and in-review revisions</dt><dd>{usage.counts.drafts}</dd></div>
        <div><dt>Published revisions</dt><dd>{usage.counts.published}</dd></div>
        <div><dt>Historical revisions</dt><dd>{usage.counts.historical}</dd></div>
        {showVendors && <div><dt>Vendor profiles</dt><dd>{usage.counts.vendors}</dd></div>}
      </dl>
      {usage.revisions && usage.revisions.length > 0 && <section aria-labelledby={title + '-revisions'}>
        <h4 id={title + '-revisions'}>Matching revisions</h4>
        {usage.revisions.length < usage.counts.drafts + usage.counts.published + usage.counts.historical &&
          <p className="muted">Showing {usage.revisions.length} matching revisions.</p>}
        <ul>{usage.revisions.map(row => <li key={row.revisionId}>
          {canOpenProducts && row.canOpen
            ? <a href={import.meta.env.BASE_URL + 'admin/products?' + new URLSearchParams({ productId: row.productId, revisionId: row.revisionId })}>
              {row.productName} · Revision {row.version}
            </a>
            : <span>{row.productName} · Revision {row.version}</span>}
          <small className="muted"> · {row.productCode} · {row.status.toLowerCase().replaceAll('_', ' ')}</small>
        </li>)}</ul>
      </section>}
      {usage.active ? <p>{usage.used ? 'This entry is in use. Retirement is unavailable.' : 'This entry can be retired.'}</p>
        : <p>{parentRetired ? 'Restore the parent category first.' : 'This entry is retired.'}</p>}
      {mayChange && <form onSubmit={event => void save(event)}>
        <label className="field"><span>{usage.active ? 'Reason for retirement' : 'Reason for restoration'}</span>
          <textarea required minLength={5} maxLength={500} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />
        </label>
        <button type="submit" className="btn primary" disabled={busy || reason.trim().length < 5}>
          {usage.active ? 'Retire entry' : 'Restore entry'}
        </button>
      </form>}
    </>}
  </dialog>;
}
