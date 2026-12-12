import ActivityLocationFields from './ActivityLocationFields';
import DestinationPicker, { useDestinationCatalogue } from './DestinationPicker';
import { PRODUCT_SUBTYPES } from '../../../../activity-saas-backend/src/common/product-entry-contract';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { Badge, Field, FieldFeedback } from '../Ui';
import type { WizardStepProps } from './types';

const productTypeCards: Array<[string, string, string, string, string]> = [['ATTRACTION', 'Attraction ticket', 'Theme park, museum, ASI monument', 'ACTIVITY', 'ATTRACTION'], ['GUIDED_TOUR', 'Guided tour', 'Day tour, walking tour, city tour', 'ACTIVITY', 'GUIDED_TOUR'], ['EXPERIENCE', 'Activity', 'Scuba, paragliding, trek, workshop', 'ACTIVITY', 'EXPERIENCE'], ['TRANSFER', 'Transfer / ferry', 'Point-to-point, seat map, sectors', 'TRANSFER', 'POINT_TO_POINT'], ['COMBO', 'Combo', 'Two or more products sold together', 'PACKAGE_ADDON', 'EXCURSION']];
const subTypeOptions = PRODUCT_SUBTYPES;
const meetingOptions = [['FIXED_MEETING_POINT', 'Fixed meeting point'], ['PICKUP_AVAILABLE', 'Pickup available'], ['FLEXIBLE_ENTRY', 'Flexible entry']];
const editorCategories = new Set(['ATTRACTIONS_LANDMARKS', 'THEME_WATER_PARKS', 'TOURS_SIGHTSEEING', 'ADVENTURE', 'WATER_SPORTS_BEACH', 'WILDLIFE_NATURE', 'CRUISES_BOAT_RIDES', 'CULTURE_WORKSHOPS', 'FOOD_DRINK', 'WELLNESS', 'SHOWS_EVENTS', 'TRANSFERS']);
type Taxonomy = { id: string; code: string; name: string; subcategories: Array<{ id: string; code: string; name: string }> };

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

