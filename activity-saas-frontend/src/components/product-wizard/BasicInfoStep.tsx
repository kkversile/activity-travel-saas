import type { ReactNode } from 'react';
import { AdminProductSettings } from './AdminProductSettings';
import { editorCategories, type Taxonomy } from './editorChoices';
import ActivityLocationFields from './ActivityLocationFields';
import ActivityTitleField from './ActivityTitleField';
import DestinationPicker, { type useDestinationCatalogue } from './DestinationPicker';
import { activityTaxonomyTags, indexActivityLabels } from '../../../../activity-saas-backend/src/common/activity-taxonomy-labels';
import { locationToken, PRODUCT_SUBTYPES } from '../../../../activity-saas-backend/src/common/product-entry-contract';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../../api';
import { Badge, Field, FieldFeedback } from '../Ui';
import type { WizardStepProps } from './types';

const productTypeCards: Array<[string, string, string, string, string]> = [['ATTRACTION', 'Attraction ticket', 'Theme park, museum, ASI monument', 'ACTIVITY', 'ATTRACTION'], ['GUIDED_TOUR', 'Guided tour', 'Day tour, walking tour, city tour', 'ACTIVITY', 'GUIDED_TOUR'], ['EXPERIENCE', 'Activity', 'Scuba, paragliding, trek, workshop', 'ACTIVITY', 'EXPERIENCE'], ['TRANSFER', 'Transfer / ferry', 'Point-to-point, seat map, sectors', 'TRANSFER', 'POINT_TO_POINT'], ['COMBO', 'Combo', 'Two or more products sold together', 'PACKAGE_ADDON', 'EXCURSION']];
const subTypeOptions = PRODUCT_SUBTYPES;
const meetingOptions = [['FIXED_MEETING_POINT', 'Fixed meeting point'], ['PICKUP_AVAILABLE', 'Pickup available'], ['FLEXIBLE_ENTRY', 'Flexible entry']];
const defaultVisibleLanguages = ['English', 'Hindi'];

function productTypeSelected(cardKey: string, type: string, subType: string) {
  const normalizedSubType = subType.trim().toUpperCase().replaceAll(' ', '_');
  if (cardKey === 'TRANSFER') return type === 'TRANSFER';
  if (cardKey === 'COMBO') return type === 'PACKAGE_ADDON';
  if (cardKey === 'EXPERIENCE' && ['MEALS', 'OTHERS'].includes(type)) return true;
  if (type !== 'ACTIVITY') return false;
  if (cardKey === 'ATTRACTION') return ['ATTRACTION', 'TICKET_ONLY'].includes(normalizedSubType);
  if (cardKey === 'GUIDED_TOUR') return ['GUIDED_TOUR', 'GUIDED_EXPERIENCE', 'SIGHTSEEING'].includes(normalizedSubType);
  if (cardKey === 'EXPERIENCE') return !['ATTRACTION', 'TICKET_ONLY', 'GUIDED_TOUR', 'GUIDED_EXPERIENCE', 'SIGHTSEEING'].includes(normalizedSubType);
  return false;
}

