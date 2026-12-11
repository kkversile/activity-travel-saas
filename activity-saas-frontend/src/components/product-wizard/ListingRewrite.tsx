import { useState } from 'react';
import { api } from '../../api';

export default function ListingRewrite({ field, label, value, onApply }: {
  field: 'title' | 'summary' | 'description' | 'highlights' | 'inclusion' | 'exclusion';
  label: string;
  value: string;
  onApply: (suggestion: string) => void;
}) {
  const [result, setResult] = useState<{ original: string; text: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const suggestion = result?.original === value ? result.text : '';
  async function improve() {
    setBusy(true);
    setError('');
    setResult(undefined);
    try {
      const response = await api.request<{ text: string }>('/activity-ai/rewrite', {
        method: 'POST',
        body: JSON.stringify({ field, text: value }),
      });
      if (response.text === value.trim()) setError('The current wording is already clear.');
      else setResult({ original: value, text: response.text });
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <div className="voya-listing-rewrite">
    <button type="button" className="link-button" disabled={busy || !value.trim()} aria-label={'Improve ' + label + ' with AI'} onClick={() => void improve()}>{busy ? 'Improving…' : 'Improve with AI'}</button>
    {error && <small role="status">{error}</small>}
    {suggestion && <div className="experience-subcard">
      <p className="voya-rewrite-suggestion">{suggestion}</p>
      <button type="button" className="btn small" onClick={() => { onApply(suggestion); setResult(undefined); }}>Use suggestion</button>{' '}
      <button type="button" className="link-button" onClick={() => setResult(undefined)}>Dismiss</button>
    </div>}
  </div>;
}
