import { useAppUpdateBlock } from '../../updates/updateBlockers';
import { PRODUCT_PHOTO_MIN_HEIGHT, PRODUCT_PHOTO_MIN_WIDTH, PRODUCT_PHOTO_UPLOAD_MINIMUM } from '../../../../activity-saas-backend/src/common/product-photo';
import SuggestedPhotos from './SuggestedPhotos';
import IllustrationPicker from './IllustrationPicker';
import PhotoAdjustment, { ReplacePhoto, type PreparedPhoto } from './PhotoAdjustment';
import { type PhotoCrop, prepareProductPhoto, PRODUCT_PHOTO_ACCEPT, PRODUCT_PHOTO_SOURCE_MAX_MB } from './prepareProductPhoto';
import VendorItineraryField from './VendorItineraryField';
import { loadItinerary } from './vendorItinerary';
import { useInlineValidation, type FieldErrors } from './inline-validation';
import VendorListingFields from './VendorListingFields';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { API_BASE, api } from '../../api';
import { OnboardingLocationMap, type ReverseGeocodeDetails } from '../OnboardingLocationMap';
import { Badge, Field, FieldFeedback } from '../Ui';
import { splitList, type ActivityBookingQuestionDefault, type WizardStepProps } from './types';

function listField(value: string, set: (value: string) => void, label: string, disabled: boolean, hint = 'One item per line', error?: string) {
  return <Field label={label} hint={hint} error={error}><textarea rows={2} value={value} onChange={(e) => set(e.target.value)} disabled={disabled} /></Field>;
}

