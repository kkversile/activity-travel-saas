import { useEffect, useRef, useState } from 'react';
import { API_BASE, api, type ProductRevision } from '../../api';
import { OnboardingLocationMap, type ReverseGeocodeDetails } from '../OnboardingLocationMap';
import { Badge, Field } from '../Ui';
import { PRODUCT_PHOTO_MIN_HEIGHT, PRODUCT_PHOTO_MIN_WIDTH } from '../../../../activity-saas-backend/src/common/product-photo';
import { prepareProductPhoto, PRODUCT_PHOTO_ACCEPT, PRODUCT_PHOTO_SOURCE_MAX_MB } from './prepareProductPhoto';
import { splitList, type WizardStepProps } from './types';

type BookingQuestions = NonNullable<ProductRevision['bookingQuestions']>;
type BookingQuestionsChange = (revisionId: string, questions: BookingQuestions) => void;

function listField(value: string, set: (value: string) => void, label: string, disabled: boolean, hint = 'One item per line') {
  return <Field label={label} hint={hint}><textarea rows={2} value={value} onChange={(e) => set(e.target.value)} disabled={disabled} /></Field>;
}

export default function ExperienceStep({ snapshot, locked, adminContext = false, revisionForm: form, onRevisionChange: set, onError, onRefresh, contentSettings, onRegisterContentSave, onContentDirty, onBookingQuestionsChange }: WizardStepProps & { onBookingQuestionsChange: BookingQuestionsChange }) {
  const revision = snapshot.revision;
  const [addressToLookUp, setAddressToLookUp] = useState<string>();
  const accessibilityOptions = ['Wheelchair accessible', 'Stroller friendly', 'Infant seats available', 'Not for back problems'];
  const accessibility = new Set(splitList(form.accessibility));
  const toggleAccessibility = (value: string) => set('accessibility', [...accessibility].includes(value) ? [...accessibility].filter((item) => item !== value).join(', ') : [...accessibility, value].join(', '));
  return <div className="experience-step-stack">
    <div className="experience-step-card">
      <div className="experience-card-heading"><div><h3>Content &amp; itinerary</h3><p>Describe what guests will experience. Include clear meeting instructions and an accurate itinerary.</p></div><Badge value={revision?.status || 'DRAFT'} /></div>
      <div className="experience-divider" />
      <div className="experience-form-grid two experience-content-grid">
        <div className="form-full">{listField(form.shortDescription, (v) => set('shortDescription', v), 'Short summary *', locked, 'Shown on listing cards. Max 160 characters.')}</div>
        <div className="form-full">{listField(form.description, (v) => set('description', v), 'Full description *', locked, 'Required for marketplace readiness.')}</div>
        <div className="form-full">{listField(form.highlights, (v) => set('highlights', v), 'Highlights (3–6) *', locked)}</div>
        {listField(form.included, (v) => set('included', v), "What's included *", locked)}
        {listField(form.notIncluded, (v) => set('notIncluded', v), "What's not included *", locked, 'One item per line. Be specific to avoid on-ground disputes.')}
        <Field label="Pickup / meeting point *" hint="Pickup window and meeting instructions."><textarea className="meeting-instructions-field" rows={3} value={form.meetingPoint} onChange={(e) => set('meetingPoint', e.target.value)} disabled={locked} placeholder="Landmark, venue or pickup instructions" /></Field>
        <Field label="End point *"><textarea className="meeting-instructions-field" rows={3} value={form.endPoint} onChange={(e) => set('endPoint', e.target.value)} disabled={locked} placeholder="Where the experience ends" /></Field>
        {listField(form.thingsToKnow, (v) => set('thingsToKnow', v), 'Things to know before the activity', locked, 'Dress code, fitness level, what to carry, weather impact.')}
        <Field label="Accessibility"><div className="experience-chip-list">{accessibilityOptions.map((option) => <button type="button" key={option} className={`experience-chip ${accessibility.has(option) ? 'active' : ''}`} onClick={() => toggleAccessibility(option)} disabled={locked}>{option}</button>)}</div></Field>
      </div>
      <section className="experience-itinerary-toggle"><Field label="Does this activity follow an itinerary?"><div className="experience-segmented"><button type="button" className={form.followItinerary ? 'active' : ''} onClick={() => set('followItinerary', true)} disabled={locked}>Yes, multiple stops</button><button type="button" className={!form.followItinerary ? 'active' : ''} onClick={() => set('followItinerary', false)} disabled={locked}>No, single location</button></div><small>Choose No for park tickets, monuments or single-spot activities. The stops section is then hidden.</small></Field></section>
      {revision && form.followItinerary && <ItinerarySection revisionId={revision.id} locked={locked} adminContext={adminContext} onRefresh={onRefresh} onError={onError} onRegisterContentSave={onRegisterContentSave} onContentDirty={onContentDirty} />}
      <details open className="advanced-details experience-advanced-content">
        <summary>Additional details and booking questions</summary>
        <section className="experience-subcard product-location-section">
          <h4>Location &amp; meeting instructions</h4>
          <div className="product-location-layout">
            <div className="experience-form-grid two">
              <Field label="Address"><input value={form.address} onChange={(e) => { setAddressToLookUp(e.target.value); set('address', e.target.value); }} disabled={locked} placeholder="Full address" /></Field>
              <Field label="Latitude"><input type="number" step="any" value={form.lat} onChange={(e) => { setAddressToLookUp(undefined); set('lat', e.target.value); }} disabled={locked} /></Field>
              <Field label="Longitude"><input type="number" step="any" value={form.lon} onChange={(e) => { setAddressToLookUp(undefined); set('lon', e.target.value); }} disabled={locked} /></Field>
            </div>
            <OnboardingLocationMap address={form.address} city={form.cityName} state={form.stateName} country={form.countryName}
              autoGeocodeAddress={!locked && addressToLookUp === form.address} interactive={!locked}
              latitude={form.lat} longitude={form.lon} searchId="product-location-search" mapLabel="Product meeting location map"
              onChange={(latitude, longitude) => { setAddressToLookUp(undefined); set('lat', latitude); set('lon', longitude); }}
              onReverseGeocode={(details: ReverseGeocodeDetails) => {
                if (details.address) set('address', details.address);
                if (details.city) set('cityName', details.city);
                if (details.state) set('stateName', details.state);
                if (details.country) set('countryName', details.country);
              }} />
          </div>
          <small className="experience-help">Search or select a result, then adjust the pin if needed. The selected location fills the address and coordinates.</small>
        </section>
        <section className="experience-subcard"><h4>Additional content</h4><div className="experience-form-grid two">{listField(form.importantInfo, (v) => set('importantInfo', v), 'Important information', locked)}{listField(form.thingsToCarry, (v) => set('thingsToCarry', v), 'Things to carry', locked)}{listField(form.safetyMeasures, (v) => set('safetyMeasures', v), 'Safety measures', locked)}{listField(form.terms, (v) => set('terms', v), 'Terms and conditions', locked)}{listField(form.howToRedeem, (v) => set('howToRedeem', v), 'How to redeem', locked)}{listField(form.additionalInfo, (v) => set('additionalInfo', v), 'Additional information', locked)}{listField(form.labels, (v) => set('labels', v), 'Internal labels', locked)}</div></section>
        {revision && <BookingQuestionsSection key={revision.id} revision={revision} locked={locked} hasDefaults={Boolean(contentSettings?.bookingQuestions.length)} onRefresh={onRefresh} onQuestionsChange={onBookingQuestionsChange} />}
      </details>
    </div>
  </div>;
}

