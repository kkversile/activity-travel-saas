import { useEffect, useState } from 'react';
import { api } from '../api';
import { Field } from '../components/Ui';
import { ruleScopeLabels } from './AdminPricingRules';

type TargetScope = Exclude<keyof typeof ruleScopeLabels, 'GLOBAL'>;
export type PricingScopeOption = {
  key: string;
  name: string;
  detail?: string;
  target: {
    vendorTenantId?: string;
    productId?: string;
    variantId?: string;
    ratePlanId?: string;
    agentGroupId?: string;
    agentTenantId?: string;
    agentTier?: string;
    categoryCity?: { category: string; cityName: string; stateName: string; countryName: string };
  };
};
type SearchResult = { options: PricingScopeOption[]; more: boolean };

export default function AdminPricingScopePicker({ scope, selected, onSelect }: {
  scope: TargetScope;
  selected?: PricingScopeOption;
  onSelect: (option?: PricingScopeOption) => void;
}) {
  const [search, setSearch] = useState('');
  const [result, setResult] = useState<{ query: string; data?: SearchResult; error?: string }>();
  const query = search.trim();
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ scope, q: query });
      void api.request<SearchResult>(`/admin/commercial-rules/scope-options?${params}`)
        .then(data => { if (active) setResult({ query, data }); })
        .catch(error => { if (active) setResult({ query, error: (error as Error).message }); });
    }, 150);
    return () => { active = false; window.clearTimeout(timer); };
  }, [scope, query]);

  const current = result?.query === query ? result : undefined;
  const matches = current?.data?.options ?? [];
  const choices = selected && !matches.some(option => option.key === selected.key) ? [selected, ...matches] : matches;
  const label = ruleScopeLabels[scope];
  const selectedLabel = selected ? [selected.name, selected.detail].filter(Boolean).join(' · ') : undefined;
  return <div className="admin-pricing-scope-picker">
    <Field label={`Search ${label.toLowerCase()}`}>
      <input type="search" maxLength={200} value={search} onChange={event => setSearch(event.target.value)} />
    </Field>
    <div>
      <Field label={label} error={current?.error} hint={current?.data?.more ? 'Search to narrow the results.' : undefined}>
        <select aria-label={label} title={selectedLabel} value={selected?.key ?? ''} disabled={!choices.length}
          onChange={event => onSelect(choices.find(option => option.key === event.target.value))}>
          <option value="">{!current ? 'Loading choices…' : matches.length ? 'Select a match' : 'No matches'}</option>
          {choices.map(option => <option key={option.key} value={option.key}>
            {[option.name, option.detail].filter(Boolean).join(' · ')}
          </option>)}
        </select>
      </Field>
      {selectedLabel && <small className="admin-pricing-selected-scope">{selectedLabel}</small>}
    </div>
  </div>;
}
