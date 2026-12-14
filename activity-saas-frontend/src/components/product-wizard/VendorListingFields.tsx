import { useId } from 'react';
import { FieldFeedback } from '../Ui';
import ListingAssistant from './ListingAssistant';
import ListingRewrite from './ListingRewrite';
import type { WizardStepProps } from './types';

const listingFields = [
  { key: 'shortDescription', rewrite: 'summary', label: 'Short summary', rows: 1, hint: 'Shown on listing cards · 20–160 characters' },
  { key: 'description', rewrite: 'description', label: 'Full description', rows: 5, hint: 'At least 100 characters' },
  { key: 'highlights', rewrite: 'highlights', label: 'Highlights', rows: 4, hint: '3 to 6 lines · up to 100 characters each' },
  { key: 'included', rewrite: 'inclusion', label: "What's included", rows: 4, hint: 'One per line' },
  { key: 'notIncluded', rewrite: 'exclusion', label: "What's not included", rows: 3, hint: 'One per line. Be specific to avoid disputes on the day.' },
  { key: 'thingsToKnow', rewrite: null, label: 'Know before you go', rows: 3, hint: 'What to carry, dress code, rules' },
] as const;

type Props = Pick<WizardStepProps, 'revisionForm' | 'onRevisionChange' | 'locked' | 'fieldErrors'>;

export default function VendorListingFields({ revisionForm: form, onRevisionChange: set, locked, fieldErrors }: Props) {
  const prefix = useId();
  return <div className="experience-form-grid vendor-details-v2">
    {!locked && <ListingAssistant form={form} apply={set} />}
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
          <small id={id + '-hint'}>{hint}</small>
          {rewrite && !locked && <ListingRewrite field={rewrite} label={label} value={form[key]}
            context={{
              title: form.productName.length <= 80 ? form.productName : undefined,
              category: form.category.length <= 100 ? form.category : undefined,
              destination: [form.cityName, form.stateName, form.countryName].filter(Boolean).join(', ').slice(0, 80),
              summary: rewrite !== 'summary' && form.shortDescription.length <= 160 ? form.shortDescription : undefined,
              description: rewrite !== 'summary' && rewrite !== 'description' ? form.description.trim().slice(0, 10000) : undefined,
            }}
            onApply={value => set(key, value)} />}
        </div>
      </div>;
    })}
  </div>;
}