export default function ExperienceStep({ snapshot, locked, singleProduct, editorV2, fieldErrors, adminContext = false, revisionForm: form, onRevisionChange: set, onError, onRefresh, contentSettings, onRegisterContentSave, onContentDirty, children }: WizardStepProps & { children?: ReactNode }) {
  const revision = snapshot.revision;
  const overnight = form.overnight || { nights: '', stayType: '', meals: [] };
  const [advancedOpen, setAdvancedOpen] = useState(() => !!form.itinerary?.text || Number(overnight.nights) > 0);
  const accessibilityOptions = ['Wheelchair accessible', 'Stroller friendly', 'Infant seats available', 'Not for back problems'];
  const accessibility = new Set(splitList(form.accessibility));
  const toggleAccessibility = (value: string) => set('accessibility', [...accessibility].includes(value) ? [...accessibility].filter((item) => item !== value).join(', ') : [...accessibility, value].join(', '));
  const accessibilityField = <fieldset className="field listing-choice-group">
    <legend>Accessibility</legend>
    <div className="experience-chip-list">
      {accessibilityOptions.map(option => <button type="button" key={option}
        className={`experience-chip ${accessibility.has(option) ? 'active' : ''}`} aria-pressed={accessibility.has(option)}
        onClick={() => toggleAccessibility(option)} disabled={locked}>{option}</button>)}
    </div>
  </fieldset>;
  const itinerary = <>
    <fieldset className="field listing-choice-group experience-itinerary-toggle">
      <legend>Does this activity follow an itinerary?</legend>
      <div className="experience-segmented">
        <button type="button" className={form.followItinerary ? 'active' : ''} aria-pressed={form.followItinerary}
          onClick={() => set('followItinerary', true)} disabled={locked}>Yes, multiple stops</button>
        <button type="button" className={!form.followItinerary ? 'active' : ''} aria-pressed={!form.followItinerary}
          onClick={() => set('followItinerary', false)} disabled={locked}>No, single location</button>
      </div>
      <small>Choose No for park tickets, monuments or single-spot activities. The stops section is then hidden.</small>
    </fieldset>
    {revision && form.followItinerary && <ItinerarySection revisionId={revision.id} locked={locked} singleProduct={singleProduct}
      adminContext={adminContext} onRefresh={onRefresh} onError={onError}
      onRegisterContentSave={onRegisterContentSave} onContentDirty={onContentDirty} />}
  </>;
  const additionalContent = <section className="experience-subcard"><h4>Additional content</h4><div className="experience-form-grid two">{!editorV2 && listField(form.description, (v) => set('description', v), 'Full description *', locked, 'Required for marketplace readiness.', fieldErrors?.description)}{listField(form.importantInfo, (v) => set('importantInfo', v), 'Important information', locked)}{listField(form.thingsToCarry, (v) => set('thingsToCarry', v), 'Things to carry', locked)}{listField(form.safetyMeasures, (v) => set('safetyMeasures', v), 'Safety measures', locked)}{listField(form.terms, (v) => set('terms', v), 'Terms and conditions', locked)}{listField(form.howToRedeem, (v) => set('howToRedeem', v), 'How to redeem', locked)}{listField(form.additionalInfo, (v) => set('additionalInfo', v), 'Additional information', locked)}{listField(form.labels, (v) => set('labels', v), 'Internal labels', locked)}</div></section>;
  const questions = revision && <BookingQuestionsSection revision={revision} locked={locked} defaults={contentSettings?.bookingQuestions || []} onRefresh={async () => { await onRefresh(); }} onError={onError} />;
  if (editorV2) return <div className="experience-step-stack vendor-listing-details">
    <VendorListingFields adminContext={adminContext} revisionForm={form} onRevisionChange={set} locked={locked} fieldErrors={fieldErrors} />
    {children}
    <details className="advanced-details vendor-listing-advanced" open={advancedOpen}
      onToggle={event => setAdvancedOpen(event.currentTarget.open)}>
      <summary>Advanced · Itinerary stops, overnight stays and accessibility</summary>
      <div className="vendor-advanced-fields">
        <VendorItineraryField value={form.itinerary ?? loadItinerary([])} errors={fieldErrors} locked={locked}
          onChange={value => set('itinerary', value)} />
        <div className="experience-form-grid three">
          <Field label="Nights (overnight / multi-day only)" error={fieldErrors?.overnight}>
            <input type="number" min="0" max="30" value={overnight.nights}
              onChange={event => set('overnight', { ...overnight, nights: event.target.value })} disabled={locked} />
          </Field>
          {Number(overnight.nights) > 0 && <>
            <Field label="Stay type">
              <input value={overnight.stayType} placeholder="Tent, homestay, houseboat…"
                onChange={event => set('overnight', { ...overnight, stayType: event.target.value })} disabled={locked} />
            </Field>
            <fieldset className="field listing-choice-group">
              <legend>Meals offered</legend>
              <div className="product-tags">{['Veg', 'Non-veg', 'Jain', 'Vegan'].map(meal => {
                const selected = overnight.meals.includes(meal);
                return <button type="button" key={meal} aria-pressed={selected}
                  className={'product-tag ' + (selected ? 'selected' : '')} disabled={locked}
                  onClick={() => set('overnight', { ...overnight, meals: selected ? overnight.meals.filter(value => value !== meal) : [...overnight.meals, meal] })}>{meal}</button>;
              })}</div>
            </fieldset>
          </>}
        </div>
        {accessibilityField}
        {questions}
        {additionalContent}
      </div>
    </details>
  </div>;

  return <div className="experience-step-stack">
    <div className="experience-step-card">
      <div className="experience-card-heading"><div><h3>Content &amp; itinerary</h3><p>Describe what guests will experience. Include clear meeting instructions and an accurate itinerary.</p></div><Badge value={revision?.status || 'DRAFT'} /></div>
      <div className="experience-divider" />
      <div className="experience-form-grid two experience-content-grid">
        <div className="form-full">{listField(form.shortDescription, value => set('shortDescription', value), 'Short summary *', locked, 'Shown on listing cards. Max 160 characters.', fieldErrors?.shortDescription)}</div>
        <div className="form-full">{listField(form.highlights, value => set('highlights', value), 'Highlights (3–6) *', locked, 'One item per line', fieldErrors?.highlights)}</div>
        {listField(form.included, value => set('included', value), "What's included *", locked, 'One item per line', fieldErrors?.included)}
        {listField(form.notIncluded, value => set('notIncluded', value), "What's not included *", locked, 'One item per line.', fieldErrors?.notIncluded)}
        <Field label="Pickup / meeting point *" error={fieldErrors?.meetingPoint} hint="Pickup window and meeting instructions."><textarea className="meeting-instructions-field" rows={3} value={form.meetingPoint} onChange={(e) => set('meetingPoint', e.target.value)} disabled={locked} placeholder="Landmark, venue or pickup instructions" /></Field>
        <Field label="End point *" error={fieldErrors?.endPoint}><textarea className="meeting-instructions-field" rows={3} value={form.endPoint} onChange={(e) => set('endPoint', e.target.value)} disabled={locked} placeholder="Where the experience ends" /></Field>
        {listField(form.thingsToKnow, (v) => set('thingsToKnow', v), 'Things to know before the activity', locked, 'Dress code, fitness level, what to carry, weather impact.')}
        {accessibilityField}
      </div>
      {itinerary}
      <details open className="advanced-details experience-advanced-content">
        <summary>Additional details and booking questions</summary>
        <section className="experience-subcard product-location-section"><h4>Location &amp; meeting instructions</h4><div className="product-location-layout"><div className="experience-form-grid two"><Field label="Address"><input value={form.address} onChange={(e) => set('address', e.target.value)} disabled={locked} placeholder="Full address" /></Field><Field label="Latitude"><input type="number" step="any" value={form.lat} onChange={(e) => set('lat', e.target.value)} disabled={locked} /></Field><Field label="Longitude"><input type="number" step="any" value={form.lon} onChange={(e) => set('lon', e.target.value)} disabled={locked} /></Field></div><OnboardingLocationMap address={form.address} city={form.cityName} state={form.stateName} country={form.countryName} autoGeocodeAddress={!locked} interactive={!locked} latitude={form.lat} longitude={form.lon} searchId="product-location-search" mapLabel="Product meeting location map" onChange={(latitude, longitude) => { set('lat', latitude); set('lon', longitude); }} onReverseGeocode={(details: ReverseGeocodeDetails) => { if (details.address) set('address', details.address); if (details.city) set('cityName', details.city); if (details.state) set('stateName', details.state); if (details.country) set('countryName', details.country); }} /></div><small className="experience-help">Search or select a result, then adjust the pin if needed. The selected location fills the address and coordinates.</small></section>
        {additionalContent}
        {questions}
      </details>
    </div>
  </div>;
}

