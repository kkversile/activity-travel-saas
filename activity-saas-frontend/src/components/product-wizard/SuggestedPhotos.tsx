import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { MAX_SUGGESTED_PHOTOS, type PhotoSelection, type SuggestedPhoto, type WebPhotoResults, type PhotoReference } from '../../../../activity-saas-backend/src/common/suggested-photos';
import './suggested-photos.css';

type Props = {
  title: string;
  city: string;
  disabled: boolean;
  initialQuery?: string;
  onChange?: (value: PhotoSelection | undefined) => void;
  manual?: {
    revisionId: string;
    sources: string[];
    hasCover: boolean;
    onBusy: (value: boolean) => void;
    refresh: () => Promise<void>;
  };
};

type Results = { photos: SuggestedPhoto[]; matched: string };

function Reference({ photo }: { photo: PhotoReference }) {
  const [failed, setFailed] = useState(false);
  return <a className="sp-reference" href={photo.sourceUrl} target="_blank" rel="noreferrer">
    {photo.previewUrl && !failed && <img src={photo.previewUrl} alt="" loading="lazy"
      referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
    <strong>{photo.title}</strong>
    <span>{new URL(photo.sourceUrl).hostname} ↗</span>
  </a>;
}

const fingerprint = (photo: SuggestedPhoto) => photo.id.split(':').pop()!;

export default function SuggestedPhotos({ title, city, disabled, initialQuery, onChange, manual }: Props) {
  const [open, setOpen] = useState(!manual);
  const [query, setQuery] = useState(initialQuery || title);
  const [results, setResults] = useState<Results>();
  const [matches, setMatches] = useState<SuggestedPhoto[]>([]);
  const [web, setWeb] = useState<WebPhotoResults>();
  const [webBusy, setWebBusy] = useState(false);
  const [webError, setWebError] = useState('');
  const [chosen, setChosen] = useState<SuggestedPhoto[]>([]);
  const [cover, setCover] = useState<string>();
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const request = useRef<AbortController | null>(null);
  const locked = disabled || saving;
  const selected = chosen.map(p => p.id);
  const lookup = encodeURIComponent([title, city].filter(Boolean).join(' '));

  function change(photos: SuggestedPhoto[], coverId: string | undefined, approved = false) {
    setChosen(photos);
    setCover(coverId);
    setConfirmed(approved);
    onChange?.(photos.length ? { ids: photos.map(p => p.id), coverId, confirmed: approved } : undefined);
  }

  async function search(text: string) {
    if (!text.trim()) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setError(''); setNotice(''); setResults(undefined);
    setWeb(undefined); setWebBusy(true); setWebError('');
    const { signal } = controller;
    setMatches([]);
    function append(batch: SuggestedPhoto[]) {
      // Keep cards in place while the other provider finishes.
      setMatches(current => {
        const byFile = new Map(current.map(p => [fingerprint(p), p]));
        for (const photo of batch) if (!byFile.has(fingerprint(photo))) byFile.set(fingerprint(photo), photo);
        return [...byFile.values()];
      });
    }
    const params = { query: text.trim().slice(0, 200), city };
    // Show each provider as it arrives. A slow or unavailable service must not block selection.
    const commons = api.request<Results>('/activity-ai/photos/search', {
      method: 'POST', body: JSON.stringify(params), signal,
    }).then(data => { if (!signal.aborted) { setResults(data); append(data.photos); } })
      .catch(e => { if (!signal.aborted) setError((e as Error).message); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    const ai = api.request<WebPhotoResults>('/activity-ai/photos/web-search', {
      method: 'POST', body: JSON.stringify({ ...params, activity: title.slice(0, 200) }), signal,
    }).then(data => { if (!signal.aborted) { setWeb(data); append(data.photos); } })
      .catch(e => { if (!signal.aborted) setWebError((e as Error).message); })
      .finally(() => { if (!signal.aborted) setWebBusy(false); });
    await Promise.all([commons, ai]);
  }

  useEffect(() => {
    // Defer the automatic lookup so a remount cannot send a second paid search.
    const timer = initialQuery ? setTimeout(() => void search(initialQuery), 150) : undefined;
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [initialQuery]);

  function toggle(photo: SuggestedPhoto) {
    const next = selected.includes(photo.id) ? chosen.filter(p => p.id !== photo.id) : [...chosen, photo];
    const nextCover = next.some(p => p.id === cover) ? cover : manual?.hasCover ? undefined : next[0]?.id;
    change(next, nextCover);
  }

  async function add() {
    if (!manual || !selected.length || !confirmed || locked) return;
    setError(''); setSaving(true); manual.onBusy(true);
    try {
      const { added } = await api.request<{ added: number }>('/activity-ai/photos/import', {
        method: 'POST', body: JSON.stringify({ revisionId: manual.revisionId, ids: selected, coverId: cover, confirmed }),
      });
      change([], undefined);
      setNotice(added ? (added === 1 ? '1 photo added.' : added + ' photos added.') : 'These photos are already in your gallery.');
      await manual.refresh();
      setOpen(false);
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); manual.onBusy(false); }
  }

  const webIds = new Set(web?.photos.map(fingerprint));
  const chosenByFile = new Map(chosen.map(p => [fingerprint(p), p]));
  const photos = [...chosen.filter(p => !matches.some(item => fingerprint(item) === fingerprint(p))),
    ...matches.map(p => chosenByFile.get(fingerprint(p)) || p)];
  const recommended = [...(web?.photos || []), ...matches].find(p => p.width >= p.height && p.width <= p.height * 2 && !manual?.sources.includes(p.sourceUrl));
  const references = web?.references || [];
  const searching = loading || webBusy;
  if (!open) return <div className="suggested-photos">
    <button type="button" className="btn small" disabled={locked} onClick={() => {
      setOpen(true); setQuery(title); void search(title);
    }}>Find photos online</button>
    {notice && <span role="status">{notice}</span>}
  </div>;
  return <section className="suggested-photos" aria-label="Suggested images">
    <div className="sp-heading"><h3>Suggested images</h3>
      {manual && <button type="button" className="link-button" disabled={locked} onClick={() => {
        request.current?.abort(); change([], undefined); setOpen(false);
      }}>Cancel</button>}
    </div>
    <p>Choose up to {MAX_SUGGESTED_PHOTOS} photos. Only verified CC0 and public domain photos from Wikimedia Commons can be added.</p>
    <div className="sp-search">
      <input aria-label="Photo search" value={query} disabled={locked} maxLength={200}
        placeholder="Activity or landmark" onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (!searching) void search(query); } }} />
      <button className="btn small" type="button" disabled={!query.trim() || locked || searching}
        onClick={() => void search(query)}>Search photos</button>
    </div>
    <div className="sp-heading">
      <span role="status">{webBusy ? 'Searching the web with OpenAI…' : loading ? 'Searching Wikimedia Commons…'
        : web && !web.disabled ? 'AI web search · ' + web.photos.length + ' eligible · ' + references.length + ' for reference'
        : results?.matched ? 'Results for “' + results.matched + '”' : ''}</span>
      <span>Explore on <a target="_blank" rel="noreferrer" href={'https://www.google.com/maps/search/?api=1&query=' + lookup}>Google Maps</a>
        {' · '}<a target="_blank" rel="noreferrer" href={'https://www.google.com/search?tbm=isch&q=' + lookup}>Google Images</a></span>
    </div>
    {error && <p role="alert">{error}</p>}
    {webError && <p role="status">{webError} You can still use Wikimedia Commons or upload photos.</p>}
    {!searching && !matches.length && (results || web && !web.disabled) && <p>No eligible photos found. Try a landmark or a shorter search, or upload your own photos in Details.</p>}
    <div className="sp-grid">
      {photos.map(photo => {
        const pos = selected.indexOf(photo.id);
        const existing = manual?.sources.includes(photo.sourceUrl);
        return <article key={photo.id} className={pos >= 0 ? 'sp-picked' : ''}>
          <button type="button" className="sp-thumb" disabled={locked || existing || (pos < 0 && chosen.length >= MAX_SUGGESTED_PHOTOS)}
            aria-pressed={pos >= 0} aria-label={'Select photo ' + photo.title} onClick={() => toggle(photo)}>
            <img src={photo.previewUrl} alt={photo.title} referrerPolicy="no-referrer" />
            <span>{existing ? 'In gallery' : photo.id === cover ? 'Cover' : pos >= 0 ? '✓ Selected' : 'Select'}</span>
          </button>
          <div className="sp-caption">
            {(webIds.has(fingerprint(photo)) || recommended?.id === photo.id) && <span className="sp-origin">
              {[webIds.has(fingerprint(photo)) && 'AI match', recommended?.id === photo.id && 'Suggested cover'].filter(Boolean).join(' · ')}
            </span>}
            <strong title={photo.title}>{photo.title}</strong>
            <span>{photo.width} × {photo.height} · <a href={photo.sourceUrl} target="_blank" rel="noreferrer" aria-label={'View source for ' + photo.title}>{photo.license} ↗</a></span>
            {pos >= 0 && <button type="button" className="link-button" disabled={locked || photo.id === cover}
              aria-label={'Set cover ' + photo.title} onClick={() => change(chosen, photo.id, confirmed)}>
              {photo.id === cover ? 'Cover photo' : 'Set as cover'}</button>}
          </div>
        </article>;
      })}
    </div>
    {chosen.length > 0 && <>
      <div className="sp-heading"><strong>{chosen.length} selected</strong>
        {manual?.hasCover && (cover ? <button type="button" className="link-button" disabled={locked}
          onClick={() => change(chosen, undefined, confirmed)}>Keep current cover</button> : <span>Current cover retained</span>)}
        <button type="button" className="link-button" disabled={locked} onClick={() => change([], undefined)}>Clear selection</button>
      </div>
      <label className="sp-confirm"><input type="checkbox" checked={confirmed} disabled={locked}
        onChange={event => change(chosen, cover, event.target.checked)} />
        I confirm these photos represent the activity and I have the right to use them.</label>
      {manual ? <button type="button" className="btn accent" disabled={locked || !confirmed} onClick={() => void add()}>
        {saving ? 'Adding photos…' : 'Add selected photos'}</button>
        : <p>Selected photos will appear in Details &amp; photos when you save this draft.</p>}
    </>}
    {references.length > 0 && <details className="sp-references">
      <summary>AI web images for reference ({references.length})</summary>
      <p>Reuse rights are unverified. Open the source to check permissions. If you have permission, upload the original in Details &amp; photos.</p>
      <div className="sp-grid">
        {references.map((photo, i) => <Reference key={photo.sourceUrl + i} photo={photo} />)}
      </div>
    </details>}
  </section>;
}
