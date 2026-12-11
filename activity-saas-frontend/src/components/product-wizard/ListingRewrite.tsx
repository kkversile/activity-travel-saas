import { useState } from 'react';
import { listingRewriteToneLabels, type ListingDescriptionContext, type ListingRewriteTone } from '../../../../activity-saas-backend/src/common/listing-rewrite-tones';
import { sameTitleWording } from '../../../../activity-saas-backend/src/common/single-product-qc';
import { api } from '../../api';

export default function ListingRewrite({ field, label, value, context, onApply }: {
  field: 'title' | 'summary' | 'description' | 'highlights' | 'inclusion' | 'exclusion';
  label: string;
  value: string;
  context?: ListingDescriptionContext;
  onApply: (suggestion: string) => void;
}) {
  const [result, setResult] = useState<{ original: string; contextKey: string; text: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tone, setTone] = useState<ListingRewriteTone>('professional');
  const contextKey = JSON.stringify(context);
  const suggestion = result?.original === value && result.contextKey === contextKey ? result.text : '';
  async function improve() {
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const response = await api.request<{ text: string }>('/activity-ai/rewrite', {
        method: 'POST',
        body: JSON.stringify({ field, text: value, tone, ...(context ? { context } : {}) }),
      });
      if (field === 'title' && sameTitleWording(value, response.text)) {
        setError('Add a detail about the experience to get a more specific title suggestion.');
      } else if (response.text === value.trim()) {
        setError('The current wording is already clear.');
      } else {
        setResult({ original: value, contextKey, text: response.text });
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="voya-listing-rewrite">
    <div className="voya-listing-rewrite-controls">
      <label>AI tone <select aria-label={'AI tone for ' + label} value={tone} disabled={busy} onChange={event => {
        setTone(event.target.value as ListingRewriteTone);
        setResult(undefined);
        setError('');
      }}>
        {Object.entries(listingRewriteToneLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <button type="button" className="link-button" disabled={busy || !value.trim()} aria-label={'Improve ' + label + ' with AI'} onClick={() => void improve()}>{busy ? 'Improving…' : 'Improve with AI'}</button>
    </div>
    {error && <small role="status">{error}</small>}
    {suggestion && <div className="experience-subcard">
      <p className="voya-rewrite-suggestion">{suggestion}</p>
      <small>Check the suggestion for accuracy before using it.</small>
      <button type="button" className="btn small" onClick={() => { onApply(suggestion); setResult(undefined); }}>Use suggestion</button>{' '}
      <button type="button" className="link-button" onClick={() => setResult(undefined)}>Dismiss</button>
    </div>}
  </div>;
}
