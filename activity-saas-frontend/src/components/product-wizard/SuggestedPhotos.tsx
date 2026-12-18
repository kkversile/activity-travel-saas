import { useAppUpdateBlock } from '../../updates/updateBlockers';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { WEB_RIGHTS, MAX_SUGGESTED_PHOTOS, hasOpenLicense, photoMatches, type PhotoSelection, type SuggestedPhoto, type WebPhotoResults, type PhotoReference } from '../../../../activity-saas-backend/src/common/suggested-photos';
import { photoLookup } from './photo-search-request';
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
    registerPendingSave?: (save: (() => Promise<boolean>) | null) => void;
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
  const [searched, setSearched] = useState(initialQuery || title);
  const [results, setResults] = useState<Results>();
  const [matches, setMatches] = useState<SuggestedPhoto[]>([]);
  const [web, setWeb] = useState<WebPhotoResults>();
  const [webBusy, setWebBusy] = useState(false);
  const [webError, setWebError] = useState('');
  const [chosen, setChosen] = useState<SuggestedPhoto[]>([]);
  const [cover, setCover] = useState<string>();
  const [credits, setCredits] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  useAppUpdateBlock(saving ? 'busy' : manual && chosen.length > 0 ? 'editing' : false);
  const [error, setError] = useState('');
  const [importError, setImportError] = useState('');
  const [notice, setNotice] = useState('');
  const request = useRef<AbortController | null>(null);
  const importInFlight = useRef(false);
  const rightsCheckbox = useRef<HTMLInputElement>(null);
  const locked = disabled || saving;
  const selected = chosen.map(p => p.id);
  const lookup = encodeURIComponent([title, city].filter(Boolean).join(' '));

  function selection(photos: SuggestedPhoto[], coverId: string | undefined, approved: boolean, values = credits): PhotoSelection {
    const web = photos.flatMap(p => p.web ? [{ id: p.id, proof: p.web.proof, credit: values[p.id]?.trim() || undefined }] : []);
    return { ids: photos.map(p => p.id), coverId, confirmed: approved, ...(web.length ? { web } : {}) };
  }

  function change(photos: SuggestedPhoto[], coverId: string | undefined, approved = false, values = credits) {
    setImportError('');
    setChosen(photos);
    setCover(coverId);
    setConfirmed(approved);
    setCredits(Object.fromEntries(photos.filter(p => p.web).map(p => [p.id, values[p.id] || ''])));
    onChange?.(photos.length ? selection(photos, coverId, approved, values) : undefined);
  }

  async function search(text: string) {
    if (!text.trim()) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setError(''); setNotice(''); setResults(undefined);
    setWeb(undefined); setWebBusy(true); setWebError('');
    const { signal } = controller;
    setSearched(text.trim());
    setMatches([]);
    function append(batch: SuggestedPhoto[]) {
      setMatches(current => {
        const byFile = new Map(current.map(p => [fingerprint(p), p]));
        for (const photo of batch) {
          const key = fingerprint(photo);
          if (!byFile.has(key) || hasOpenLicense(photo)) byFile.set(key, photo);
        }
        return [...byFile.values()];
      });
    }
    const params = { query: text.trim().slice(0, 200), city };
    // Show each provider as it arrives. A slow or unavailable service must not block selection.
    const commons = photoLookup<Results>('search', params, signal)
      .then(data => { if (!signal.aborted) { setResults(data); append(data.photos); } })
      .catch(e => { if (!signal.aborted) setError((e as Error).message); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    const ai = photoLookup<WebPhotoResults>('web-search', { ...params, activity: title.slice(0, 200) }, signal)
      .then(data => { if (!signal.aborted) { setWeb(data); append(data.photos); } })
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

  async function add(): Promise<boolean> {
    if (!manual || !chosen.length) return true;
    if (locked || importInFlight.current) return false;
    if (!confirmed) {
      setImportError('Confirm usage rights to save the selected photos, or clear the selection to continue.');
      rightsCheckbox.current?.focus();
      return false;
    }
    importInFlight.current = true;
    setImportError(''); setSaving(true); manual.onBusy(true);
    try {
      const { added } = await api.request<{ added: number }>('/activity-ai/photos/import', {
        method: 'POST', body: JSON.stringify({ revisionId: manual.revisionId, ...selection(chosen, cover, confirmed) }),
      });
      await manual.refresh();
      change([], undefined);
      setNotice(added ? (added === 1 ? '1 photo added.' : added + ' photos added.') : 'These photos are already in your gallery.');
      setOpen(false);
      return true;
    } catch (e) {
      setImportError((e as Error).message);
      return false;
    } finally {
      importInFlight.current = false;
      setSaving(false);
      manual.onBusy(false);
    }
  }

  useEffect(() => {
    const register = manual?.registerPendingSave;
    if (!register || !chosen.length) return;
    register(add);
    return () => register(null);
  });

  const webIds = new Set(web?.photos.map(fingerprint));
  const chosenByFile = new Map(chosen.map(p => [fingerprint(p), p]));
  const ranked = photoMatches(matches, searched, city, title);
  const photos = [...chosen.filter(p => !matches.some(item => fingerprint(item) === fingerprint(p))),
    ...ranked.map(({ photo: p }) => chosenByFile.get(fingerprint(p)) || p)];
  const recommended = ranked.find(({ photo, cover }) =>
    cover && !manual?.sources.includes(photo.web?.imageUrl || photo.sourceUrl))?.photo;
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
    <p>Choose up to {MAX_SUGGESTED_PHOTOS} photos. We prioritize relevant CC0 and public domain images. Check each source and confirm usage rights before saving.</p>
    <div className="sp-search">
      <input aria-label="Photo search" value={query} disabled={locked} maxLength={200}
        placeholder="Activity or landmark" onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (!searching) void search(query); } }} />
      <button className="btn small" type="button" disabled={!query.trim() || locked || searching}
        onClick={() => void search(query)}>Search photos</button>
    </div>
    <div className="sp-heading">
      <span role="status">{webBusy ? 'Searching the web with OpenAI…' : loading ? 'Searching Wikimedia Commons…'
        : web && !web.disabled ? 'Online search · ' + web.photos.filter(p => p.web).length + ' web photos · ' + references.length + ' for reference'
        : results?.matched ? 'Results for “' + results.matched + '”' : ''}</span>
      <span>Explore on <a target="_blank" rel="noreferrer" href={'https://www.google.com/maps/search/?api=1&query=' + lookup}>Google Maps</a>
        {' · '}<a target="_blank" rel="noreferrer" href={'https://www.google.com/search?tbm=isch&q=' + lookup}>Google Images</a></span>
    </div>
    {error && <p role="alert">{error}</p>}
    {web?.partial && <p role="status">OpenAI search is unavailable. Showing photo library matches.</p>}
    {webError && <p role="status">{webError} You can still use Wikimedia Commons or upload photos.</p>}
    {!searching && !matches.length && (results || web && !web.disabled) && <p>No eligible photos found. Try a landmark or a shorter search, or upload your own photos in Details.</p>}
    <div className="sp-grid">
      {photos.map(photo => {
        const pos = selected.indexOf(photo.id);
        const existing = manual?.sources.includes(photo.web?.imageUrl || photo.sourceUrl);
        const origin = photo.web ? (photo.web.imageUrl.startsWith('https://pd.w.org/') && photo.license === 'CC0'
          ? 'Web photo · WordPress CC0' : 'AI web photo') : webIds.has(fingerprint(photo)) ? 'AI match' : '';
        return <article key={photo.id} className={pos >= 0 ? 'sp-picked' : ''}>
          <button type="button" className="sp-thumb" disabled={locked || existing || (pos < 0 && chosen.length >= MAX_SUGGESTED_PHOTOS)}
            aria-pressed={pos >= 0} aria-label={'Select photo ' + photo.title} onClick={() => toggle(photo)}>
            <img src={photo.previewUrl} alt={photo.title} referrerPolicy="no-referrer" />
            <span>{existing ? 'In gallery' : photo.id === cover ? 'Cover' : pos >= 0 ? '✓ Selected' : 'Select'}</span>
          </button>
          <div className="sp-caption">
            {(origin || recommended?.id === photo.id) && <span className="sp-origin">
              {[origin, recommended?.id === photo.id && 'Suggested cover'].filter(Boolean).join(' · ')}
            </span>}
            <strong title={photo.title}>{photo.title}</strong>
            <span>{!!photo.width && !!photo.height && (photo.width + ' × ' + photo.height + ' · ')}
              <a href={photo.sourceUrl} target="_blank" rel="noreferrer" aria-label={'View source for ' + photo.title}>
                {photo.web ? new URL(photo.sourceUrl).hostname : photo.license} ↗</a></span>
            {hasOpenLicense(photo)
              ? <span className="sp-license">Commercial reuse · {photo.license}</span>
              : <span>Commercial rights unverified</span>}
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
      {chosen.some(p => p.web) && <div className="sp-credits">
        <strong>Web photo credits</strong>
        <p>Enter any credit required by the owner or licence. Leave blank if none is required.</p>
        {chosen.map((photo, index) => photo.web && <label key={photo.id}>
          <span>{index + 1}. {photo.title}</span>
          <input type="text" maxLength={200} aria-label={'Photo credit ' + (index + 1)}
            placeholder="Photographer or licence credit" disabled={locked} value={credits[photo.id] || ''}
            onChange={event => change(chosen, cover, false, { ...credits, [photo.id]: event.target.value })} />
        </label>)}
      </div>}
      <label className="sp-confirm"><input ref={rightsCheckbox} type="checkbox" checked={confirmed} disabled={locked}
        onChange={event => change(chosen, cover, event.target.checked)} />
        {WEB_RIGHTS}</label>
      {importError && <p role="alert">{importError}</p>}
      {manual ? <button type="button" className="btn accent" disabled={locked || !confirmed} onClick={() => void add()}>
        {saving ? 'Adding photos…' : 'Add selected photos'}</button>
        : <p>Selected photos will appear in Details &amp; photos when you save this draft.</p>}
    </>}
    {references.length > 0 && <details className="sp-references">
      <summary>Reference only ({references.length})</summary>
      <p>These sources or file sizes are unsuitable for direct import. If you have permission, upload a high-resolution original in Details &amp; photos.</p>
      <div className="sp-grid">
        {references.map((photo, i) => <Reference key={photo.sourceUrl + i} photo={photo} />)}
      </div>
    </details>}
  </section>;
}
