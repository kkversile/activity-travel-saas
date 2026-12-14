import { Field } from '../Ui';

export type ProductAddOn = { id: string; name: string; price: string };

export default function ProductAddOnsEditor({ value, currency, onChange, locked, fieldErrors }: { fieldErrors?: Record<string, string>;
  value: ProductAddOn[]; currency: string; onChange: (value: ProductAddOn[]) => void; locked: boolean;
}) {
  function update(id: string, key: 'name' | 'price', next: string) {
    onChange(value.map(item => item.id === id ? { ...item, [key]: next } : item));
  }
  return <details className="advanced-details experience-step-card" open={value.length > 0 || undefined}>
    <summary>Add-ons guests can buy</summary>
    <div className="experience-advanced-content">
      <p>Optional extras for any rate plan on this product. Enter the price each guest will see.</p>
      {value.map((item, index) => <div className="product-extra-row" key={item.id}>
        <Field label={`Add-on ${index + 1} name`} error={fieldErrors?.[item.id + "-name"]}><input maxLength={80} value={item.name} disabled={locked} onChange={event => update(item.id, 'name', event.target.value)} /></Field>
        <Field label={`Add-on ${index + 1} price (${currency})`} error={fieldErrors?.[item.id + "-price"]}><input inputMode="decimal" value={item.price} disabled={locked} onChange={event => update(item.id, 'price', event.target.value)} /></Field>
        {!locked && <button type="button" className="link-button" aria-label={'Remove add-on ' + (index + 1)} onClick={() => onChange(value.filter(entry => entry.id !== item.id))}>Remove</button>}
      </div>)}
      {!locked && <button type="button" className="btn small" disabled={value.length >= 20} onClick={() => onChange([...value, { id: crypto.randomUUID(), name: '', price: '' }])}>Add an extra</button>}
    </div>
  </details>;
}
