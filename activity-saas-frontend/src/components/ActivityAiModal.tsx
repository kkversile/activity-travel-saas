import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { ErrorBox } from './Ui';
import { parseProductJson, type ImportIssue } from './product-import/productImport';
import { ACTIVITY_AI_REVIEW_FIELDS as fields } from '../../../activity-saas-backend/src/common/activity-ai-review-fields';
import { type ProductDestination } from '../../../activity-saas-backend/src/common/product-entry-contract';
import { activityAiCategories } from '../../../activity-saas-backend/src/common/activity-ai-categories';
import { draftIssue } from '../../../activity-saas-backend/src/common/listing-draft';
import SuggestedPhotos from './product-wizard/SuggestedPhotos';
import type { PhotoSelection } from '../../../activity-saas-backend/src/common/suggested-photos';
import { productTypeCards } from './product-wizard/productTypeChoices';

type Row = Record<string, any>;
type Draft = { Basic_Info?: Row[]; Experience?: Row[]; Options?: Row[]; [key: string]: any };
type ProductTypeChoice = { type: string; subType: string };
type Result = { photoQuery?: string; generationId: string; draft: Draft; missingSupplierData: string[]; warnings: string[]; model: string; requiresVerification?: string[]; provenance?: Record<string, unknown>; destination?: ProductDestination & { suppliedCity: string }; productTypeSuggestion?: ProductTypeChoice & { reason: string } };
type Phase = 'IDLE' | 'GENERATING' | 'GENERATED' | 'REVIEWING' | 'INCOMPLETE' | 'READY_TO_IMPORT' | 'IMPORTING' | 'DRAFT_SAVED' | 'ERROR';

const productTypes = productTypeCards.map(([, label, , type, subType]) => ({ label, type, subType }));
const typeKey = (choice: ProductTypeChoice) => `${choice.type}/${choice.subType}`;
const locationLabel = (destination: ProductDestination) => [destination.city, destination.state, destination.country].filter(Boolean).join(', ');

const categoryOptions = Object.keys(activityAiCategories);