type ItineraryStop = { id?: string; stopName: string; stopType: string; stayDurationMinutes: string; travelTimeToNextMinutes: string; ticketPolicy: string; replacementStop: string };

function emptyItineraryStop(): ItineraryStop { return { stopName: '', stopType: 'guided', stayDurationMinutes: '', travelTimeToNextMinutes: '', ticketPolicy: '', replacementStop: '' }; }

export function ItinerarySection({ revisionId, locked, singleProduct, adminContext = false, onRefresh, onError, onRegisterContentSave, onContentDirty }: { onRegisterContentSave?: WizardStepProps['onRegisterContentSave']; onContentDirty?: () => void; revisionId: string; locked: boolean; singleProduct?: boolean; adminContext?: boolean; onRefresh: () => Promise<void>; onError: (message: string) => void }) {
  const [stops, setStops] = useState<ItineraryStop[]>([]); const [busy, setBusy] = useState(false); const [loaded, setLoaded] = useState(false);
  useEffect(() => { let active = true; const path = adminContext ? `/admin/product-revisions/${revisionId}/itinerary` : `/vendor/itinerary/${revisionId}`; api.request<Array<Record<string, unknown>>>(path).then((items) => { if (active) { setStops(items.map((item) => ({ id: String(item.id), stopName: String(item.stopName || ''), stopType: String(item.stopType || 'ACTIVITY'), stayDurationMinutes: item.stayDurationMinutes == null ? '' : String(item.stayDurationMinutes), travelTimeToNextMinutes: item.travelTimeToNextMinutes == null ? '' : String(item.travelTimeToNextMinutes), ticketPolicy: String(item.ticketPolicy || ''), replacementStop: String(item.replacementStop || '') }))); setLoaded(true); } }).catch((e) => onError(e instanceof Error ? e.message : String(e))); return () => { active = false; }; }, [revisionId, adminContext, onError]);
  function update(index: number, key: keyof ItineraryStop, value: string) { onContentDirty?.(); setStops((current) => current.map((stop, stopIndex) => stopIndex === index ? { ...stop, [key]: value } : stop)); }
  const itineraryRef = useRef<HTMLElement>(null);
  const errors: FieldErrors = {};
  if (stops.length < (singleProduct ? 2 : 1)) errors.stops = singleProduct ? 'Add at least two itinerary stops.' : 'Add at least one itinerary stop.';
  stops.forEach((stop, index) => {
    if (!stop.stopName.trim()) errors['name-' + index] = 'Enter the stop name.';
    if (singleProduct && !(Number(stop.stayDurationMinutes) > 0)) errors['stay-' + index] = 'Enter a positive stay duration.';
  });
  const validation = useInlineValidation(errors, itineraryRef);
  async function save(refresh = true): Promise<boolean> {
    if (!loaded) { onError('Wait for the itinerary to finish loading.'); return false; }
    if (!validation.check()) {
      const advanced = itineraryRef.current?.closest('details');
      if (advanced) advanced.open = true;
      return false;
    }
    setBusy(true); try { const path = adminContext ? `/admin/product-revisions/${revisionId}/itinerary` : `/vendor/itinerary/${revisionId}`; await api.request(path, { method: 'PUT', body: JSON.stringify({ stops: stops.map(({ id: _id, ...stop }) => ({ ...stop, stayDurationMinutes: stop.stayDurationMinutes || undefined, travelTimeToNextMinutes: stop.travelTimeToNextMinutes || undefined })) }) }); if (refresh) await onRefresh(); return true; } catch (e) { onError(e instanceof Error ? e.message : String(e)); return false; } finally { setBusy(false); } }
  useEffect(() => { onRegisterContentSave?.(() => save(false)); return () => onRegisterContentSave?.(null); }, [onRegisterContentSave, stops, loaded, revisionId, adminContext]);
  return <section ref={itineraryRef} className="experience-subcard itinerary-section"><div className="experience-card-heading"><div><h4>Itinerary stops</h4><p>In visiting order.</p></div>{!locked && <div><FieldFeedback error={validation.error('stops')}><button type="button" className="btn small" disabled={busy || !loaded} onClick={() => { onContentDirty?.(); setStops((current) => [...current, emptyItineraryStop()]); }}>+ Add stop</button></FieldFeedback></div>}</div>{loaded && <div className="itinerary-table-wrap"><table className="itinerary-table"><thead><tr><th>#</th><th>Stop</th><th>Nature of stop</th><th>Time at stop</th><th>Travel to next</th><th>Ticket</th><th /></tr></thead><tbody>{stops.map((stop, index) => <tr key={stop.id || index}><td>{index + 1}</td><td><FieldFeedback error={validation.error("name-" + index)}><input aria-label={"Stop name " + (index + 1)} value={stop.stopName} disabled={locked} onChange={(e) => update(index, 'stopName', e.target.value)} placeholder="Meeting point or attraction" /></FieldFeedback></td><td><select value={stop.stopType} disabled={locked} onChange={(e) => update(index, 'stopType', e.target.value)}><option value="entry">Entry</option><option value="guided">Guided</option><option value="free_time">Free time</option><option value="photo">Photo stop</option><option value="pass_by">Pass by</option><option value="MEETING_POINT">Meeting point (legacy)</option><option value="ACTIVITY">Activity (legacy)</option><option value="MEAL">Meal (legacy)</option><option value="TRANSFER">Transfer (legacy)</option><option value="ATTRACTION">Attraction (legacy)</option><option value="FREE_TIME">Free time (legacy)</option></select></td><td><FieldFeedback error={validation.error("stay-" + index)}><input aria-label={"Time at stop " + (index + 1)} type="number" min="0" value={stop.stayDurationMinutes} disabled={locked} onChange={(e) => update(index, 'stayDurationMinutes', e.target.value)} placeholder="min" /></FieldFeedback></td><td><input type="number" min="0" value={stop.travelTimeToNextMinutes} disabled={locked} onChange={(e) => update(index, 'travelTimeToNextMinutes', e.target.value)} placeholder="min" /></td><td><input value={stop.ticketPolicy} disabled={locked} onChange={(e) => update(index, 'ticketPolicy', e.target.value)} placeholder="Included / own expense" /></td><td>{!locked && <button type="button" className="link-button" onClick={() => { onContentDirty?.(); setStops((current) => current.filter((_, stopIndex) => stopIndex !== index)); }}>Remove</button>}</td></tr>)}</tbody></table></div>}{loaded && !stops.length && <p className="experience-help">No itinerary stops yet. Add only supplier-confirmed stops.</p>}{loaded && <details className="advanced-details"><summary>Replacement stops (optional)</summary><div className="experience-advanced-content">{stops.map((stop, index) => <Field key={stop.id || index} label={`${index + 1}. ${stop.stopName || 'Unnamed stop'}`} hint="Use only a supplier-confirmed replacement."><input value={stop.replacementStop} disabled={locked} onChange={(e) => update(index, 'replacementStop', e.target.value)} placeholder="If unavailable" /></Field>)}</div></details>}{!locked && <div className="experience-footer-actions"><button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save itinerary'}</button></div>}<p className="experience-help">Replacement stop if one is closed: <b>Enter a supplier-confirmed replacement.</b></p></section>;
}

export function MediaSection({ form, revision, locked, editorV2, onRefresh, onError, onUploadBusyChange, onRegisterPhotoSave }: {
  editorV2?: boolean;
  form?: WizardStepProps['revisionForm'];
  revision: NonNullable<WizardStepProps['snapshot']['revision']>;
  locked: boolean;
  onRefresh: () => Promise<void>;
  onError: (message: string) => void;
  onUploadBusyChange?: (busy: boolean) => void;
  onRegisterPhotoSave?: (save: (() => Promise<boolean>) | null) => void;
}) {
  const [kind, setKind] = useState<'IMAGE' | 'VIDEO'>('IMAGE');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  type UploadItem = {
    id: string;
    file: File;
    error?: string;
    preview?: PreparedPhoto;
    ready?: File;
    crop?: PhotoCrop;
  };
  const [batch, setBatch] = useState<UploadItem[]>([]);
  const [reviewPhotos, setReviewPhotos] = useState(() =>
    window.matchMedia?.('(max-width: 640px), (hover: none) and (pointer: coarse)').matches ?? false,
  );
  const [batchStatus, setBatchStatus] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [mediaError, setMediaError] = useState('');
  const [validating, setValidating] = useState(false);
  const [fileDetails, setFileDetails] = useState('');
  const selectionSequence = useRef(0);
  const [busy, setBusy] = useState(false);
  const uploadInFlight = useRef(false);
  const [removeTarget, setRemoveTarget] = useState<NonNullable<typeof revision.media>[number] | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  // Resolve local reviews and failed uploads before allowing the online selection to save.
  const hasPendingUploads = batch.length > 0;
  useAppUpdateBlock(busy || validating ? 'busy' : hasPendingUploads || file ? 'editing' : false);
  useEffect(() => {
    if (!hasPendingUploads || !onRegisterPhotoSave) return;
    onRegisterPhotoSave(async () => {
      setMediaError('Please upload or dismiss your pending photos before continuing.');
      return false;
    });
    return () => onRegisterPhotoSave(null);
  }, [hasPendingUploads, onRegisterPhotoSave]);

  async function selectFile(next: File | null) {
    const sequence = ++selectionSequence.current;
    setMediaError(''); setFile(null); setPreviewUrl(''); setFileDetails(''); setValidating(false);
    if (!next) return;
    const size = (next.size / 1024 / 1024).toFixed(2);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(next.type)) { setMediaError('Choose a JPEG, PNG or WebP image.'); return; }
    const maxMiB = editorV2 ? 30 : 10;
    if ((!editorV2 && next.size < 1024 * 1024) || next.size > maxMiB * 1024 * 1024) {
      setMediaError(`${next.name} is ${size} MB. ${editorV2 ? 'Choose an image up to 30 MB.' : 'Upload the original image between 1 and 10 MB.'}`); return;
    }
    setValidating(true);
    const objectUrl = URL.createObjectURL(next);
    try {
      const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
        const image = new Image(); image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight }); image.onerror = () => reject(new Error('This image could not be read. Export it as JPEG, PNG or WebP and try again.')); image.src = objectUrl;
      });
      if (sequence !== selectionSequence.current) { URL.revokeObjectURL(objectUrl); return; }
      if (dimensions.width < 1500 || dimensions.height < 1000) throw new Error(`This image is ${dimensions.width} × ${dimensions.height} px. Choose an original image at least 1500 × 1000 px.`);
      setFile(next); setPreviewUrl(objectUrl); setFileDetails(`${next.name} · ${size} MB · ${dimensions.width} × ${dimensions.height} px · Ready to upload`);
    } catch (e) { URL.revokeObjectURL(objectUrl); if (sequence === selectionSequence.current) setMediaError((e as Error).message); }
    finally { if (sequence === selectionSequence.current) setValidating(false); }
  }
  async function run(action: () => Promise<void>) { setBusy(true); setMediaError(''); try { await action(); } catch (e) { const message = e instanceof Error ? e.message : String(e); setMediaError(message); onError(message); } finally { setBusy(false); } }
  function selectBatch(files: FileList | null) {
    if (locked || busy || uploadInFlight.current || !files?.length) return;
    const selected = Array.from(files, file => ({ id: crypto.randomUUID(), file }));
    if (uploadInputRef.current) uploadInputRef.current.value = '';
    void uploadBatch(selected);
  }

  function dismissPhoto(id: string) {
    setMediaError('');
    setBatch(entries => entries.filter(entry => entry.id !== id));
    setBatchStatus('');
  }
  function replacePhoto(id: string, file: File) {
    void uploadBatch([{ id: crypto.randomUUID(), file }], id);
  }
  async function uploadBatch(items: UploadItem[], replaceId?: string) {
    if (locked || busy || uploadInFlight.current || !items.length) return;
    uploadInFlight.current = true;
    setBusy(true);
    onUploadBusyChange?.(true);
    setMediaError('');
    const pending = batch.filter(entry => entry.id !== replaceId && !items.some(item => item.id === entry.id));
    setBatchStatus(items.length === 1 ? 'Preparing 1 photo…' : `Preparing ${items.length} photos…`);
    try {
      let uploaded = 0;
      for (const item of items) {
        let ready = item.ready;
        try {
          if (!ready) {
            const photo = await prepareProductPhoto(item.file, item.crop);
            if (!item.crop && (photo.enlarged || reviewPhotos)) {
              pending.push({ ...item, preview: photo, error: undefined });
              continue;
            }
            ready = photo.file;
          }
          const body = new FormData();
          body.append('file', ready);
          body.append('uploadId', item.id);
          body.append('kind', 'IMAGE');
          body.append('description', item.file.name.replace(/\.[^.]+$/, ''));
          await api.request(`/product-revisions/${revision.id}/media/upload`, { method: 'POST', body });
          uploaded++;
        } catch (error) {
          pending.push({ ...item, ready, preview: undefined, error: (error as Error).message });
        }
      }
      setBatch(pending);
      const failed = pending.filter(item => item.error).length;
      const review = pending.length - failed;
      setBatchStatus([`${uploaded} uploaded`, failed && `${failed} need attention`, review && `${review} to review`].filter(Boolean).join(' · ') + '.');
      if (uploaded) await onRefresh();
    } catch (error) { setMediaError((error as Error).message); }
    finally {
      uploadInFlight.current = false;
      setBusy(false);
      onUploadBusyChange?.(false);
    }
  }

  async function validateExternalImage(urlValue: string) {
    if (kind !== 'IMAGE') return;
    await new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => image.naturalWidth >= 1500 && image.naturalHeight >= 1000 ? resolve() : reject(new Error('External images must be at least 1500 × 1000 px. Upload the original file so the server can also validate the 1 MB minimum.'));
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
    const media = (revision.media || []).filter(item => item.sourceType !== 'AI_GENERATED').sort((a, b) => a.rank - b.rank);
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
  const orderedMedia = [...(revision.media || [])].sort((a, b) => a.rank - b.rank);
  const originalCount = orderedMedia.filter(item => item.sourceType !== 'AI_GENERATED').length;
  const firstPhotoId = orderedMedia.find(media => media.kind === 'IMAGE' && media.sourceType !== 'AI_GENERATED')?.id;
  const addExternalMedia = () => run(async () => {
    await validateExternalImage(url);
    await api.request(`/product-revisions/${revision.id}/media`, {
      method: 'POST',
      body: JSON.stringify({
        kind, externalUrl: url, sourceType: kind === 'IMAGE' ? 'MANUAL_URL' : 'MANUAL_VIDEO',
        sourceUrl: url, rightsStatus: kind === 'IMAGE' ? 'PENDING_REVIEW' : undefined,
        rightsNote: kind === 'IMAGE' ? 'Verify source rights before publishing.' : undefined, description,
      }),
    });
    setUrl('');
    setDescription('');
    await onRefresh();
  });
  const externalMediaFields = <>
    <Field label="Media type"><select value={kind} onChange={event => {
      const next = event.target.value as 'IMAGE' | 'VIDEO';
      setKind(next);
      if (!editorV2 && next === 'VIDEO') void selectFile(null);
    }}><option value="IMAGE">Image</option><option value="VIDEO">Video link</option></select></Field>
    <Field label={`External ${kind === 'VIDEO' ? 'video' : 'image'} URL`}
      hint={kind === 'IMAGE' ? (editorV2 ? 'Use a direct image URL at least 1500 × 1000 px.' : 'Use a direct image URL at least 1500 × 1000 px, or upload an original file between 1 and 10 MB.') : undefined}>
      <input type="url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://…" />
    </Field>
  </>;
  const descriptionField = <Field label="Description"><input value={description} onChange={event => setDescription(event.target.value)}
    placeholder={`What does this ${kind === 'VIDEO' ? 'video' : 'image'} show?`} /></Field>;
  const externalButton = <button type="button" className="btn" disabled={busy || !url}
    onClick={() => void addExternalMedia()}>Add external {kind === 'VIDEO' ? 'video' : 'image'}</button>;
  return <section className="experience-step-card">
    <div className="experience-card-heading">
      <div><h3>{editorV2 ? 'Photos *' : 'Photos & video'}</h3>
        {!editorV2 && <p>Cover every major stop and the transport used. First image is the cover.</p>}
      </div>
      {editorV2 && form && !locked && <IllustrationPicker form={form} revisionId={revision.id} key={revision.id}
        hasCover={!!firstPhotoId} disabled={busy} refresh={onRefresh} onBusy={onUploadBusyChange} />}
      {!editorV2 && <div className="experience-header-actions">
        {!locked && <button type="button" className="btn small" onClick={() => uploadInputRef.current?.click()}>Upload</button>}
        <span className="experience-pill">{orderedMedia.length} assets</span>
      </div>}
    </div>
    {editorV2 && form && !locked && <SuggestedPhotos key={revision.id} title={form.productName} city={form.cityName}
      disabled={busy} manual={{ revisionId: revision.id, hasCover: !!firstPhotoId, refresh: onRefresh,
        sources: orderedMedia.flatMap(media => media.sourceUrl ? [media.sourceUrl] : []),
        registerPendingSave: hasPendingUploads ? undefined : onRegisterPhotoSave,
        onBusy: value => { setBusy(value); onUploadBusyChange?.(value); } }} />}
    {editorV2 && !locked ? <>
      <p className="experience-help" id="photo-upload-requirements">
        Minimum after adjustment {PRODUCT_PHOTO_UPLOAD_MINIMUM.width} × {PRODUCT_PHOTO_UPLOAD_MINIMUM.height} px. JPEG, PNG, WebP, HEIC or HEIF · up to {PRODUCT_PHOTO_SOURCE_MAX_MB} MB each.
        {' '}A {PRODUCT_PHOTO_MIN_WIDTH} × {PRODUCT_PHOTO_MIN_HEIGHT} px original gives a sharper cover if available.
        {' '}Use originals without watermarks. You can save and continue without a cover photo. Add one before submitting for review.
      </p>
      <input ref={uploadInputRef} type="file" multiple hidden aria-label="Photo files" disabled={busy}
        accept={PRODUCT_PHOTO_ACCEPT} onChange={event => selectBatch(event.target.files)} />
      <label className="wizard-check photo-review-choice"><input type="checkbox" checked={reviewPhotos} disabled={busy}
        onChange={event => setReviewPhotos(event.target.checked)} /> Preview and crop before uploading</label>
      <button type="button" className={`product-photo-picker${dragActive ? ' is-dragging' : ''}`} disabled={busy}
        aria-labelledby="photo-upload-label" aria-describedby="photo-upload-hint photo-upload-requirements" onClick={() => uploadInputRef.current?.click()}
        onDragOver={event => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
          if (!busy) setDragActive(true);
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragActive(false);
        }}
        onDrop={event => {
          event.preventDefault();
          setDragActive(false);
          selectBatch(event.dataTransfer.files);
        }}>
        <span id="photo-upload-label"><span aria-hidden="true">↑ </span>Choose photos</span>
        <small id="photo-upload-hint">or drop several at once · first photo is the cover</small>
      </button>
    </> : !editorV2 && <div className="experience-notice"><b>Image requirements:</b> JPEG, PNG or WebP · 1500 × 1000 px minimum · 1–10 MB per image. No watermarks or generic destination shots.</div>}
    {!firstPhotoId && !editorV2 && <p id="photo-step-next-hint" className="experience-step-requirement" role="note">Add at least one qualifying image to enable Next.</p>}
    {mediaError && <div id="media-upload-error" className="media-local-error" role="alert">{mediaError}</div>}
    {validating && <p role="status">Checking image dimensions…</p>}
    {fileDetails && <p className="media-selected-detail" role="status">{fileDetails}</p>}
    {batchStatus && <p className="media-selected-detail" role="status">{batchStatus}</p>}
    {batch.length > 0 && <div className="product-photo-failures">
      {batch.map(item => item.preview
        ? <PhotoAdjustment key={item.id} photo={item.preview} disabled={busy || locked}
            onApply={crop => void uploadBatch([{ ...item, crop, ready: crop ? undefined : item.preview?.file }])}
            onReplace={file => replacePhoto(item.id, file)} onDismiss={() => dismissPhoto(item.id)} />
        : <fieldset key={item.id} disabled={busy || locked} className="photo-actions photo-failure">
            <div><b>{item.file.name}</b><small className="field-error">{item.error}</small></div>
            <ReplacePhoto onReplace={file => replacePhoto(item.id, file)} />
            <button type="button" className="btn small" onClick={() => dismissPhoto(item.id)}
              aria-label={`Dismiss upload error for ${item.file.name}`}>Dismiss</button>
          </fieldset>)}
      {batch.some(item => item.ready) && <button type="button" className="btn small" disabled={busy || locked}
        onClick={() => void uploadBatch(batch.filter(item => item.ready))}>Retry failed uploads</button>}
    </div>}
    <div className={`media-preview-grid${editorV2 ? ' product-photo-grid' : ''}`}>
      {orderedMedia.map((media, index) => {
        const cover = editorV2 ? media.id === firstPhotoId : index === 0;
        const label = media.description || (media.kind === 'IMAGE' ? 'Experience photo' : 'Experience video');
        const source = media.externalUrl || `${API_BASE}/files/public/${media.fileAssetId}/content`;
        return <div className="media-preview-card" key={media.id}>
          {media.kind === 'IMAGE' ? <img src={source} alt={media.description || 'Experience media'} loading={media.externalUrl ? 'lazy' : undefined} />
            : media.externalUrl ? <a className="media-placeholder" href={media.externalUrl} target="_blank" rel="noreferrer">Open external video</a>
              : <video src={source} controls />}
          {media.sourceType === 'AI_GENERATED' && <span className="product-photo-cover">AI illustration</span>}
          {editorV2 && cover && <span className="product-photo-cover">Cover</span>}
          {editorV2 && !locked && <button type="button" className="product-photo-remove" disabled={busy}
            onClick={() => setRemoveTarget(media)} aria-label={`Remove ${label}`}>×</button>}
          {!locked && <div className="media-preview-footer">
            <div>
              {editorV2 ? <small className="product-photo-name" title={label}>{label}</small> :
                <small><span className="experience-pill success">{cover ? 'Cover' : `Photo ${index + 1}`}</span> {media.kind} · {media.description || 'No description'}{media.sourceType ? ` · ${media.sourceType}` : ''}</small>}
              {media.sourceUrl && <a href={media.sourceUrl} target="_blank" rel="noreferrer">Source</a>}
              {media.rightsNote && <small>{media.rightsNote}</small>}
            </div>
            {media.sourceType !== 'AI_GENERATED' && <div className="media-order-actions">
              <button type="button" className="link-button" disabled={busy || index === 0} onClick={() => void reorderMedia(media.id, -1)}
                aria-label={`Move ${media.description || 'media'} up`}>↑</button>
              <button type="button" className="link-button" disabled={busy || index >= originalCount - 1} onClick={() => void reorderMedia(media.id, 1)}
                aria-label={`Move ${media.description || 'media'} down`}>↓</button>
              {!editorV2 && <button type="button" className="link-button" disabled={busy} onClick={() => setRemoveTarget(media)}>Remove</button>}
            </div>}
          </div>}
        </div>;
      })}
      {file && previewUrl && <div className="media-preview-card media-upload-preview" aria-label="Selected image preview">
        <img src={previewUrl} alt="Selected upload preview" />
        <div className="media-preview-footer"><small>Selected image preview · {file.name}</small></div>
      </div>}
    </div>
    {!locked && (editorV2 ? <details className="advanced-details product-photo-links">
      <summary>Add an image or video by link</summary>
      <fieldset className="experience-form-grid two" disabled={busy}>
        {externalMediaFields}{descriptionField}
      </fieldset>
      <div className="experience-footer-actions">{externalButton}</div>
    </details> : <div className="experience-subcard media-entry">
      <h4>{orderedMedia.length ? 'Add another asset' : 'Add an asset'}</h4>
      {orderedMedia.length > 0 && <p className="experience-help">Your saved assets are shown above. These empty fields are only for adding another image or video.</p>}
      <div className="experience-form-grid two">
        {externalMediaFields}
        {kind === 'IMAGE' ? <Field label="Upload JPEG, PNG or WebP">
          <input ref={uploadInputRef} type="file" disabled={busy} accept="image/jpeg,image/png,image/webp"
            aria-describedby={mediaError ? 'media-upload-error' : undefined}
            onChange={event => void selectFile(event.target.files?.[0] || null)} />
        </Field> : <p className="experience-help">Video uploads are not enabled by the current API. Add a YouTube, Vimeo, or hosted MP4 URL.</p>}
        {descriptionField}
      </div>
      <div className="experience-footer-actions">
        {externalButton}
        {kind === 'IMAGE' && <button type="button" className="btn primary" disabled={busy || validating || !file} onClick={() => void run(async () => {
          const body = new FormData();
          body.append('file', file!);
          body.append('kind', 'IMAGE');
          body.append('description', description);
          await api.request(`/product-revisions/${revision.id}/media/upload`, { method: 'POST', body });
          void selectFile(null);
          if (uploadInputRef.current) uploadInputRef.current.value = '';
          setDescription('');
          await onRefresh();
        })}>{busy ? 'Uploading…' : 'Upload image'}</button>}
      </div>
    </div>)}
    {removeTarget && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setRemoveTarget(null); }}><div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="remove-media-title" onMouseDown={(event) => event.stopPropagation()}><div className="modal-head"><div><h3 id="remove-media-title">Remove media?</h3><p className="muted">This asset will be removed from the product draft.</p></div><button type="button" className="modal-close" disabled={busy} onClick={() => setRemoveTarget(null)} aria-label="Close confirmation">×</button></div><p>Remove “{removeTarget.description || `${removeTarget.kind.toLowerCase()} asset`}” from this experience?</p><div className="modal-actions"><button type="button" className="btn" disabled={busy} onClick={() => setRemoveTarget(null)}>Cancel</button><button type="button" className="btn primary" disabled={busy} onClick={() => void removeMedia()}>{busy ? 'Removing…' : 'Remove media'}</button></div></div></div>}
  </section>;
}

