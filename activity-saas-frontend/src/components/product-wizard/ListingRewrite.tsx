import { useProductToolPath } from './productTools';
import { useState } from 'react';
import { listingRewriteToneLabels, type ListingDescriptionContext, type ListingRewriteTone } from '../../../../activity-saas-backend/src/common/listing-rewrite-tones';
import { sameTitleWording } from '../../../../activity-saas-backend/src/common/single-product-qc';
import { api } from '../../api';

type RewriteResponse = { text: string; sources?: Array<{ url: string; title: string }>; sourceBasis?: 'draft' | 'package' };

export default function ListingRewrite({ field, label, value, context, onApply }: {
  field: 'title' | 'summary' | 'description' | 'highlights' | 'inclusion' | 'exclusion' | 'thingsToKnow';
  label: string;
  value: string;
  context?: ListingDescriptionContext;
  onApply: (suggestion: string) => void;
}) {
  const toolPath = useProductToolPath();
  const [result, setResult] = useState<RewriteResponse & { original: string; contextKey: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tone, setTone] = useState<ListingRewriteTone>('professional');
  const researchedList = field === 'highlights' || field === 'inclusion' || field === 'exclusion';
  const useTone = !researchedList && field !== 'thingsToKnow';
  const canImprove = value.trim() ||
    (researchedList && (context?.title?.trim() || context?.summary?.trim() || context?.description?.trim()));
  const contextKey = JSON.stringify(context);
  const suggestion = result?.original === value && result.contextKey === contextKey ? result : undefined;
  async function improve() {
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const response = await api.request<RewriteResponse>(toolPath('/activity-ai/rewrite'), {
        method: 'POST',
        body: JSON.stringify({ field, text: value, ...(useTone ? { tone } : {}), ...(context ? { context } : {}) }),
      });
      if (field === 'title' && sameTitleWording(value, response.text)) {
        setError('No suitable rewrite after two attempts. Your title is unchanged. Add a specific detail for another suggestion.');
      } else if (field === 'thingsToKnow' && response.text === value.trim()) {
        setError('No suitable rewrite after two attempts. Your visitor notes are unchanged.');
      } else if (field === 'description' && response.sourceBasis === 'draft' && response.text === value.trim()) {
        setError('No suitable rewrite after two attempts. Your full description is unchanged.');
      } else if (response.text === value.trim() && !response.sources?.length) {
        setError(researchedList && response.sourceBasis === 'draft'
          ? 'No change suggested after two attempts. Web verification was unavailable. Your list is unchanged.'
          : 'The current wording is already clear.');
      } else {
        setResult({ ...response, original: value, contextKey });
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="voya-listing-rewrite">
    <div className="voya-listing-rewrite-controls">
      {useTone && <label>AI tone <select aria-label={'AI tone for ' + label} value={tone} disabled={busy} onChange={event => {
        setTone(event.target.value as ListingRewriteTone);
        setResult(undefined);
        setError('');
      }}>
        {Object.entries(listingRewriteToneLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>}
      <button type="button" className="link-button" disabled={busy || !canImprove} aria-label={'Improve ' + label + ' with AI'} onClick={() => void improve()}>
        {busy ? 'Improving…' : 'Improve with AI'}
      </button>
    </div>
    {error && <small role="status">{error}</small>}
    {suggestion && <div className="experience-subcard">
      <p className="voya-rewrite-suggestion">{suggestion.text}</p>
      {suggestion.sources?.length ? <ul className="voya-rewrite-sources" aria-label="Web sources">
        {suggestion.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}
      </ul> : null}
      <small>{field === 'title' ? 'Reworded from your title only. Check the details before using it.' :
        field === 'thingsToKnow' ? 'Reworded from your visitor notes only. Check the rules before using it.' :
        suggestion.sourceBasis === 'draft' && !suggestion.sources?.length
        ? 'Reworded from your draft only. Web verification was unavailable. Check the details before using it.' :
        suggestion.sourceBasis === 'draft' ? 'These terms come from your draft. The web sources provide context.' :
        field === 'inclusion' || field === 'exclusion' ? 'Check that each item matches the ticket you sell.' :
        'Check the suggestion for accuracy before using it.'}</small>
      <button type="button" className="btn small" onClick={() => { onApply(suggestion.text); setResult(undefined); }}>Use suggestion</button>{' '}
      <button type="button" className="link-button" onClick={() => setResult(undefined)}>Dismiss</button>
    </div>}
  </div>;
}