type ItineraryStop = { id?: string; stopName: string; stopType: string; stayDurationMinutes: string; travelTimeToNextMinutes: string; ticketPolicy: string; replacementStop: string };

function emptyItineraryStop(): ItineraryStop { return { stopName: '', stopType: 'guided', stayDurationMinutes: '', travelTimeToNextMinutes: '', ticketPolicy: '', replacementStop: '' }; }

export function ItinerarySection({ revisionId, locked, adminContext = false, onRefresh, onError, onRegisterContentSave, onContentDirty }: { onRegisterContentSave?: WizardStepProps['onRegisterContentSave']; onContentDirty?: () => void; revisionId: string; locked: boolean; adminContext?: boolean; onRefresh: () => Promise<void>; onError: (message: string) => void }) {
  const [stops, setStops] = useState<ItineraryStop[]>([]); const [busy, setBusy] = useState(false); const [loaded, setLoaded] = useState(false);
  const savedStops = useRef<ItineraryStop[]>([]);
  const path = adminContext ? `/admin/product-revisions/${revisionId}/itinerary` : `/vendor/itinerary/${revisionId}`;
  useEffect(() => {
    let active = true;
    setLoaded(false);
    api.request<Array<Record<string, unknown>>>(path).then((items) => {
      if (!active) return;
      const loadedStops = items.map((item) => ({ id: String(item.id), stopName: String(item.stopName || ''), stopType: String(item.stopType || 'ACTIVITY'), stayDurationMinutes: item.stayDurationMinutes == null ? '' : String(item.stayDurationMinutes), travelTimeToNextMinutes: item.travelTimeToNextMinutes == null ? '' : String(item.travelTimeToNextMinutes), ticketPolicy: String(item.ticketPolicy || ''), replacementStop: String(item.replacementStop || '') }));
      savedStops.current = loadedStops;
      setStops(loadedStops);
      setLoaded(true);
    }).catch((e) => { if (active) onError(e instanceof Error ? e.message : String(e)); });
    return () => { active = false; };
  }, [path, onError]);
  function update(index: number, key: keyof ItineraryStop, value: string) { onContentDirty?.(); setStops((current) => current.map((stop, stopIndex) => stopIndex === index ? { ...stop, [key]: value } : stop)); }
  async function save(intent: 'draft' | 'continue' = 'continue', refresh = true) {
    if (!loaded && intent === 'draft') return 'saved';

    const unnamedIndex = stops.findIndex((stop) => !stop.stopName.trim());
    if (unnamedIndex !== -1 && intent === 'draft') return 'incomplete';

    const validationError = !loaded ? 'Wait for the itinerary to finish loading.'
      : !stops.length && intent === 'continue' ? 'Add at least one named itinerary stop before continuing.'
      : unnamedIndex !== -1 ? `Name itinerary stop ${unnamedIndex + 1} before continuing.` : '';
    if (validationError) {
      onError(validationError);
      return 'failed';
    }
    if (stops === savedStops.current) return 'saved';

    setBusy(true);
    try {
      await api.request(path, { method: 'PUT', body: JSON.stringify({ stops: stops.map(({ id: _id, ...stop }) => ({ ...stop, stayDurationMinutes: stop.stayDurationMinutes || undefined, travelTimeToNextMinutes: stop.travelTimeToNextMinutes || undefined })) }) });
      savedStops.current = stops;
      if (refresh) await onRefresh();
      return 'saved';
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
      return 'failed';
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    onRegisterContentSave?.((intent) => save(intent, false));
    return () => onRegisterContentSave?.(null);
  }, [onRegisterContentSave, stops, loaded, path, onError]);
  return <section className="experience-subcard itinerary-section"><div className="experience-card-heading"><div><h4>Itinerary stops</h4><p>In visiting order.</p></div>{!locked && <button type="button" className="btn small" disabled={busy || !loaded} onClick={() => { onContentDirty?.(); setStops((current) => [...current, emptyItineraryStop()]); }}>+ Add stop</button>}</div>{loaded && <div className="itinerary-table-wrap"><table className="itinerary-table"><thead><tr><th>#</th><th>Stop</th><th>Nature of stop</th><th>Time at stop</th><th>Travel to next</th><th>Ticket</th><th /></tr></thead><tbody>{stops.map((stop, index) => <tr key={stop.id || index}><td>{index + 1}</td><td><input value={stop.stopName} disabled={locked} onChange={(e) => update(index, 'stopName', e.target.value)} placeholder="Meeting point or attraction" /></td><td><select value={stop.stopType} disabled={locked} onChange={(e) => update(index, 'stopType', e.target.value)}><option value="entry">Entry</option><option value="guided">Guided</option><option value="free_time">Free time</option><option value="photo">Photo stop</option><option value="pass_by">Pass by</option><option value="MEETING_POINT">Meeting point (legacy)</option><option value="ACTIVITY">Activity (legacy)</option><option value="MEAL">Meal (legacy)</option><option value="TRANSFER">Transfer (legacy)</option><option value="ATTRACTION">Attraction (legacy)</option><option value="FREE_TIME">Free time (legacy)</option></select></td><td><input type="number" min="0" value={stop.stayDurationMinutes} disabled={locked} onChange={(e) => update(index, 'stayDurationMinutes', e.target.value)} placeholder="min" /></td><td><input type="number" min="0" value={stop.travelTimeToNextMinutes} disabled={locked} onChange={(e) => update(index, 'travelTimeToNextMinutes', e.target.value)} placeholder="min" /></td><td><input value={stop.ticketPolicy} disabled={locked} onChange={(e) => update(index, 'ticketPolicy', e.target.value)} placeholder="Included / own expense" /></td><td>{!locked && <button type="button" className="link-button" onClick={() => { onContentDirty?.(); setStops((current) => current.filter((_, stopIndex) => stopIndex !== index)); }}>Remove</button>}</td></tr>)}</tbody></table></div>}{loaded && !stops.length && <p className="experience-help">No itinerary stops yet. Add only supplier-confirmed stops.</p>}{loaded && <details className="advanced-details"><summary>Replacement stops (optional)</summary><div className="experience-advanced-content">{stops.map((stop, index) => <Field key={stop.id || index} label={`${index + 1}. ${stop.stopName || 'Unnamed stop'}`} hint="Use only a supplier-confirmed replacement."><input value={stop.replacementStop} disabled={locked} onChange={(e) => update(index, 'replacementStop', e.target.value)} placeholder="If unavailable" /></Field>)}</div></details>}{!locked && <div className="experience-footer-actions"><button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save itinerary'}</button></div>}<p className="experience-help">Replacement stop if one is closed: <b>Enter a supplier-confirmed replacement.</b></p></section>;
}

export function MediaSection({ revision, locked, onRefresh, onError }: { revision: NonNullable<WizardStepProps['snapshot']['revision']>; locked: boolean; onRefresh: () => Promise<void>; onError: (message: string) => void }) {
  const [kind, setKind] = useState<'IMAGE' | 'VIDEO'>('IMAGE');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [mediaError, setMediaError] = useState('');
  const [validating, setValidating] = useState(false);
  const [fileDetails, setFileDetails] = useState('');
  const selectionSequence = useRef(0);
  const [busy, setBusy] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<NonNullable<typeof revision.media>[number] | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  useEffect(() => () => { selectionSequence.current += 1; }, []);
  async function selectFile(next: File | null) {
    const sequence = ++selectionSequence.current;
    setMediaError(''); setFile(null); setPreviewUrl(''); setFileDetails(''); setValidating(false);
    if (!next) return;
    setValidating(true);
    try {
      const prepared = await prepareProductPhoto(next);
      if (sequence !== selectionSequence.current) return;
      const inputSize = (next.size / 1024 / 1024).toFixed(2);
      const uploadSize = (prepared.file.size / 1024 / 1024).toFixed(2);
      setFile(prepared.file);
      setPreviewUrl(URL.createObjectURL(prepared.file));
      setFileDetails(`${next.name} · ${prepared.width} × ${prepared.height} px · ${inputSize} MB original, ${uploadSize} MB to upload · Ready to upload`);
    } catch (e) {
      if (sequence === selectionSequence.current) setMediaError(e instanceof Error ? e.message : String(e));
    } finally {
      if (sequence === selectionSequence.current) setValidating(false);
    }
  }
  async function run(action: () => Promise<void>) { setBusy(true); setMediaError(''); try { await action(); } catch (e) { const message = e instanceof Error ? e.message : String(e); setMediaError(message); onError(message); } finally { setBusy(false); } }
  async function validateExternalImage(urlValue: string) {
    if (kind !== 'IMAGE') return;
    await new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => image.naturalWidth >= PRODUCT_PHOTO_MIN_WIDTH && image.naturalHeight >= PRODUCT_PHOTO_MIN_HEIGHT ? resolve() : reject(new Error('External images must be at least 1500 × 1000 px.'));
      image.onerror = () => reject(new Error('The external image could not be loaded. Check the URL or upload the image file instead.'));
      image.src = urlValue;
    });
  }
  async function removeMedia() {
    if (!removeTarget) return;
    await run(async () => {
      await api.request(`/product-revisions/${revision.id}/media/${removeTarget.id}`, { method: 'DELETE' });
      await onRefresh();
      setRemoveTarget(null);
    });
  }
  async function reorderMedia(mediaId: string, direction: -1 | 1) {
    const media = [...(revision.media || [])].sort((a, b) => a.rank - b.rank);
    const index = media.findIndex((item) => item.id === mediaId);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= media.length) return;
    const reordered = [...media];
    [reordered[index], reordered[nextIndex]] = [reordered[nextIndex], reordered[index]];
    await run(async () => {
      await Promise.all(reordered.map((item, rank) => api.request(`/product-revisions/${revision.id}/media/${item.id}`, { method: 'PATCH', body: JSON.stringify({ rank: rank + 1 }) })));
      await onRefresh();
    });
  }
  return <section className="experience-step-card">
    <div className="experience-card-heading"><div><h3>Photos &amp; video</h3><p>Cover every major stop and the transport used. First image is the cover.</p></div><div className="experience-header-actions">{!locked && <button type="button" className="btn small" disabled={busy || kind !== 'IMAGE'} onClick={() => uploadInputRef.current?.click()}>Upload</button>}<span className="experience-pill">{revision.media?.length || 0} assets</span></div></div><div className="experience-notice">Upload JPEG, PNG, WebP or HEIC/HEIF originals up to {PRODUCT_PHOTO_SOURCE_MAX_MB} MB. Voya converts iPhone HEIC photos to JPEG and resizes and compresses uploads for you. Use photos at least {PRODUCT_PHOTO_MIN_WIDTH} × {PRODUCT_PHOTO_MIN_HEIGHT} px and avoid watermarks or generic destination shots.{" "}<a href={`${import.meta.env.BASE_URL}third-party/heic-decoder.txt`} target="_blank" rel="noreferrer">HEIC decoder license</a></div>
    {!revision.media?.some((media) => media.kind === 'IMAGE') && <p id="photo-step-next-hint" className="experience-step-requirement" role="note">Add at least one qualifying image to enable Next.</p>}
    {mediaError && <div id="media-upload-error" className="media-local-error" role="alert">{mediaError}</div>}
    {validating && <p role="status">Preparing photo…</p>}
    {fileDetails && <p className="media-selected-detail" role="status">{fileDetails}</p>}
    <div className="media-preview-grid">{revision.media?.slice().sort((a, b) => a.rank - b.rank).map((media, index, ordered) => <div className="media-preview-card" key={media.id}>{media.externalUrl && media.kind === 'IMAGE' ? <img src={media.externalUrl} alt={media.description || 'Experience media'} loading="lazy" /> : media.externalUrl ? <a className="media-placeholder" href={media.externalUrl} target="_blank" rel="noreferrer">Open external {media.kind.toLowerCase()}</a> : media.kind === 'VIDEO' ? <video src={`${API_BASE}/files/public/${media.fileAssetId}/content`} controls /> : <img src={`${API_BASE}/files/public/${media.fileAssetId}/content`} alt={media.description || 'Experience media'} />}{!locked && <div className="media-preview-footer"><div><small><span className="experience-pill success">{index === 0 ? 'Cover' : `Photo ${index + 1}`}</span> {media.kind} · {media.description || 'No description'}{media.sourceType ? ` · ${media.sourceType}` : ''}</small>{media.sourceUrl && <a href={media.sourceUrl} target="_blank" rel="noreferrer">Source</a>}{media.rightsNote && <small>{media.rightsNote}</small>}</div><div className="media-order-actions"><button type="button" className="link-button" disabled={busy || index === 0} onClick={() => void reorderMedia(media.id, -1)} aria-label={`Move ${media.description || 'media'} up`}>↑</button><button type="button" className="link-button" disabled={busy || index === ordered.length - 1} onClick={() => void reorderMedia(media.id, 1)} aria-label={`Move ${media.description || 'media'} down`}>↓</button><button type="button" className="link-button" disabled={busy} onClick={() => setRemoveTarget(media)}>Remove</button></div></div>}</div>)}{file && previewUrl && <div className="media-preview-card media-upload-preview" aria-label="Selected image preview"><img src={previewUrl} alt="Selected upload preview" /><div className="media-preview-footer"><small>Selected image preview · {file.name}</small></div></div>}</div>
    {!locked && <div className="experience-subcard media-entry"><h4>{revision.media?.length ? 'Add another asset' : 'Add an asset'}</h4>{revision.media?.length ? <p className="experience-help">Your saved assets are shown above. These empty fields are only for adding another image or video.</p> : null}<div className="experience-form-grid two"><Field label="Media type"><select value={kind} disabled={busy} onChange={(e) => { const next = e.target.value as 'IMAGE' | 'VIDEO'; setKind(next); if (next === 'VIDEO') selectFile(null); }}><option value="IMAGE">Image</option><option value="VIDEO">Video link</option></select></Field><Field label={`External ${kind === 'VIDEO' ? 'video' : 'image'} URL`} hint={kind === 'IMAGE' ? 'Use a direct image URL at least 1500 × 1000 px.' : undefined}><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></Field>{kind === 'IMAGE' ? <Field label="Upload a photo"><input ref={uploadInputRef} type="file" disabled={busy} accept={PRODUCT_PHOTO_ACCEPT} aria-describedby={mediaError ? 'media-upload-error' : undefined} onChange={(e) => { void selectFile(e.target.files?.[0] || null); }} /></Field> : <p className="experience-help">Video uploads are not enabled by the current API. Add a YouTube, Vimeo, or hosted MP4 URL.</p>}<Field label="Description"><input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={`What does this ${kind === 'VIDEO' ? 'video' : 'image'} show?`} /></Field></div><div className="experience-footer-actions"><button type="button" className="btn" disabled={busy || !url} onClick={() => void run(async () => { await validateExternalImage(url); await api.request(`/product-revisions/${revision.id}/media`, { method: 'POST', body: JSON.stringify({ kind, externalUrl: url, sourceType: kind === 'IMAGE' ? 'MANUAL_URL' : 'MANUAL_VIDEO', sourceUrl: url, rightsStatus: kind === 'IMAGE' ? 'PENDING_REVIEW' : undefined, rightsNote: kind === 'IMAGE' ? 'Verify source rights before publishing.' : undefined, description }) }); setUrl(''); setDescription(''); await onRefresh(); })}>Add external {kind === 'VIDEO' ? 'video' : 'image'}</button>{kind === 'IMAGE' && <button type="button" className="btn primary" disabled={busy || validating || !file} onClick={() => void run(async () => { const body = new FormData(); body.append('file', file!); body.append('kind', 'IMAGE'); body.append('description', description); await api.request(`/product-revisions/${revision.id}/media/upload`, { method: 'POST', body }); void selectFile(null); if (uploadInputRef.current) uploadInputRef.current.value = ''; setDescription(''); await onRefresh(); })}>{busy ? 'Uploading…' : 'Upload image'}</button>}</div></div>}
    {removeTarget && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setRemoveTarget(null); }}><div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="remove-media-title" onMouseDown={(event) => event.stopPropagation()}><div className="modal-head"><div><h3 id="remove-media-title">Remove media?</h3><p className="muted">This asset will be removed from the product draft.</p></div><button type="button" className="modal-close" disabled={busy} onClick={() => setRemoveTarget(null)} aria-label="Close confirmation">×</button></div><p>Remove “{removeTarget.description || `${removeTarget.kind.toLowerCase()} asset`}” from this experience?</p><div className="modal-actions"><button type="button" className="btn" disabled={busy} onClick={() => setRemoveTarget(null)}>Cancel</button><button type="button" className="btn primary" disabled={busy} onClick={() => void removeMedia()}>{busy ? 'Removing…' : 'Remove media'}</button></div></div></div>}
  </section>;
}