export function BookingQuestionsSection({ revision, locked, defaults, onRefresh, onError }: { revision: NonNullable<WizardStepProps['snapshot']['revision']>; locked: boolean; defaults: ActivityBookingQuestionDefault[]; onRefresh: () => Promise<void>; onError: (message: string) => void }) {
  const [code, setCode] = useState(''); const [label, setLabel] = useState(''); const [type, setType] = useState('TEXT'); const [required, setRequired] = useState(false); const [busy, setBusy] = useState(false);
  const seededRevision = useRef<string | null>(null);
  useEffect(() => {
    if (locked || !defaults.length || revision.bookingQuestions?.length || seededRevision.current === revision.id) return;
    seededRevision.current = revision.id;
    void (async () => {
      try {
        await Promise.all(defaults.map((question, index) => api.request(`/product-revisions/${revision.id}/booking-questions`, { method: 'POST', body: JSON.stringify({ code: question.code, label: question.label, type: question.type, required: question.required, rank: index }) })));
        await onRefresh();
      } catch (e) {
        seededRevision.current = null;
        onError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [defaults, locked, onError, onRefresh, revision.bookingQuestions?.length, revision.id]);
  useEffect(() => { const first = defaults[0]; if (first && !code && !label) { setCode(first.code); setLabel(first.label); setType(first.type); setRequired(first.required); } }, [defaults, code, label]);
  async function add() { if (!code.trim() || !label.trim()) return; setBusy(true); try { await api.request(`/product-revisions/${revision.id}/booking-questions`, { method: 'POST', body: JSON.stringify({ code: code.trim(), label: label.trim(), type, required, rank: revision.bookingQuestions?.length || 0 }) }); setCode(''); setLabel(''); await onRefresh(); } catch (e) { onError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  return <section className="experience-step-card"><div className="experience-card-heading"><div><h3>Booking questions</h3><p>Capture structured traveller information at booking time. The add form starts with the platform defaults.</p></div><span className="experience-pill">{revision.bookingQuestions?.length || 0} questions</span></div>{revision.bookingQuestions?.map((question) => <div className="question-row" key={question.id}><div><b>{question.label}</b><small>{question.code} · {question.type} · {question.required ? 'Required' : 'Optional'}</small></div>{!locked && <button type="button" className="link-button" onClick={() => void (async () => { try { await api.request(`/booking-questions/${question.id}`, { method: 'DELETE' }); await onRefresh(); } catch (e) { onError(e instanceof Error ? e.message : String(e)); } })()}>Archive</button>}</div>)}{!locked && <div className="experience-subcard"><div className="experience-form-grid three"><Field label="Code"><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="lead_phone" /></Field><Field label="Label"><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Lead traveller phone" /></Field><Field label="Type"><select value={type} onChange={(e) => setType(e.target.value)}><option>TEXT</option><option>NUMBER</option><option>BOOLEAN</option><option>SELECT</option></select></Field></div><label className="wizard-check"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required</label><button type="button" className="btn" disabled={busy || !code || !label} onClick={() => void add()}>Add question</button></div>}</section>;
}
