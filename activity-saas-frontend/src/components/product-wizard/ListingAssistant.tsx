import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api';
import { draftIssue, listingFields, listingKeys, ticketTerm, type ListingDraft, type ListingKey } from '../../../../activity-saas-backend/src/common/listing-draft';
import { listingRewriteToneLabels } from '../../../../activity-saas-backend/src/common/listing-rewrite-tones';
import { useProductToolPath } from './productTools';
import type { RevisionForm, WizardStepProps } from './types';
import './listing-assistant.css';

export function subject(form: RevisionForm) {
  return { title: form.productName.trim(), category: form.category,
    destination: [form.cityName, form.stateName, form.countryName].filter(Boolean).join(', ') };
}

export function ReviewDialog({ title, close, children, footer, busy }: {
  title: string; close: () => void; children: ReactNode; footer: ReactNode; busy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    if (node.showModal) node.showModal();
    else node.setAttribute('open', '');
    return () => node.close?.();
  }, []);
  return <dialog ref={dialog} className="listing-review" aria-label={title} onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <div className="lr-heading"><h3>{title}</h3>
      <button type="button" className="btn small" disabled={busy} onClick={close}>Cancel</button>
    </div>
    <div className="lr-scroll">{children}</div>
    <div className="lr-footer">{footer}</div>
  </dialog>;
}

type Result = { fields: ListingDraft; sources: {title: string; url: string}[]; reused?: boolean };
export default function ListingAssistant({ form, apply }: { form: RevisionForm; apply: WizardStepProps['onRevisionChange'] }) {
  const path = useProductToolPath();
  const [tone, setTone] = useState('professional');
  const [review, setReview] = useState<Result>();
  const [selected, setSelected] = useState<ListingKey[]>([]);
  const [busy, setBusy] = useState<ListingKey | 'all'>();
  const [error, setError] = useState('');
  const input = JSON.stringify({ ...subject(form), tone, ...Object.fromEntries(listingKeys.map(k => [k, form[k]])) });
  const current = useRef(input);
  current.current = input;
  const active = useRef(false);
  function cancel() { setReview(undefined); setError(''); }

  async function generate(field?: ListingKey) {
    if (active.current) return;
    active.current = true;
    setBusy(field || 'all');
    setError('');
    try {
      const response = await api.request<Result>(path('/activity-ai/listing-draft'), {
        method: 'POST', body: JSON.stringify({ ...JSON.parse(input), field }),
      });
      if (current.current !== input) throw new Error('The listing changed. Generate a new review for the current details.');
      if (field && review) {
        const sources = Array.from(new Map([...review.sources, ...response.sources].map(item => [item.url, item])).values());
        setReview({ fields: { ...review.fields, [field]: response.fields[field] }, sources });
      } else {
        setReview(response);
        setSelected(listingKeys.filter(k => !form[k].trim() && !draftIssue(k, response.fields[k]) && !ticketTerm(k)));
      }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(undefined); active.current = false; }
  }

  const valid = review ? listingKeys.filter(k => !draftIssue(k, review.fields[k])) : [];
  return <>
    <section className="listing-tools" aria-label="AI content assistant">
      <div><strong>AI content assistant</strong><p>Review six fields together. Your draft stays unchanged until you apply your choices.</p></div>
      <label>Tone<select value={tone} disabled={!!busy} onChange={e => setTone(e.target.value)}>
        {Object.entries(listingRewriteToneLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <button type="button" className="btn primary" disabled={!!busy || form.productName.trim().length < 3}
        onClick={() => void generate()}>{busy === 'all' ? 'Researching the listing…' : 'Generate all content with AI'}</button>
      {error && !review && <span className="field-error" role="alert">{error}</span>}
    </section>
    {review && <ReviewDialog title="Review AI content" close={cancel} busy={!!busy} footer={<>
      <button type="button" className="link-button" disabled={!!busy} onClick={() => setSelected(valid.length && valid.every(k => selected.includes(k)) ? [] : valid)}>
        {valid.length && valid.every(k => selected.includes(k)) ? 'Clear selection' : 'Select all valid fields'}</button>
      <span role="status">{selected.length} of 6 selected</span>
      <button type="button" className="btn primary" disabled={!!busy || !selected.length || selected.some(k => !valid.includes(k))}
        onClick={() => { selected.forEach(k => apply(k, review.fields[k].trim()));
          const ai = selected.filter(k => !ticketTerm(k));
          if (ai.length) apply('listingReview', { fields: [...new Set([...(form.listingReview?.fields || []), ...ai])], reset: true });
          cancel(); }}>Apply selected fields</button>
    </>}>
      <p>{review.reused && 'Reused recent results. '}Check accuracy before replacing any text. Existing fields start unchecked.</p>
      {review.sources.length > 0 ? <details className="lr-sources"><summary>Research sources ({review.sources.length})</summary>
        {review.sources.map(s => <a key={s.url} href={s.url} target="_blank" rel="noreferrer">{s.title}</a>)}
      </details> : <small>No source links returned. Verify all facts with the vendor.</small>}
      {listingKeys.map(k => {
        const value = review.fields[k], issue = draftIssue(k, value), label = listingFields[k];
        return <section className="lr-field" key={k}>
          <div className="lr-line">
            <label><input type="checkbox" checked={selected.includes(k)} disabled={!!busy} onChange={e =>
              setSelected(e.target.checked ? [...selected, k] : selected.filter(key => key !== k))} />{label}</label>
            {!ticketTerm(k) && <button className="link-button" type="button" disabled={!!busy}
              aria-label={'Regenerate ' + label} onClick={() => void generate(k)}>{busy === k ? 'Generating…' : 'Regenerate'}</button>}
          </div>
          {ticketTerm(k) && <small>Confirm the exact ticket terms. Only vendor-supplied items are carried over.</small>}
          {form[k] && form[k] !== value && <details><summary>Current wording</summary><p>{form[k]}</p></details>}
          <textarea aria-label={'Review ' + label} rows={k === 'description' ? 5 : k === 'highlights' ? 4 : 2} value={value}
            disabled={!!busy} onChange={e => setReview({ ...review, fields: { ...review.fields, [k]: e.target.value } })} />
          {issue && <small className="field-error">{issue}</small>}
        </section>;
      })}
      {error && <span className="field-error" role="alert">{error}</span>}
    </ReviewDialog>}
  </>;
}