export default function BasicInfoStep({ revisionForm: form, onRevisionChange: set, onSaveMeetingPoint, locked, snapshot, vendorNameOverride, singleProduct, editorV2, fieldErrors, adminContext = false, viewOnly = false }: WizardStepProps & { vendorNameOverride?: string }) {
  const catalogue = useDestinationCatalogue();
  const [taxonomy, setTaxonomy] = useState<Taxonomy[]>([]);
  const [vendorName, setVendorName] = useState(vendorNameOverride || 'Current vendor account');
  useEffect(() => { void api.request<Taxonomy[]>('/vendor/activity-categories').then(setTaxonomy).catch(() => undefined); if (vendorNameOverride) { setVendorName(vendorNameOverride); return; } void api.request<{ displayName?: string | null; legalBusinessName?: string; tenant?: { name?: string }}>('/vendor/profile').then((profile) => setVendorName(profile.displayName || profile.legalBusinessName || profile.tenant?.name || 'Current vendor account')).catch(() => undefined); }, [vendorNameOverride]);
  const subtypeOptions = subTypeOptions[form.type] || [];
  const unsupportedLegacySubtype = Boolean(form.subType && !subtypeOptions.includes(form.subType));
  const selectedCategory = taxonomy.find((item) => item.code === form.category);
  const guideLanguages = form.guideLanguages.split(',').map((value) => value.trim()).filter(Boolean);
  const guideLanguageOptions = ["English", "Hindi", "Bengali", "Marathi", "Telugu", "Tamil", "Gujarati", "Kannada", "Malayalam", "Odia", "Punjabi", "Assamese", "Urdu", "Konkani", "Nepali", "Kashmiri"];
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
      aria-pressed={selected} disabled={locked} onClick={() => toggleGuideLanguage(language)}>{language}</button>;
  }
  function toggleChannel(channel: string) {
    set('channels', form.channels.includes(channel) ? form.channels.filter((value) => value !== channel) : [...form.channels, channel]);
  }
  return <div className="experience-step-card">
    {!editorV2 && <div className="experience-card-heading"><div><h3>Basics</h3><p>Identity of the product. Product type controls which later steps appear.</p></div><Badge value={snapshot.revision?.status || 'DRAFT'} /></div>}
    <p className="experience-help">Fields marked * are required for review. You can save an incomplete draft and return later.</p>
    <div className="experience-divider" />
    <div className="experience-form-grid two">
      {!editorV2 && <div className="form-full"><Field label="Product type" error={fieldErrors?.type}><div className="product-type-cards">{productTypeCards.map(([cardKey, label, description, type, subType]) => { const legacyType = cardKey === 'EXPERIENCE' && form.type === 'MEALS' ? 'Meals · existing' : cardKey === 'EXPERIENCE' && form.type === 'OTHERS' ? 'Other product · existing' : label; const legacyDescription = cardKey === 'EXPERIENCE' && form.type === 'MEALS' ? 'Restaurant, dining experience, cooking class' : cardKey === 'EXPERIENCE' && form.type === 'OTHERS' ? `Existing product type · ${form.subType || 'Other'}` : description; const selected = productTypeSelected(cardKey, form.type, form.subType); return <button type="button" className={`product-type-card ${selected ? 'selected' : ''}`} aria-pressed={selected} key={cardKey} onClick={() => { if (!selected) selectProductType(subType, type as typeof form.type); }} disabled={locked}><b>{legacyType}</b><span>{legacyDescription}</span></button>; })}</div></Field></div>}
      <div className="form-full">
        <Field label="Product title *" error={fieldErrors?.productName}>
          <input autoFocus maxLength={80} value={form.productName} onChange={(e) => set('productName', e.target.value)} disabled={locked} placeholder="e.g. Sunrise tea estate walk" />
        </Field>
      </div>
      <Field label="Operated by" hint="🔒 Your business, shown on the listing."><input value={vendorName} readOnly /></Field>
      <Field label="Product code" hint="🔒 Generated automatically when the draft is created. Can't be edited."><input className="mono-input" value={snapshot.product?.publicCode || snapshot.product?.productCode || 'Generated when the draft is created'} readOnly /></Field>
      <Field label="Category *" error={fieldErrors?.category}><select value={form.category} onChange={(e) => { set('category', e.target.value); set('subCategory', ''); set('subCategories', []); if (editorV2 && e.target.value) {
         const categoryName = taxonomy.find(item => item.code === e.target.value)?.name || '';
         const ticket = /attractions|theme.*water|shows.*events/i.test(categoryName);
         const typeCard = productTypeCards[ticket ? 0 : 2];
         selectProductType(ticket ? 'ATTRACTION' : typeCard[4], typeCard[3] as typeof form.type);
         set('meetingModel', 'FIXED_MEETING_POINT');
         if (!snapshot.product) set('followItinerary', false);
       } }} disabled={locked}><option value="">Select a category</option>{taxonomy.filter(item => !editorV2 || editorCategories.has(item.code) || item.code === form.category).map((item) => <option key={item.id} value={item.code}>{item.name}</option>)}</select></Field>
      <div className={editorV2 ? 'form-full' : undefined}>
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
      </div>
      {editorV2
        ? <ActivityLocationFields form={form} locked={locked} onChange={set} onSaveMeetingPoint={onSaveMeetingPoint} catalogue={catalogue} fieldErrors={fieldErrors} />
        : <DestinationPicker form={form} locked={locked} onChange={set} fieldErrors={fieldErrors} catalogue={catalogue} />}
      {!singleProduct && <Field label="Duration *" hint="Enter a positive duration for Minutes, Hours or Days, or choose Flexible."><div className="inline-fields"><FieldFeedback error={fieldErrors?.durationValue}><input aria-label="Duration value" type="number" min="0.01" step="any" value={form.durationUnit === 'FLEXIBLE' ? '' : form.durationValue} onChange={(e) => set('durationValue', e.target.value)} disabled={locked || form.durationUnit === 'FLEXIBLE'} placeholder={form.durationUnit === 'FLEXIBLE' ? 'Not needed' : 'Duration'} /></FieldFeedback><FieldFeedback error={fieldErrors?.durationUnit}><select aria-label="Duration unit" value={form.durationUnit} onChange={(e) => { set('durationUnit', e.target.value as typeof form.durationUnit); if(e.target.value === 'FLEXIBLE') set('durationValue', ''); }} disabled={locked}><option value="">Select</option><option value="MINUTES">Minutes</option><option value="HOURS">Hours</option><option value="DAYS">Days</option><option value="FLEXIBLE">Flexible</option></select></FieldFeedback></div></Field>}
      <div className="form-full">
        {adminContext ? <Field label="Guide">
          <div className="prototype-segmented-control" role="group" aria-label="Guide availability">
            <button type="button" className={form.guideIncluded === 'WITH_GUIDE' ? 'selected' : ''} onClick={() => set('guideIncluded', 'WITH_GUIDE')} disabled={locked}>With guide</button>
            <button type="button" className={form.guideIncluded === 'WITHOUT_GUIDE' ? 'selected' : ''} onClick={() => set('guideIncluded', 'WITHOUT_GUIDE')} disabled={locked}>Without guide</button>
          </div>
          {form.guideIncluded !== 'WITHOUT_GUIDE' && <div className="guide-language-picker">
            <span className="experience-help">Guide languages (select all that apply)</span>
            <div className="product-tags">{guideLanguageOptions.map(languageButton)}</div>
          </div>}
        </Field> : <fieldset className="field vendor-languages">
          <legend>Languages your staff or guide speak</legend>
          <div className="product-tags">{guideLanguageOptions.map(languageButton)}</div>
          <details className="advanced-details">
            <summary>More languages</summary>
            <div className="product-tags">{['French', 'German', 'Spanish', 'Japanese'].map(languageButton)}</div>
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
    {adminContext && !viewOnly && <div className="experience-form-grid two form-full"><Field label="Sell on"><div className="admin-choice-row"><label><input type="checkbox" checked={form.channels.includes('WEBSITE_APP')} onChange={() => toggleChannel('WEBSITE_APP')} disabled={locked} /> Website &amp; app</label><label><input type="checkbox" checked={form.channels.includes('TRAVEL_AGENTS')} onChange={() => toggleChannel('TRAVEL_AGENTS')} disabled={locked} /> Travel agents</label><label><input type="checkbox" checked={form.channels.includes('API_PARTNERS')} onChange={() => toggleChannel('API_PARTNERS')} disabled={locked} /> API partners</label></div></Field><Field label="Ranking boost"><select value={form.adminRankingBoost} onChange={(event) => set('adminRankingBoost', event.target.value as typeof form.adminRankingBoost)} disabled={locked}><option value="NONE">None</option><option value="PLUS_ONE">+1 (featured in city)</option><option value="PLUS_TWO">+2 (homepage carousel)</option></select><small className="experience-help">Applied to marketplace relevance ranking after destination and text matches.</small></Field></div>}
    <div className="experience-notice"><b>Next:</b> Describe the experience, add bookable options, then configure pricing and availability. You can save the draft at any time.</div>
  </div>;
}
