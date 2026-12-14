import { useEffect, useState } from 'react';
import { durationRange } from "./duration";
import { money } from "../Ui";
import { API_BASE, api } from '../../api';
import type { RevisionForm, WizardSnapshot } from './types';
import { splitList, splitListingLines } from './types';

export default function ProductListingPreview({ form, snapshot, editorV2 = false }: { form: RevisionForm; snapshot: WizardSnapshot; editorV2?: boolean }) {
  const cover = [...(snapshot.revision?.media || [])].filter(m => m.kind === 'IMAGE').sort((a,b) => a.rank - b.rank)[0];
  const source = cover?.externalUrl || (cover?.fileAssetId ? `${API_BASE}/files/public/${encodeURIComponent(cover.fileAssetId)}/content` : '');
  const [failedSource, setFailedSource] = useState('');
  const highlights = (editorV2 ? splitListingLines : splitList)(form.highlights).slice(0,3);
  const previewState = snapshot.revision?.status === 'UNDER_REVIEW' ? 'In QC · read-only' : snapshot.revision?.status === 'PUBLISHED' ? 'Published revision' : snapshot.revision?.status === 'REJECTED' ? 'Rejected revision' : 'Working draft';
  const options = snapshot.variants.filter(v => v.status !== 'ARCHIVED' && v.status !== 'INACTIVE');
  const [prices, setPrices] = useState<{ amount: number; currency: string }[]>([]);
  const productId = snapshot.product?.id;
  const revisionId = snapshot.revision?.id;
  useEffect(() => {
    let current = true;
    setPrices([]);
    if (productId && revisionId) api.request<{ amount: number; currency: string }[]>('/products/' + productId + '/revisions/' + revisionId + '/listing-prices')
      .then(result => { if (current) setPrices(result); }).catch(() => { if (current) setPrices([]); });
    return () => { current = false; };
  }, [productId, revisionId, snapshot]);
  const durations = options.flatMap(option => option.durationMinutes && option.durationMinutes > 0 ? [option.durationMinutes] : []);
  const duration = durations.length ? durationRange(Math.min(...durations), Math.max(...durations)) : '';
  return <aside id="experience-listing-preview" className="experience-listing-preview" aria-label="Your experience preview" tabIndex={-1}>
    <div className="listing-preview-heading"><h3>Your experience preview</h3><span>{previewState}</span></div>
    <div className="listing-preview-cover">{source && source !== failedSource ? <img src={source} alt={cover?.description || 'Saved experience cover'} onError={() => setFailedSource(source)} /> : <div><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M6 10h36v28H6zM6 32l10-10 8 7 7-9 11 12M32 17h.01" /></svg><span>{source ? 'Cover preview unavailable' : 'Your cover photo goes here'}</span><small>{source ? 'Your saved photo is retained.' : 'Add a photo in Photos to bring this to life.'}</small></div>}</div>
    <div className="listing-preview-copy"><p className="listing-preview-location">{[form.cityName,form.stateName].filter(Boolean).join(', ') || 'Choose your destination'}</p><h4>{form.productName.trim() || 'Your experience title'}</h4><p>{form.shortDescription.trim() || 'Add a short description to help guests imagine their day.'}</p>{duration && <span className="listing-preview-duration">{duration}</span>}{prices.length > 0 && <p><b>From {prices.map(price => money(price.amount, price.currency)).join(" / ")}</b></p>}{highlights.length > 0 && <ul>{highlights.map(text => <li key={text}>{text}</li>)}</ul>}
    <div className="listing-preview-options"><b>{options.length ? `${options.length} bookable ${options.length === 1 ? 'option' : 'options'}` : 'Next, add a bookable option'}</b><span>{options.length ? options.map(v => v.name).join(' · ') : 'Shared or private, with the right ticket types for your guests.'}</span></div>
    <p className="listing-preview-disclaimer">Price and duration reflect saved options.</p></div>
  </aside>;
}