function BookingQuestionsSection({ revision, locked, hasDefaults, onRefresh, onQuestionsChange }: {
  revision: ProductRevision;
  locked: boolean;
  hasDefaults: boolean;
  onRefresh: () => Promise<void>;
  onQuestionsChange: BookingQuestionsChange;
}) {
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [type, setType] = useState('TEXT');
  const [required, setRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seedRequested = useRef(false);
  const questions = revision.bookingQuestions || [];
  const path = `/product-revisions/${revision.id}/booking-questions`;

  useEffect(() => {
    if (locked || !hasDefaults || questions.length || seedRequested.current) return;
    seedRequested.current = true;
    setBusy(true);
    void api.request<BookingQuestions>(`${path}/defaults`, { method: 'POST' })
      .then((saved) => onQuestionsChange(revision.id, saved))
      .catch((e) => setError(`Could not add the default booking questions. ${e instanceof Error ? e.message : String(e)}`))
      .finally(() => setBusy(false));
  }, [hasDefaults, locked, onQuestionsChange, path, questions.length, revision.id]);

  async function saveQuestion(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const newCode = code.trim();
    const newLabel = label.trim();
    if (!newCode || !newLabel) return;
    if (questions.some((question) => question.code === newCode)) {
      setError('Question code already exists on this revision');
      return;
    }
    await saveQuestion(async () => {
      await api.request(path, {
        method: 'POST',
        body: JSON.stringify({ code: newCode, label: newLabel, type, required, rank: questions.length }),
      });
      setCode('');
      setLabel('');
    });
  }

  return <section className="experience-step-card">
    <div className="experience-card-heading">
      <div><h3>Booking questions</h3><p>Capture structured traveller information at booking time.</p></div>
      <span className="experience-pill">{questions.length} questions</span>
    </div>
    {error && <div className="alert error" role="alert">{error}</div>}
    {questions.map((question) => <div className="question-row" key={question.id}>
      <div><b>{question.label}</b><small>{question.code} · {question.type} · {question.required ? 'Required' : 'Optional'}</small></div>
      {!locked && <button type="button" className="link-button" disabled={busy} onClick={() => void saveQuestion(async () => {
        await api.request(`/booking-questions/${question.id}`, { method: 'DELETE' });
      })}>Archive</button>}
    </div>)}
    {!locked && <div className="experience-subcard">
      <div className="experience-form-grid three">
        <Field label="Code"><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="hotel_name" /></Field>
        <Field label="Label"><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Hotel name" /></Field>
        <Field label="Type"><select value={type} onChange={(e) => setType(e.target.value)}><option>TEXT</option><option>NUMBER</option><option>BOOLEAN</option><option>SELECT</option></select></Field>
      </div>
      <label className="wizard-check"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required</label>
      <button type="button" className="btn" disabled={busy || !code.trim() || !label.trim()} onClick={() => void add()}>Add question</button>
    </div>}
  </section>;
}
