import { useEffect, useState } from 'react';
import { API_BASE, api } from '../api';
import { ErrorBox, Loading } from './Ui';

const checklist = {
  CONTENT: 'Title, category and description are accurate',
  IMAGES: 'Cover and gallery photos are suitable',
  RATE_AND_STOCK: 'Rates, inventory and cutoff work',
  VENUE_AND_TRANSFERS: 'Venue or transfer details are clear',
  POLICIES_AND_VOUCHER: 'Policies and voucher instructions are complete',
};
const labels: Record<string, string> = {
  productName: 'Title', shortDescription: 'Summary', description: 'Description', highlights: 'Highlights',
  category: 'Category', subCategory: 'Sub-category', cityName: 'Location', included: 'Included',
  notIncluded: 'Excluded', voucherInstructions: 'Voucher instructions', addOns: 'Paid add-ons', variants: 'Rate plans', media: 'Photos',
};
type Value = string | string[] | Array<Record<string, any>> | null;
type Review = { productId: string; vendorName: string; revision: Record<string, Value>; previous?: Record<string, Value> | null };
const normalize = (key: string, value: Value) => {
  if (key === 'media' && Array.isArray(value)) return (value as Array<Record<string, any>>).map(item => item.publicUrl || item.url || item.fileAssetId).join('\n');
  if (key === 'addOns' && Array.isArray(value)) return (value as Array<Record<string, any>>).map(item => item.name + ' · ' + item.price).join('\n');
  if (key === 'variants' && Array.isArray(value)) return (value as Array<Record<string, any>>).map(item => {
    const logistics = item.sourcePayload?.editorLogistics;
    return [item.name, item.durationMinutes != null ? item.durationMinutes + ' minutes' : null,
      item.pickupIncluded ? item.pickupInput || 'Transfers included' : logistics?.venue].filter(Boolean).join(' · ');
  }).join('\n');
  return Array.isArray(value) ? value.join('\n') : value || '';
};

export default function ProductQcReview({ id, name, onClose, onDecided }: { id: string; name: string; onClose: () => void; onDecided: () => void }) {
  const [review, setReview] = useState<Review>();
  const [checked, setChecked] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [changedOnly, setChangedOnly] = useState(true);
  useEffect(() => {
    let active = true;
    setError('');
    api.request<Review>('/admin/work-queue/product/' + id).then(value => { if (active) setReview(value); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [id, attempt]);
  async function decide(decision: 'publish' | 'request-changes' | 'reject') {
    setError('');
    if (decision !== 'publish' && reason.trim().length < 5) { setError('Enter feedback for the vendor before sending a decision.'); return; }
    setBusy(true);
    try {
      await api.request('/admin/work-queue/product/' + id + '/decision', {
        method: 'POST', body: JSON.stringify({ decision, checklist: checked, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
      });
      window.dispatchEvent(new Event('voya:approvals-changed'));
      onDecided();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const rows = review ? Object.entries(labels).map(([key, label]) => ({ label, current: normalize(key, review.revision[key]), before: normalize(key, review.previous?.[key] ?? null) })).filter(row => !review.previous || !changedOnly || row.current !== row.before) : [];
  return <div className="modal-backdrop admin-onboarding-backdrop">
    <section className="modal-card product-qc-review" role="dialog" aria-modal="true" aria-labelledby="product-qc-title">
      <div className="panel-head"><div><h2 id="product-qc-title">{name}</h2><p>{review?.vendorName} · {review?.previous ? 'Revision review' : 'New product review'}</p></div>
        <button type="button" className="btn small" autoFocus onClick={onClose} disabled={busy}>Close review</button></div>
      {error && <ErrorBox error={error} />}
      {!review && error && <button type="button" className="btn" onClick={() => setAttempt(value => value + 1)}>Retry review</button>}
      {!review && !error && <Loading text="Loading product review…" />}
      {review && <div className="product-qc-body">
        <div><h3>{review.previous ? 'What changed' : 'Submitted listing'}</h3>
          {review.previous && <label className="wizard-check"><input type="checkbox" checked={changedOnly} onChange={event => setChangedOnly(event.target.checked)} /> Show changes only</label>}
          <dl className="product-qc-diff">{rows.map(row => <div key={row.label}><dt>{row.label}</dt>
            {review.previous && <dd><small>Live</small><p>{row.before || '—'}</p></dd>}
            <dd><small>{review.previous ? 'Submitted' : ''}</small>{row.label === 'Photos' && Array.isArray(review.revision.media)
              ? <div className="product-qc-images">{(review.revision.media as Array<Record<string, any>>).filter(media => media.kind === 'IMAGE').map(media => <img key={media.id} loading="lazy"
                src={media.fileAssetId ? `${API_BASE}/files/public/${media.fileAssetId}/content` : media.externalUrl} alt={media.description || 'Submitted product photo'} />)}</div>
              : <p>{row.current || '—'}</p>}</dd>
          </div>)}</dl>
          {!rows.length && <p>No changes in these listing fields.</p>}
        </div>
        <fieldset disabled={busy}>
          <legend>QC checklist</legend>
          {Object.entries(checklist).map(([key, label]) => <label className="wizard-check product-qc-check" key={key}><input type="checkbox" checked={checked.includes(key)}
            onChange={event => setChecked(event.target.checked ? [...checked, key] : checked.filter(item => item !== key))} /> {label}</label>)}
          <label className="field"><span>Feedback for vendor</span><textarea rows={4} value={reason} onChange={event => setReason(event.target.value)} /></label>
          <div className="inline-fields">
            <button type="button" className="btn primary" disabled={checked.length !== Object.keys(checklist).length} onClick={() => void decide('publish')}>Publish</button>
            <button type="button" className="btn" onClick={() => void decide('request-changes')}>Request changes</button>
            <button type="button" className="btn" onClick={() => void decide('reject')}>Reject</button>
          </div>
        </fieldset>
      </div>}
    </section>
  </div>;
}
