import { listingFields as fieldNames, type ListingKey } from '../../../../activity-saas-backend/src/common/listing-draft';
import { minimumActivityHighlights } from '../../../../activity-saas-backend/src/common/single-product-qc';
import './vendor-review.css';
import { useId } from 'react';
import { FieldFeedback } from '../Ui';
import ListingAssistant from './ListingAssistant';
import ListingRewrite from './ListingRewrite';
import ActivityTitleField from './ActivityTitleField';
import type { WizardStepProps } from './types';

const listingFields = [
  { key: 'shortDescription', rewrite: 'summary', label: 'Short summary', rows: 1, hint: 'Shown on listing cards · 20–160 characters' },
  { key: 'description', rewrite: 'description', label: 'Full description', rows: 5, hint: 'At least 100 characters' },
  { key: 'highlights', rewrite: 'highlights', label: 'Highlights', rows: 4, hint: 'One item per line' },
  { key: 'included', rewrite: 'inclusion', label: "What's included", rows: 4, hint: 'One per line' },
  { key: 'notIncluded', rewrite: 'exclusion', label: "What's not included", rows: 3, hint: 'One per line. Be specific to avoid disputes on the day.' },
  { key: 'thingsToKnow', rewrite: 'thingsToKnow', label: 'Know before you go', rows: 3, hint: 'What to carry, dress code, rules' },
] as const;

type Props = Pick<WizardStepProps, 'revisionForm' | 'onRevisionChange' | 'locked' | 'fieldErrors' | 'adminContext'>;

export default function VendorListingFields({ revisionForm: form, onRevisionChange: set, locked, fieldErrors, adminContext }: Props) {
  const prefix = useId();
  const review = form.listingReview;
  const verified = review?.verifiedAt || review?.confirm;
  function reviewField(key: ListingKey) {
    const element = document.getElementById(prefix + key);
    element?.focus({ preventScroll: true });
    element?.scrollIntoView?.({ block: 'center' });
  }
  return <div className="experience-form-grid vendor-details-v2">
    {!locked && <ListingAssistant form={form} apply={set} />}
    {!!review?.fields.length && <section className="vendor-verification" aria-label="AI content verification">
      <strong>AI-assisted content</strong>
      <p>Review the facts and wording in each field before submitting. You can save a draft at any time.</p>
      <div className="verification-fields">{review.fields.map(key =>
        <button key={key} type="button" className="link-button" onClick={() => reviewField(key)}>{fieldNames[key]}</button>)}</div>
      {verified ? <span role="status">{review.verifiedAt ? 'Verified by vendor' : 'Verified locally. Save the draft to record your review.'}</span>
        : adminContext || locked ? <span>Vendor verification pending</span> :
        <label className="wizard-check"><input type="checkbox" checked={false}
          disabled={review.fields.some(key => key !== 'thingsToKnow' && !form[key].trim())}
          onChange={() => set('listingReview', { fields: review.fields, confirm: true })} />
          I verified the accuracy of these AI-assisted fields.</label>}
      {review.confirm && <button type="button" className="link-button" onClick={() => set('listingReview', { fields: review.fields, reset: true })}>Undo verification</button>}
    </section>}
    <ActivityTitleField value={form.productName} onChange={value => set('productName', value)}
      error={fieldErrors?.productName} locked={locked} />
    {listingFields.map(({ key, rewrite, label, rows, hint }) => {
      const id = prefix + key;
      const props = {
        id, value: form[key], disabled: locked, 'aria-describedby': id + '-hint',
        onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(key, event.target.value),
      };
      return <div className="field vendor-listing-field" key={key}>
        <label htmlFor={id}>{label}{key !== 'thingsToKnow' && ' *'}</label>
        <FieldFeedback error={fieldErrors?.[key]}>
          {key === 'shortDescription'
            ? <input type="text" {...props} />
            : <textarea rows={rows} {...props} />}
        </FieldFeedback>
        <div className="vendor-field-tools">
          {review?.fields.includes(key) && <small className="verification-origin">AI-assisted</small>}
          <small id={id + '-hint'}>{key === 'highlights'
            ? minimumActivityHighlights(form.subType) + ' to 6 lines · up to 100 characters each' : hint}</small>
          {!locked && <ListingRewrite field={rewrite} label={label} value={form[key]}
            context={rewrite === 'thingsToKnow' ? undefined : {
              title: form.productName.length <= 80 ? form.productName : undefined,
              category: form.category.length <= 100 ? form.category : undefined,
              destination: [form.cityName, form.stateName, form.countryName].filter(Boolean).join(', ').slice(0, 80),
              summary: rewrite !== 'summary' && form.shortDescription.length <= 160 ? form.shortDescription : undefined,
              description: rewrite !== 'summary' && rewrite !== 'description' ? form.description.trim().slice(0, 10000) : undefined,
            }}
            onApply={value => {
              set(key, value);
              set('listingReview', { fields: [...new Set([...(review?.fields || []), key])], reset: true });
            }} />}
        </div>
      </div>;
    })}
  </div>;
}