function displayValue(value: unknown) { return Array.isArray(value) ? value.join('\n') : String(value || ''); }
function listValue(value: string) { return value.split(/\n|\|/).map((item) => item.trim()).filter(Boolean); }
function isHttpsUrl(value: unknown): value is string {
  try { return new URL(String(value)).protocol === 'https:'; } catch { return false; }
}
function AiMediaPreview({ media }: { media: Row }) {
  const [failed, setFailed] = useState(false);
  return <article className="activity-ai-media-card">
    {failed ? <div className="activity-ai-media-fallback" role="img" aria-label="Image preview unavailable">Image preview unavailable</div> : <img referrerPolicy="no-referrer" src={media.url} alt={media.description || 'AI-suggested activity image'} loading="lazy" onError={() => setFailed(true)} />}
    <div className="activity-ai-media-copy"><b>{media.description || 'Suggested activity image'}</b><a href={media.source_url || media.url} target="_blank" rel="noreferrer">Open source</a><small>Verify accuracy, usage rights, and image quality before adding it in the main wizard.</small></div>
  </article>;
}
export default function ActivityAiModal({ onClose, onSaved }: { onClose: () => void; onSaved: (productId: string) => void }) {
  const [form, setForm] = useState({ activityName: '', city: '', state: '', country: 'India', category: '', vendorNotes: '' });
  const [result, setResult] = useState<Result | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const [photos, setPhotos] = useState<PhotoSelection>();
  const [acceptedOptions, setAcceptedOptions] = useState<Record<number, boolean>>({});
  const [regenerateFields, setRegenerateFields] = useState<Record<string, boolean>>({});
  const [modifiedFields, setModifiedFields] = useState<Record<string, boolean>>({});
  const [newOptionCode, setNewOptionCode] = useState('');
  const [newOptionName, setNewOptionName] = useState('');
  const [phase, setPhase] = useState<Phase>('IDLE');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewIssues, setPreviewIssues] = useState<ImportIssue[]>([]);
  const [error, setError] = useState('');
  const [cityCorrection, setCityCorrection] = useState<{ message: string; choices: ProductDestination[] } | null>(null);
  const [productType, setProductType] = useState<ProductTypeChoice | null>(null);
  const [refreshFeedback, setRefreshFeedback] = useState<Record<string, string>>({});
  const [refreshMessage, setRefreshMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const busy = phase === 'GENERATING' || phase === 'IMPORTING';
  useEffect(() => () => controllerRef.current?.abort(), []);
  function close() { controllerRef.current?.abort(); onClose(); }
  function update(key: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    if (key === 'city' || key === 'state' || key === 'country') setCityCorrection(null);
  }

  async function generate(selectedKeys: string[] = []) {
    const refresh = selectedKeys.length > 0;
    controllerRef.current?.abort(); const controller = new AbortController(); controllerRef.current = controller;
    setPhase('GENERATING'); setError(''); setCityCorrection(null); setRefreshMessage(null);
    try {
      const currentFields = Object.fromEntries(selectedKeys.map(key => [key, values[key] || '']));
      const response = await api.request<Result>('/activity-ai/generate', { method: 'POST', signal: controller.signal, body: JSON.stringify({ ...form, mode: refresh ? 'REFRESH_DESCRIPTION' : 'FILL_MISSING', selectedFields: selectedKeys, ...(refresh ? { currentFields } : {}) }) });
      if (controller.signal.aborted) return;
      if (refresh) {
        const feedback: Record<string, string> = {};
        const changes: Record<string, string> = {};
        for (const field of fields) {
          if (!selectedKeys.includes(field.key)) continue;
          const next = displayValue(response.draft[field.section]?.[0]?.[field.source]).trim();
          const previous = field.list ? listValue(values[field.key] || '').join('\n') : (values[field.key] || '').trim();
          if (next && next !== previous) {
            changes[field.key] = next;
            feedback[field.key] = 'Suggestion updated. Review and accept it.';
          } else {
            feedback[field.key] = 'No different suggestion returned. Your text was kept.';
          }
        }
        const changed = Object.keys(changes);
        setValues(current => ({ ...current, ...changes }));
        setAccepted(current => ({ ...current, ...Object.fromEntries(changed.map(key => [key, false])) }));
        setModifiedFields(current => ({ ...current, ...Object.fromEntries(changed.map(key => [key, false])) }));
        setRefreshFeedback(current => ({ ...current, ...feedback }));
        setRegenerateFields({});
        setRefreshMessage({ text: changed.length ? `Updated ${changed.length} of ${selectedKeys.length} selected fields.` : 'No selected fields changed.' });
        setPhase('REVIEWING');
      } else {
        setResult(response);
        setProductType(response.productTypeSuggestion || null);
        setValues(Object.fromEntries(fields.map(field => [field.key, displayValue(response.draft[field.section]?.[0]?.[field.source])])));
        setAccepted({}); setAcceptedOptions({}); setRegenerateFields({}); setModifiedFields({}); setRefreshFeedback({});
        setPhase('GENERATED');
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      setPhase('ERROR');
      const message = e instanceof Error ? e.message : String(e);
      if (e instanceof ApiError && e.code === 'AI_DESTINATION_NEEDS_REVIEW' && !refresh) {
        setCityCorrection({ message, choices: Array.isArray(e.details) ? e.details : [] });
      } else if (refresh) {
        setRefreshMessage({ text: `Could not regenerate the selected fields. ${message} Try Regenerate selected again.`, error: true });
      } else setError(message);
    }
  }

  const selectedCount = Object.values(accepted).filter(Boolean).length + Object.values(acceptedOptions).filter(Boolean).length;
  const highlightIssue = accepted.highlights && draftIssue('highlights', listValue(values.highlights || '').join('\n'));
  const hasDescription = Boolean(accepted.description && values.description?.trim()); const optionCount = result?.draft.Options?.length || 0;
  const verification = useMemo(() => result?.requiresVerification || [], [result]);
  const location = result?.draft.Basic_Info?.[0] || {};
  const recommendation = result?.productTypeSuggestion;
  const typeOptions: Array<ProductTypeChoice & { label: string }> = [...productTypes];
  if (recommendation && !typeOptions.some(choice => typeKey(choice) === typeKey(recommendation))) {
    const label = typeOptions.find(choice => choice.type === recommendation.type)?.label || recommendation.type.toLowerCase().replaceAll('_', ' ');
    typeOptions.push({ ...recommendation, label: `${label} · ${recommendation.subType.toLowerCase().replaceAll('_', ' ')}` });
  }
  const hasSupplierLocation = Boolean(location.address || location.meeting_point);
  const mediaSuggestions = useMemo(() => (result?.draft.Media || []).filter((media: Row) => media?.kind === 'IMAGE' && isHttpsUrl(media.url)).slice(0, 8), [result]);
  function reviewedDraft() {
    if (!result) return null; const basic: Row = { ...(result.draft.Basic_Info?.[0] || {}) }; const experience: Row = { ...(result.draft.Experience?.[0] || {}) };
    if (productType) { basic.type = productType.type; basic.sub_type = productType.subType; }
    for (const field of fields) { const target = field.section === 'Basic_Info' ? basic : experience; if (accepted[field.key]) target[field.source] = field.list ? listValue(values[field.key] || '') : (values[field.key] || '').trim(); else delete target[field.source]; }
    const safeDraft = { ...result.draft }; delete safeDraft.Rate_Plans; delete safeDraft.Availability; safeDraft.Media = [];
    return { ...safeDraft, Basic_Info: [basic], Experience: [experience], Options: (result.draft.Options || []).filter((_, index) => acceptedOptions[index]) };
  }
  function addConfirmedOption() {
    if (!result || !newOptionCode.trim() || !newOptionName.trim()) return;
    const code = newOptionCode.trim().toUpperCase(); const name = newOptionName.trim(); const productKey = result.draft.Basic_Info?.[0]?.product_key || result.generationId;
    if ((result.draft.Options || []).some((option) => option.option_code === code)) return;
    const option = { product_key: productKey, option_code: code, option_name: name, description: 'Supplier-confirmed option.' };
    setResult((current) => current ? { ...current, draft: { ...current.draft, Options: [...(current.draft.Options || []), option] } } : current);
    setAcceptedOptions((current) => ({ ...current, [result.draft.Options?.length || 0]: true }));
    setNewOptionCode(''); setNewOptionName('');
  }
  function downloadDraft() {
    const draft = reviewedDraft(); if (!draft) return; const blob = new Blob([JSON.stringify({ README: ['VOYA AI draft export', 'This file contains descriptive content and options only. Add prices, rate plans, availability and other supplier-owned data in the main VOYA product wizard.'], ...draft }, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${form.activityName.trim().replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'voya-ai-draft'}.json`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  function toggleImportPreview() {
    if (!previewOpen) {
      const draft = reviewedDraft();
      setPreviewIssues(parseProductJson(JSON.stringify(draft || {})).issues);
    }
    setPreviewOpen((current) => !current);
  }
  function acceptAllSuggestions() {
    setAccepted(Object.fromEntries(fields.map((field) => [field.key, true])));
    setAcceptedOptions(Object.fromEntries((result?.draft.Options || []).map((_, index) => [index, true])));
    setPhase('REVIEWING');
  }
  async function saveDraft() {
    const draft = reviewedDraft(); if (!result || !draft || !hasDescription || (photos && !photos.confirmed)) return; setPhase('INCOMPLETE'); setError(''); setPhase('IMPORTING');
    try { const response = await api.request<{ productId: string }>('/activity-ai/save-draft', { method: 'POST', body: JSON.stringify({ generationId: result.generationId, draft, photos, provenance: result.provenance, acceptedChanges: [], acceptedFields: Object.keys(accepted).filter((key) => accepted[key]), rejectedFields: fields.map((field) => field.key).filter((key) => !accepted[key]), modifiedFields: Object.keys(modifiedFields).filter((key) => modifiedFields[key]) }) }); setPhase('DRAFT_SAVED'); onSaved(response.productId); }
    catch (e) { setPhase('ERROR'); setError(e instanceof Error ? e.message : String(e)); }
  }
  function startOver() {
    controllerRef.current?.abort();
    setResult(null); setPhotos(undefined); setProductType(null); setPhase('IDLE'); setAccepted({}); setAcceptedOptions({});
    setRegenerateFields({}); setModifiedFields({}); setValues({}); setError('');
    setCityCorrection(null); setRefreshFeedback({}); setRefreshMessage(null);
  }

  return <div className="modal-backdrop" role="presentation"><div className="modal-card activity-ai-modal" role="dialog" aria-modal="true" aria-labelledby="activity-ai-title">
    <div className="modal-header"><div><h2 id="activity-ai-title">Create activity with AI</h2><p>Generate descriptive content and options. Enter prices, rate plans and availability in the main product wizard.</p></div><button type="button" className="btn icon-button" aria-label="Close" disabled={phase === 'IMPORTING'} onClick={close}>×</button></div>
    {error && !result && <ErrorBox error={error} />}
    {phase === 'GENERATING' && <div className="activity-ai-notice" role="status">{result ? 'Regenerating selected fields…' : 'Generating a reviewable draft…'}</div>}
    {!result ? <div className="activity-ai-form">
      <label>Activity name *<input aria-label="Activity name" value={form.activityName} disabled={busy} onChange={(e) => update('activityName', e.target.value)} placeholder="e.g. Dream Land Fun and Adventure" /></label>
      <label>Category<select aria-label="Category" value={form.category} disabled={busy} onChange={(e) => update('category', e.target.value)}><option value="">Select a category</option>{categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}</select></label>
      <div className="activity-ai-grid">
        <label>City<input aria-label="City" aria-describedby={cityCorrection ? 'activity-ai-city-correction' : undefined} value={form.city} disabled={busy} onChange={(e) => update('city', e.target.value)} placeholder="Munnar" /></label>
        <label>State<input aria-label="State" value={form.state} disabled={busy} onChange={(e) => update('state', e.target.value)} placeholder="Kerala" /></label>
        <label>Country<input aria-label="Country" value={form.country} disabled={busy} onChange={(e) => update('country', e.target.value)} placeholder="India" /></label>
      </div>
      {cityCorrection && <div className="activity-ai-location-correction">
        <p id="activity-ai-city-correction" role="alert">{cityCorrection.message}</p>
        {cityCorrection.choices.map(destination => <button type="button" className="btn small" key={locationLabel(destination)} onClick={() => {
          setForm(current => ({ ...current, ...destination }));
          setCityCorrection(null);
        }}>Use {locationLabel(destination)}</button>)}
      </div>}
      <label>Describe the experience <span className="muted">(optional)</span><textarea aria-label="Supplier notes" value={form.vendorNotes} disabled={busy} onChange={(e) => update('vendorNotes', e.target.value)} placeholder="Describe only facts the supplier can verify." /></label>
      <div className="activity-ai-actions"><button className="btn" onClick={close}>Cancel</button><button className="btn accent" disabled={busy || !form.activityName.trim()} onClick={() => void generate()}>{busy ? 'Generating…' : 'Generate draft'}</button></div>
    </div> : <div className="activity-ai-review">
      <div className="activity-ai-notice">Review and accept the suggestions you want to save.</div>
      {result.destination && <p className="activity-ai-location"><b>Destination:</b> {locationLabel(result.destination)}{result.destination.suppliedCity.toLowerCase() !== result.destination.city.toLowerCase() && <> · Entered as {result.destination.suppliedCity}</>}</p>}
      {recommendation && productType && <section className="activity-ai-section activity-ai-classification">
        <label>Suggested product type
          <select value={typeKey(productType)} disabled={busy} aria-describedby="activity-ai-type-reason" onChange={event => {
            const choice = typeOptions.find(option => typeKey(option) === event.target.value);
            if (choice) {
              setProductType(choice);
              setModifiedFields(current => ({ ...current, product_type: typeKey(choice) !== typeKey(recommendation) }));
            }
          }}>
            {typeOptions.map(option => <option key={typeKey(option)} value={typeKey(option)}>{option.label}</option>)}
          </select>
        </label>
        <p id="activity-ai-type-reason" className="muted">{recommendation.reason} You can change the type here or in Basics.</p>
      </section>}
      <div className="activity-ai-regenerate-tools">
        <p className="muted">Mark the fields you want to regenerate.</p>
        <button type="button" className="btn small" onClick={() => void generate(Object.keys(regenerateFields).filter(key => regenerateFields[key]))} disabled={busy || !Object.values(regenerateFields).some(Boolean)}>{phase === 'GENERATING' ? 'Regenerating…' : 'Regenerate selected'}</button>
        {refreshMessage && <p className={refreshMessage.error ? 'alert error' : 'activity-ai-notice'} role={refreshMessage.error ? 'alert' : 'status'}>{refreshMessage.text}</p>}
      </div>
      {fields.map(field => <div className="activity-ai-review-field" key={field.key}>
        <div className="activity-ai-field-heading">
          <label className="activity-ai-accept"><input type="checkbox" disabled={busy} checked={Boolean(accepted[field.key])} onChange={(e) => { setAccepted(current => ({ ...current, [field.key]: e.target.checked })); setPhase('REVIEWING'); }} /> Accept {field.label}</label>
          <label className="activity-ai-regenerate"><input type="checkbox" disabled={busy} aria-label={`Regenerate ${field.label}`} checked={Boolean(regenerateFields[field.key])} onChange={e => setRegenerateFields(current => ({ ...current, [field.key]: e.target.checked }))} /> Regenerate</label>
        </div>
        <textarea aria-label={field.label} value={values[field.key] || ''} disabled={busy} onChange={e => {
          setValues(current => ({ ...current, [field.key]: e.target.value }));
          setModifiedFields(current => ({ ...current, [field.key]: true }));
          setRefreshFeedback(current => ({ ...current, [field.key]: '' }));
          setPhase('REVIEWING');
        }} placeholder={`Suggested ${field.label.toLowerCase()}`} />
        {field.key === 'highlights' && highlightIssue && <small role="alert" className="field-error">{highlightIssue} Edit or regenerate the highlights, or uncheck them to continue without them.</small>}
        {refreshFeedback[field.key] && <small className="muted">{refreshFeedback[field.key]}</small>}
      </div>)}
      <div className="activity-ai-section"><h3>Meeting location</h3>{hasSupplierLocation ? <><p><b>Meeting point:</b> {location.meeting_point || 'Not provided'}</p><p><b>Address:</b> {location.address || 'Not provided'}</p>{location.latitude != null && location.longitude != null && <p><b>Coordinates:</b> {location.latitude}, {location.longitude}</p>}<p className="muted">Review the location from your supplier notes in the product wizard.</p></> : <p className="muted">Add the supplier’s meeting point in the product wizard.</p>}</div>
      <SuggestedPhotos key={result.generationId} title={form.activityName} city={location.city || form.city}
        initialQuery={result.photoQuery} disabled={busy} onChange={setPhotos} />
      {mediaSuggestions.length > 0 && <details className="activity-ai-section"><summary>Other web images · reference only</summary>
        <p className="muted">Usage rights are unknown. Review the original source before obtaining a licensed copy.</p>
        <div className="activity-ai-media-grid">{mediaSuggestions.map((media: Row, index: number) =>
          <AiMediaPreview media={media} key={index} />)}</div></details>}
      <div className="activity-ai-section"><div className="activity-ai-section-heading"><h3>Suggested options</h3><button className="btn small" onClick={acceptAllSuggestions}>Accept all</button></div>{optionCount ? result.draft.Options?.map((option, index) => <label className="activity-ai-option" key={`${option.option_code || 'option'}-${index}`}><input type="checkbox" checked={Boolean(acceptedOptions[index])} onChange={(e) => setAcceptedOptions((current) => ({ ...current, [index]: e.target.checked }))} /><span><b>{option.option_name || 'Suggested option'}</b><small>{option.description || 'Supplier must verify this option before selling.'}</small></span></label>) : <p>No options were suggested. Add a confirmed supplier option below.</p>}<div className="activity-ai-add-option"><label>Option code<input aria-label="Confirmed option code" value={newOptionCode} onChange={(e) => setNewOptionCode(e.target.value)} placeholder="STANDARD" /></label><label>Option name<input aria-label="Confirmed option name" value={newOptionName} onChange={(e) => setNewOptionName(e.target.value)} placeholder="Standard entry" /></label><button className="btn" onClick={addConfirmedOption} disabled={!newOptionCode.trim() || !newOptionName.trim()}>Add confirmed option</button></div></div>
      <div className="activity-ai-section"><h3>Next step in the product wizard</h3><p className="muted">AI does not enter commercial or operational data. After you save this review, the main wizard opens so you can complete meeting details, prices, rate plans, availability, fulfilment and final review.</p>{result.missingSupplierData.length > 0 && <p className="muted">Supplier confirmation still needed: {result.missingSupplierData.join(' · ')}</p>}{verification.length > 0 && <p className="muted">Verify in the wizard: {verification.join(' · ')}</p>}<button className="btn small" onClick={toggleImportPreview}>{previewOpen ? 'Hide draft structure preview' : 'Preview draft structure'}</button>{previewOpen && <div className="activity-ai-preview"><b>Existing import preview</b><p className="muted">This reuses the standard import parser. Commercial and operational sections stay empty here and are completed in the main wizard.</p>{previewIssues.length ? <ul>{previewIssues.map((issue, index) => <li key={`${issue.sheet}-${issue.row}-${index}`}>{issue.sheet}: {issue.message}</li>)}</ul> : <p>Draft structure is import-ready.</p>}</div>}</div>
      {error && <ErrorBox error={error} />}
      <div className="activity-ai-actions"><span className="muted">{selectedCount} accepted</span><button className="btn" onClick={startOver} disabled={busy}>Start over</button><button className="btn" onClick={downloadDraft} disabled={busy}>Download JSON draft</button><button className="btn accent" disabled={busy || !hasDescription || Boolean(highlightIssue) || Boolean(photos && !photos.confirmed)} onClick={() => void saveDraft()}>{phase === 'IMPORTING' ? 'Saving…' : phase === 'DRAFT_SAVED' ? 'Draft saved' : 'Save draft & open product wizard'}</button></div>
    </div>}
  </div></div>;
}
