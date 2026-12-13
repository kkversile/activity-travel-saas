import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from './Ui';
import { ProductQcListing, ProductQcOverview, type ProductQcReviewData } from './ProductQcListing';

type Decision = 'publish' | 'request-changes' | 'reject';
const decisionLabels = { publish: 'Published', 'request-changes': 'Sent back with comments', reject: 'Rejected' };

export default function ProductQcReview({ id, name, code, ageMinutes, onClose, onDecided }: {
  id: string; name: string; code?: string | null; ageMinutes?: number; onClose: () => void; onDecided: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const openPreview = useRef<HTMLButtonElement>(null);
  const previewTitle = useRef<HTMLHeadingElement>(null);
  const feedback = useRef<HTMLTextAreaElement>(null);
  const [review, setReview] = useState<ProductQcReviewData>();
  const [checked, setChecked] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [rateParityNote, setRateParityNote] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [showParityNote, setShowParityNote] = useState(false);
  const path = '/admin/work-queue/product/' + encodeURIComponent(id);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    let active = true;
    setError('');
    api.request<ProductQcReviewData>(path).then(value => { if (active) setReview(value); })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, [path, attempt]);

  useEffect(() => {
    if (preview) previewTitle.current?.focus();
  }, [preview]);

  const ready = Boolean(review?.checklist.length && review.checklist.every(check => checked.includes(check.key)) &&
    (review.vendorSite || rateParityNote.trim().length >= 5));

  async function decide(decision: Decision) {
    if (busy || (decision === 'publish' && !ready)) return;
    setError('');
    if (decision !== 'publish' && reason.trim().length < 5) {
      setError('Enter at least 5 characters of feedback for the vendor.');
      feedback.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await api.request(path + '/decision', {
        method: 'POST',
        body: JSON.stringify({
          decision, checklist: checked,
          ...(decision !== 'publish' && { reason: reason.trim() }),
          ...(rateParityNote.trim() && { rateParityNote: rateParityNote.trim() }),
        }),
      });
      window.dispatchEvent(new Event('voya:approvals-changed'));
      onDecided(decisionLabels[decision] + ' · ' + name);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }

  function closePreview() {
    setPreview(false);
    requestAnimationFrame(() => openPreview.current?.focus());
  }
  const waiting = ageMinutes == null ? '' : ageMinutes < 60 ? `Waiting ${ageMinutes} min` : `Waiting ${Math.floor(ageMinutes / 60)} h`;
  const subtitle = [code, review?.previous ? 'Product edit' : 'New product', review?.vendorName, waiting]
    .filter(Boolean).join(' · ');

  return <dialog ref={dialog} className="queue-credit-drawer product-qc-review" aria-labelledby="product-qc-title"
    onCancel={event => {
      event.preventDefault();
      if (preview) closePreview();
      else if (!busy) onClose();
    }}>
    <header className="panel-head">
      <div><h2 id="product-qc-title">{review?.revision.productName ?? name}</h2><p>{review ? subtitle : code}</p></div>
      <button type="button" className="btn small product-qc-close" aria-label="Close review" autoFocus onClick={onClose} disabled={busy}>×</button>
    </header>
    {!review && error && <div role="alert"><ErrorBox error={error} /></div>}
    {!review && error && <button type="button" className="btn" onClick={() => setAttempt(value => value + 1)}>Retry review</button>}
    {!review && !error && <Loading text="Loading product review…" />}
    {review && <div className="product-qc-body">
      {preview && <section aria-labelledby="product-qc-preview" className="product-qc-preview">
        <button type="button" className="btn small" onClick={closePreview}>Back to QC checklist</button>
        <h3 ref={previewTitle} tabIndex={-1} id="product-qc-preview">Full listing preview</h3>
        <ProductQcListing listing={review.revision} licences={review.licences} currency={review.currency} />
      </section>}
      <div hidden={preview}>
        <ProductQcOverview review={review} />
        <fieldset disabled={busy}>
          <legend>QC checklist</legend>
          {review.checklist.map(({ key, label }) => <label className="wizard-check product-qc-check" key={key}>
            <input type="checkbox" checked={checked.includes(key)} onChange={event => {
              const selected = event.target.checked;
              setChecked(values => selected ? [...values, key] : values.filter(value => value !== key));
            }} /> {label}
          </label>)}
          <div className="product-qc-links">
            <button ref={openPreview} type="button" className="link-button" onClick={() => setPreview(true)}>Open full listing preview</button>
            {review.vendorSite && <a href={review.vendorSite.url} target="_blank" rel="noopener noreferrer">Check vendor’s website price</a>}
          </div>
          {review.vendorSite
            ? <p className="muted product-qc-evidence">{review.vendorSite.source} · Opens in a new tab. Compare the same date, option, inclusions and taxes.</p>
            : <p className="muted product-qc-evidence">No vendor website is recorded for this listing. Record how you checked the rate or why a website comparison does not apply.</p>}
          {review.vendorSite && !showParityNote && <button type="button" className="link-button" onClick={() => setShowParityNote(true)}>Add rate parity evidence</button>}
          {(!review.vendorSite || showParityNote) && <label className="field product-qc-feedback">
            <span>Rate parity evidence{review.vendorSite ? ' (optional)' : ' (required to publish)'}</span>
            <textarea rows={2} maxLength={1000} value={rateParityNote} onChange={event => setRateParityNote(event.target.value)} />
          </label>}
          <label className="field product-qc-feedback">
            <span>Comments for vendor</span>
            <textarea ref={feedback} rows={2} placeholder="Required to send back or reject" value={reason} onChange={event => setReason(event.target.value)} />
          </label>
          {error && <div role="alert"><ErrorBox error={error} /></div>}
          <div className="product-qc-actions">
            <button type="button" className="btn primary" disabled={!ready} onClick={() => void decide('publish')}>Approve &amp; publish</button>
            <button type="button" className="btn" onClick={() => void decide('request-changes')}>Send back with comments</button>
            <button type="button" className="btn danger" onClick={() => void decide('reject')}>Reject</button>
          </div>
        </fieldset>
      </div>
    </div>}
  </dialog>;
}