export default function BasicInfoStep({ revisionForm: form, onRevisionChange: set, onSaveMeetingPoint, locked, snapshot, vendorNameOverride, singleProduct, editorV2, fieldErrors, adminContext = false, viewOnly = false, vendorPicker, canPublishDirectly, canManageMargins, catalogue }: WizardStepProps & { vendorNameOverride?: string; vendorPicker?: ReactNode; canPublishDirectly?: boolean; canManageMargins?: boolean; catalogue: ReturnType<typeof useDestinationCatalogue> }) {
  const [taxonomy, setTaxonomy] = useState<Taxonomy[]>([]);
  const [otherLanguage, setOtherLanguage] = useState('');
  const otherLanguageInput = useRef<HTMLInputElement>(null);
  const otherLanguageFeedbackId = useId();
  const languagePicker = useRef<HTMLFieldSetElement>(null);
  const movedLanguage = useRef<string | null>(null);
  useEffect(() => { void api.request<Taxonomy[]>('/vendor/activity-categories').then(setTaxonomy).catch(() => undefined); }, []);
  useLayoutEffect(() => {
    const language = movedLanguage.current;
    movedLanguage.current = null;
    if (language === null || !languagePicker.current) return;
    const control = Array.from(languagePicker.current.querySelectorAll<HTMLButtonElement>('[data-guide-language]'))
      .find(button => button.dataset.guideLanguage === language);
    const moreLanguages = languagePicker.current.querySelector('summary');
    const next = control && !control.closest('details:not([open])') ? control : moreLanguages;
    next?.focus();
  }, [form.guideLanguages]);
  const subtypeOptions = subTypeOptions[form.type] || [];
  const unsupportedLegacySubtype = Boolean(form.subType && !subtypeOptions.includes(form.subType));
  const selectedCategory = taxonomy.find((item) => item.code === form.category);
  const recordedCategory = viewOnly ? indexActivityLabels(taxonomy)(form.category) : null;
  const lookupRecordedTag = indexActivityLabels(recordedCategory?.subcategories ?? []);
  const recordedTags = viewOnly ? [...new Set(activityTaxonomyTags(snapshot.revision ?? undefined).flatMap(value => {
    if (typeof value !== 'string' || !value.trim()) return [];
    const catalogueTag = lookupRecordedTag(value);
    return [catalogueTag?.name ?? value.trim()];
  }))] : [];
  const guideLanguages = form.guideLanguages.split(',').map((value) => value.trim()).filter(Boolean);
  const languageChoices = [...new Set([...catalogue.guideLanguages, ...guideLanguages])];
  const primaryGuideLanguages = defaultVisibleLanguages.filter(language => languageChoices.includes(language));
  primaryGuideLanguages.push(...guideLanguages.filter(language => !primaryGuideLanguages.includes(language)));
  const moreGuideLanguages = languageChoices.filter(language => !primaryGuideLanguages.includes(language));
  const typedLanguage = otherLanguage.normalize('NFC').trim().replace(/\s+/g, ' ');
  const typedKey = locationToken(typedLanguage);
  const otherLanguageFeedback = !typedKey ? '' : /[,|\x00-\x1f]/.test(otherLanguage)
    ? 'Enter one language at a time.' : catalogue.retiredGuideLanguages.includes(typedKey)
      ? 'This language is retired.' : guideLanguages.some(language => locationToken(language) === typedKey)
        ? 'This language is already selected.' : '';
  function addOtherLanguage() {
    if (!typedKey || otherLanguageFeedback || locked || viewOnly) return;
    const existing = languageChoices.find(language => locationToken(language) === typedKey);
    set('guideLanguages', [...guideLanguages, existing ?? typedLanguage].join(', '));
    setOtherLanguage('');
    otherLanguageInput.current?.focus();
  }
  function selectProductType(subType: string, type: typeof form.type) {
    set('type', type);
    set('subType', subType);
    if (singleProduct && !snapshot.product) set('cancellationPreset', subType === 'ATTRACTION' ? 'NON_REFUNDABLE' : 'MODERATE');
  }
  function toggleGuideLanguage(language: string) {
    const next = guideLanguages.includes(language) ? guideLanguages.filter((value) => value !== language) : [...guideLanguages, language];
    set('guideLanguages', next.join(', '));
  }
  function languageButton(language: string) {
    const selected = guideLanguages.includes(language);
    return <button key={language} type="button" className={`product-tag ${selected ? 'selected' : ''}`}
      data-guide-language={language} aria-pressed={selected} disabled={locked} onClick={event => {
        if (languagePicker.current && !defaultVisibleLanguages.includes(language) && document.activeElement === event.currentTarget) {
          movedLanguage.current = language;
        }
        toggleGuideLanguage(language);
      }}>{language}</button>;
  }
  const otherLanguageField = !locked && !viewOnly && <div className="guide-language-other">
    <div className="inline-fields">
      <input ref={otherLanguageInput} aria-label="Other language" placeholder="Other language" maxLength={64}
        value={otherLanguage} aria-describedby={otherLanguageFeedback ? otherLanguageFeedbackId : undefined}
        onChange={event => setOtherLanguage(event.target.value)} onKeyDown={event => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          addOtherLanguage();
        }} />
      <button type="button" className="btn small" disabled={!typedKey || Boolean(otherLanguageFeedback)} onClick={addOtherLanguage}>Add language</button>
    </div>
    {otherLanguageFeedback && <small id={otherLanguageFeedbackId} role="status">{otherLanguageFeedback}</small>}
  </div>;
  return <div className="experience-step-card">
    {!editorV2 && <div className="experience-card-heading"><div><h3>Basics</h3><p>Identity of the product. Product type controls which later steps appear.</p></div><Badge value={snapshot.revision?.status || 'DRAFT'} /></div>}
    {!viewOnly && <><p className="experience-help">Fields marked * are required for review. You can save an incomplete draft and return later.</p>
    <div className="experience-divider" /></>}
    <div className="experience-form-grid two">
      {!editorV2 && <div className="form-full"><Field label="Product type" error={fieldErrors?.type}><div className="product-type-cards">{productTypeCards.map(([cardKey, label, description, type, subType]) => { const legacyType = cardKey === 'EXPERIENCE' && form.type === 'MEALS' ? 'Meals · existing' : cardKey === 'EXPERIENCE' && form.type === 'OTHERS' ? 'Other product · existing' : label; const legacyDescription = cardKey === 'EXPERIENCE' && form.type === 'MEALS' ? 'Restaurant, dining experience, cooking class' : cardKey === 'EXPERIENCE' && form.type === 'OTHERS' ? `Existing product type · ${form.subType || 'Other'}` : description; const selected = productTypeSelected(cardKey, form.type, form.subType); return <button type="button" className={`product-type-card ${selected ? 'selected' : ''}`} aria-pressed={selected} key={cardKey} onClick={() => { if (!selected) selectProductType(subType, type as typeof form.type); }} disabled={locked}><b>{legacyType}</b><span>{legacyDescription}</span></button>; })}</div></Field></div>}
      <div className="form-full">
        <ActivityTitleField basics value={form.productName} onChange={value => set('productName', value)}
          error={fieldErrors?.productName} locked={locked || viewOnly} />
      </div>
      {vendorPicker || (adminContext && <Field label="Operated by"><input value={vendorNameOverride || 'Vendor'} readOnly /></Field>)}
      {viewOnly ? <Field label="Category"><input value={recordedCategory?.name || form.category || '—'} readOnly /></Field>
      : <Field label="Category *" error={fieldErrors?.category}><select value={form.category} onChange={(e) => { set('category', e.target.value); set('subCategory', ''); set('subCategories', []); if (editorV2 && e.target.value) {
         const categoryName = taxonomy.find(item => item.code === e.target.value)?.name || '';
         const ticket = /attractions|theme.*water|shows.*events/i.test(categoryName);
         const typeCard = productTypeCards[ticket ? 0 : 2];
         selectProductType(ticket ? 'ATTRACTION' : typeCard[4], typeCard[3] as typeof form.type);
         set('meetingModel', 'FIXED_MEETING_POINT');
         if (!snapshot.product) set('followItinerary', false);
       } }} disabled={locked}><option value="">Select a category</option>{taxonomy.filter(item => !editorV2 || editorCategories.has(item.code) || item.code === form.category).map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}</select></Field>}
      {viewOnly ? <Field label="Sub-categories"><input value={recordedTags.join(', ') || '—'} readOnly /></Field>
      : <div className={editorV2 ? 'form-full' : undefined}>
        <fieldset className="field vendor-subcategories"><legend>{singleProduct ? 'Sub-categories *' : 'Sub-category tags'}</legend>
          <div className="product-tags" data-invalid-field={fieldErrors?.subCategories ? true : undefined} aria-describedby={fieldErrors?.subCategories ? "product-subcategory-error" : undefined}>{selectedCategory?.subcategories.filter(item => !editorV2 || !['THEME_PARK', 'WATER_PARK'].includes(item.code)).map(item => {
            const selected = form.subCategories.includes(item.code);
            return <button type="button" className={`product-tag ${selected ? 'selected' : ''}`} aria-pressed={selected} key={item.id}
              onClick={() => {
                const next = selected ? form.subCategories.filter(value => value !== item.code) : [...form.subCategories, item.code];
                set('subCategories', next);
                set('subCategory', next[0] || '');
              }} disabled={locked || (singleProduct && !selected && form.subCategories.length >= 3)}>{item.name}</button>;
          }) || <small className="experience-help">Choose a category first.</small>}</div>
          <small className="experience-help">{singleProduct ? 'Choose one to three.' : 'Select all that apply.'}</small>
          {fieldErrors?.subCategories && <small className="field-error" id="product-subcategory-error" role="alert">{fieldErrors.subCategories}</small>}
        </fieldset>
      </div>}
      <Field label="Product code" hint="🔒 Generated automatically when the draft is created. Can't be edited."><input className="mono-input" value={snapshot.product?.publicCode || snapshot.product?.productCode || 'Generated when the draft is created'} readOnly /></Field>
      {editorV2
        ? <ActivityLocationFields form={form} locked={locked} onChange={set} onSaveMeetingPoint={onSaveMeetingPoint} catalogue={catalogue} fieldErrors={fieldErrors} />
        : <DestinationPicker form={form} locked={locked} onChange={set} fieldErrors={fieldErrors} catalogue={catalogue} />}
      {(!singleProduct || (adminContext && !viewOnly && (snapshot.revision?.durationValue || fieldErrors?.durationValue || fieldErrors?.durationUnit))) && <Field label="Duration *" hint="Enter a positive duration for Minutes, Hours or Days, or choose Flexible."><div className="inline-fields"><FieldFeedback error={fieldErrors?.durationValue}><input aria-label="Duration value" type="number" min="0.01" step="any" value={form.durationUnit === 'FLEXIBLE' ? '' : form.durationValue} onChange={(e) => set('durationValue', e.target.value)} disabled={locked || form.durationUnit === 'FLEXIBLE'} placeholder={form.durationUnit === 'FLEXIBLE' ? 'Not needed' : 'Duration'} /></FieldFeedback><FieldFeedback error={fieldErrors?.durationUnit}><select aria-label="Duration unit" value={form.durationUnit} onChange={(e) => { set('durationUnit', e.target.value as typeof form.durationUnit); if(e.target.value === 'FLEXIBLE') set('durationValue', ''); }} disabled={locked}><option value="">Select</option><option value="MINUTES">Minutes</option><option value="HOURS">Hours</option><option value="DAYS">Days</option><option value="FLEXIBLE">Flexible</option></select></FieldFeedback></div></Field>}
      <div className="form-full">
        {adminContext && !editorV2 ? <Field label="Guide">
          <div className="prototype-segmented-control" role="group" aria-label="Guide availability">
            <button type="button" className={form.guideIncluded === 'WITH_GUIDE' ? 'selected' : ''} onClick={() => set('guideIncluded', 'WITH_GUIDE')} disabled={locked}>With guide</button>
            <button type="button" className={form.guideIncluded === 'WITHOUT_GUIDE' ? 'selected' : ''} onClick={() => set('guideIncluded', 'WITHOUT_GUIDE')} disabled={locked}>Without guide</button>
          </div>
          {form.guideIncluded !== 'WITHOUT_GUIDE' && <div className="guide-language-picker">
            <span className="experience-help">Guide languages (select all that apply)</span>
            <div className="product-tags">{languageChoices.map(languageButton)}</div>
            {otherLanguageField}
          </div>}
        </Field> : <fieldset className="field vendor-languages" ref={languagePicker}>
          <legend>Languages your staff or guide speak</legend>
          <div className="product-tags">{primaryGuideLanguages.map(languageButton)}</div>
          <details className="advanced-details">
            <summary>More languages</summary>
            <div className="product-tags">{moreGuideLanguages.map(languageButton)}</div>
            {otherLanguageField}
          </details>
        </fieldset>}
      </div>
      {!editorV2 && <details className="advanced-details form-full" open>
        <summary>Listing settings &amp; location</summary>
        <div className="experience-advanced-content">
          <div className="experience-form-grid two">
            <Field label="Product currency *"><select value={form.currency} onChange={(e) => set('currency', e.target.value)} disabled={locked}>{form.currency && !['INR','USD','EUR','GBP','AED'].includes(form.currency) && <option value={form.currency}>{form.currency} · Existing currency</option>}<option value="INR">INR · Indian rupee</option><option value="USD">USD · US dollar</option><option value="EUR">EUR · Euro</option><option value="GBP">GBP · Pound sterling</option><option value="AED">AED · UAE dirham</option></select></Field>
            <Field label="Activity sub-type *"><select value={form.subType} onChange={(e) => set('subType', e.target.value)} disabled={locked}><option value="">Select a sub-type</option>{unsupportedLegacySubtype && <option value={form.subType}>{form.subType.replaceAll('_', ' ')} (existing)</option>}{subtypeOptions.map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select></Field>
            <Field label="Meeting model *"><select value={form.meetingModel || ''} onChange={(e) => set('meetingModel', e.target.value as typeof form.meetingModel)} disabled={locked}><option value="">Select a meeting model</option>{meetingOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
          </div>
        </div>
      </details>}
    </div>
    {adminContext && viewOnly && <div className="experience-form-grid two form-full"><Field label="Channels"><div className="product-tags">{form.channels.length ? form.channels.map((channel) => <span className="product-tag selected" key={channel}>{({ WEBSITE_APP: 'Website & app', TRAVEL_AGENTS: 'Travel agents', API_PARTNERS: 'API partners' } as Record<string, string>)[channel] || channel.replaceAll('_', ' ')}</span>) : <span className="experience-help">No sales channels configured</span>}</div></Field></div>}
    {adminContext && !viewOnly && <AdminProductSettings revisionForm={form} onRevisionChange={set} locked={locked}
      creating={!snapshot.product} canPublishDirectly={canPublishDirectly} canManageMargins={canManageMargins} />}
    {!viewOnly && <div className="experience-notice"><b>Next:</b> Describe the experience, add bookable options, then configure pricing and availability. You can save the draft at any time.</div>}
  </div>;
}
