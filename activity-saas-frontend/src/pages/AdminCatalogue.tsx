import { useEffect, useState } from 'react';
import { api } from '../api';
import ProductDestinationSettings from '../components/ProductDestinationSettings';
import { useDestinationCatalogue } from '../components/product-wizard/DestinationPicker';
import { editorCategories, type Taxonomy } from '../components/product-wizard/editorChoices';
import { destinationCityToken, indexProductDestinations, locationToken, productDestinationKey, type ProductDestination } from '../../../activity-saas-backend/src/common/product-entry-contract';
import AdminTaxonomyReview, { type CatalogueReviewTarget } from './AdminTaxonomyReview';
import { refreshAdminNavigationCounts } from '../layouts/adminNavigation';

type CatalogueCategory = Omit<Taxonomy, 'subcategories'> & {
  mmtCategoryCode: string | null; active?: boolean;
  subcategories: Array<Taxonomy['subcategories'][number] & { active?: boolean }>;
};
type Usage = {
  categories: Record<string, number>;
  subcategories?: Record<string, number>;
  languages?: Record<string, number>;
  destinations: Array<ProductDestination & { products: number; vendors: number }>;
};
const liveProductCount = (count: number) => `${count} live ${count === 1 ? 'product' : 'products'}`;

type ReviewOptions = {
  includeRetired: boolean; setIncludeRetired: (value: boolean) => void; revision: number;
  onReview: (target: CatalogueReviewTarget) => void;
};
type ReferenceChoice = { key: string; name: string; active: boolean; place?: ProductDestination };
type SignupCategory = { id: string; categoryId: string; status: boolean };

function useReferenceOptions(kind: 'destination' | 'language', includeRetired: boolean, revision: number) {
  const [items, setItems] = useState<ReferenceChoice[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    setItems(undefined);
    if (!includeRetired) return;
    let current = true;
    void api.request<ReferenceChoice[]>('/product-entry/availability/' + kind)
      .then(result => {
        if (!Array.isArray(result)) throw new Error('Catalogue availability could not be loaded.');
        if (current) setItems(result);
      })
      .catch(error => { if (current) setError((error as Error).message); });
    return () => { current = false; };
  }, [kind, includeRetired, revision]);
  return { items: includeRetired ? items : undefined, error };
}

function IncludeRetired({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="wizard-check catalogue-include-retired"><input type="checkbox" checked={checked}
    onChange={event => onChange(event.target.checked)} /> Include retired entries</label>;
}

function DestinationList({ canAdd, usage, openLocations, includeRetired, setIncludeRetired, revision, onReview }:
  ReviewOptions & { canAdd: boolean; usage: Usage | null; openLocations?: () => void }) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const [localRevision, setLocalRevision] = useState(0);
  const catalogue = useDestinationCatalogue(revision + localRevision);
  const options = useReferenceOptions('destination', includeRetired, revision + localRevision);
  const counts = new Map(usage?.destinations.map(p => [productDestinationKey(p), p]));
  const search = destinationCityToken(query);
  const choices = options.items ?? [...indexProductDestinations(catalogue.destinations)]
    .map(([key, place]) => ({ key, place, name: place.city, active: true }));
  if (editing) return <><button className="btn" onClick={() => { setEditing(false); setLocalRevision(value => value + 1); }}>Back to destinations</button><ProductDestinationSettings /></>;
  return <div>
    <div className="catalogue-tools"><input className="catalogue-city-search" aria-label="Search city" placeholder="Search city" value={query} onChange={e => setQuery(e.target.value)} />
      {canAdd && <button className="btn small primary" onClick={() => setEditing(true)}>+ Add destination</button>}
      {openLocations && <button className="btn" onClick={openLocations}>Locations</button>}
      <IncludeRetired checked={includeRetired} onChange={setIncludeRetired} /></div>
    {catalogue.error && <p role="alert">{catalogue.error}</p>}
    {options.error && <p role="alert">{options.error}</p>}
    <p className="muted">Vendors include verified operators registered in the city and verified operators with live products there.</p>
    <div className="table-wrap"><table><thead><tr><th>City</th><th>State</th><th>Country</th><th>Live products</th><th>Vendors</th></tr></thead><tbody>
      {choices.filter(choice => destinationCityToken(choice.name).includes(search)).map(({ key, place, active }) => place && <tr key={key}>
        <td>{place.city}{!active && <small>Retired</small>}
          <button type="button" className="link-button catalogue-usage-link" aria-label={`Check usage of ${place.city}, ${place.state}, ${place.country}`}
            onClick={() => onReview({ kind: 'destination', key, name: place.city })}>Check usage</button></td>
        <td>{place.state}</td><td>{place.country}</td><td>{usage ? counts.get(key)?.products ?? 0 : '—'}</td><td>{usage ? counts.get(key)?.vendors ?? 0 : '—'}</td></tr>)}
    </tbody></table></div>
  </div>;
}

function LanguageList({ canAdd, usage, includeRetired, setIncludeRetired, revision, onReview }:
  ReviewOptions & { canAdd: boolean; usage?: Record<string, number> }) {
  const [localRevision, setLocalRevision] = useState(0);
  const { guideLanguages, error, loading } = useDestinationCatalogue(revision + localRevision);
  const options = useReferenceOptions('language', includeRetired, revision + localRevision);
  const choices = options.items ?? guideLanguages.map(name => ({ key: locationToken(name), name, active: true }));
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function save() {
    setBusy(true);
    try {
      const result = await api.request<{ added: boolean }>('/product-entry/guide-languages', { method: 'POST', body: JSON.stringify({ name }) });
      setFeedback(result.added ? 'Language added.' : 'This language is already available.');
      setLocalRevision(value => value + 1);
      setName('');
      setEditing(false);
    } catch (cause) { setFeedback(cause instanceof Error ? cause.message : 'Could not save the language.'); }
    finally { setBusy(false); }
  }
  return <><div className="catalogue-tools"><p className="muted">Guide languages appear in this order in the product editor.</p>
    <IncludeRetired checked={includeRetired} onChange={setIncludeRetired} /></div>
    {error && <p role="alert">The latest guide languages could not be loaded.</p>}
    {options.error && <p role="alert">{options.error}</p>}
    <ul className="catalogue-languages">{choices.map(({ key, name, active }) => <li key={key}>
      <button type="button" className="catalogue-language" aria-label={`Check usage of ${name}`}
        aria-description={[active ? '' : 'Retired', usage ? liveProductCount(usage[key] ?? 0) : ''].filter(Boolean).join('. ') || undefined}
        onClick={() => onReview({ kind: 'language', key, name })}>{name}
        {!active && <small>Retired</small>}
        {usage && <small>{liveProductCount(usage[key] ?? 0)}</small>}
      </button>
    </li>)}</ul>
    {canAdd && (editing ? <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <label>Language name <input required maxLength={64} autoFocus disabled={busy} value={name} onChange={event => setName(event.target.value)} /></label>
      <button className="btn primary" disabled={busy || !name.trim()}>Save language</button>
      <button type="button" className="btn" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
    </form> : <button className="btn small" disabled={loading} onClick={() => { setFeedback(''); setEditing(true); }}>Add language</button>)}
    {feedback && <p role="status">{feedback}</p>}
  </>;
}

function CategoryMapping({ category, canEdit, openMapping, onSaved }: {
  category: CatalogueCategory; canEdit: boolean; openMapping: boolean;
  onSaved: (code: string | null, refreshedListings: number) => void;
}) {
  const [editing, setEditing] = useState(canEdit && openMapping);
  const [draft, setDraft] = useState(category.mmtCategoryCode || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setBusy(true);
    setError('');
    try {
      const saved = await api.request<{ mmtCategoryCode: string | null; refreshedListings?: number }>(`/admin/catalogue/categories/${encodeURIComponent(category.id)}/mmt-mapping`, {
        method: 'PATCH', body: JSON.stringify({ code: draft.trim(), previousCode: category.mmtCategoryCode }),
      });
      onSaved(saved.mmtCategoryCode, saved.refreshedListings ?? 0);
      refreshAdminNavigationCounts();
      setEditing(false);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save the mapping.'); }
    finally { setBusy(false); }
  }
  if (!editing || !canEdit) return <><td><span className="status-pill">{category.mmtCategoryCode || 'Unmapped'}</span></td><td>{canEdit &&
    <button className="btn small" aria-label={`Edit mapping for ${category.name}`} onClick={() => { setDraft(category.mmtCategoryCode || ''); setError(''); setEditing(true); }}>Edit</button>}</td></>;
  return <><td colSpan={2}><form onSubmit={event => { event.preventDefault(); void save(); }}>
    <input aria-label={`MMT code for ${category.name}`} maxLength={64} pattern="([A-Z0-9][A-Z0-9_]*)?" value={draft} autoFocus
      disabled={busy} onChange={event => setDraft(event.target.value.toUpperCase())} />
    <button className="btn small primary" disabled={busy}>Save</button>
    <button type="button" className="btn small" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
    {error && <span role="alert">{error}</span>}
  </form></td></>;
}

export default function AdminCatalogue({ canManageDestinations, canManageSignup, canEditMapping, canOpenProducts = false, openLocations, initialSignup }: {
  canManageDestinations: boolean;
  canManageSignup: boolean;
  canEditMapping: boolean;
  canOpenProducts?: boolean;
  openLocations?: () => void;
  initialSignup?: boolean;
}) {
  const [tab, setTab] = useState(initialSignup && canManageSignup ? 'Vendor sign-up' : 'Categories');
  const [mapCategory] = useState(() => canEditMapping ? new URLSearchParams(window.location.search).get('mapCategory') : null);
  const [feedReturn] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const productId = query.get('returnProduct');
    const channelId = query.get('returnChannel');
    const target = new URLSearchParams({ section: 'sync-errors' });
    if (productId && channelId) { target.set('productId', productId); target.set('channelId', channelId); }
    return import.meta.env.BASE_URL + 'admin/distribution?' + target;
  });
  const [categories, setCategories] = useState<CatalogueCategory[]>([]);
  const [mappingNotice, setMappingNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState('');
  const [includeRetired, setIncludeRetired] = useState(false);
  const [taxonomyRevision, setTaxonomyRevision] = useState(0);
  const [reviewTarget, setReviewTarget] = useState<CatalogueReviewTarget>();
  const reviewOptions = { includeRetired, setIncludeRetired, revision: taxonomyRevision, onReview: setReviewTarget };
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.request<CatalogueCategory[]>(includeRetired ? '/admin/catalogue/taxonomy' : '/vendor/activity-categories').then(data => {
      if (active) setCategories(data.filter(row => editorCategories.has(row.code) || row.id === mapCategory));
    }).catch(() => { if (active) setError('Categories could not be loaded.'); }).finally(() => { if (active) setLoading(false); });
    api.request<Usage>('/admin/catalogue/usage').then(data => { if (active) setUsage(data); }).catch(() => { if (active) setError('Catalogue usage could not be loaded.'); });
    return () => { active = false; };
  }, [mapCategory, includeRetired, taxonomyRevision]);
  const [options, setOptions] = useState<SignupCategory[]>([]);
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupError, setSignupError] = useState('');
  useEffect(() => {
    if (!canManageSignup || tab !== 'Categories') return;
    let active = true;
    setSignupError('');
    api.request<{ items: SignupCategory[] }>('/admin/registration-offer-types')
      .then(data => { if (active) setOptions(data.items); })
      .catch(() => { if (active) setSignupError('Vendor sign-up options could not be loaded.'); });
    return () => { active = false; };
  }, [canManageSignup, tab, taxonomyRevision]);
  async function changeSignup(option: SignupCategory) {
    setSignupBusy(true);
    setSignupError('');
    try {
      const saved = await api.request<{ items: SignupCategory[] }>(`/admin/registration-offer-types/${encodeURIComponent(option.id)}`, {
        method: 'PATCH', body: JSON.stringify({ status: !option.status }),
      });
      setOptions(saved.items);
    } catch (cause) { setSignupError(cause instanceof Error ? cause.message : 'Could not save the sign-up option.'); }
    finally { setSignupBusy(false); }
  }
  const tabs = ['Categories', 'Destinations', 'Languages', ...(canManageSignup ? ['Vendor sign-up'] : [])];
  return <section className="admin-catalogue">
    <div className="admin-hero"><div><h2>Catalogue setup</h2><p className="muted">Manage the lists used by vendors, agents and channels.</p></div>
      {mapCategory && <a className="btn" href={feedReturn}>Back to feed errors</a>}
    </div>
    <div className="catalogue-tabs" role="group" aria-label="Catalogue sections">{tabs.map(name => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</div>
    {error && <p role="alert">{error}</p>}
    {signupError && <p role="alert">{signupError}</p>}
    {mappingNotice && <div className="alert success" role="status">{mappingNotice}</div>}
    {tab === 'Categories' && mapCategory && !loading && !error && !categories.some(category => category.id === mapCategory) &&
      <p role="alert">This category is no longer available for mapping.</p>}
    {tab === 'Vendor sign-up' ? <div className="overview-card"><p>Vendor sign-up and owner invitations use the Categories list.</p>
      <p className="muted">Use the Show at sign-up switch on each category to choose which options appear.</p>
      <button className="btn" onClick={() => setTab('Categories')}>Choose categories for sign-up</button></div> : <div className="overview-card">
      {tab === 'Destinations' ? <DestinationList {...reviewOptions} usage={usage} canAdd={canManageDestinations} openLocations={openLocations} /> :
        tab === 'Languages' ? <LanguageList {...reviewOptions} canAdd={canManageDestinations} usage={usage?.languages} /> :
        <><IncludeRetired checked={includeRetired} onChange={setIncludeRetired} />
        {loading ? <p role="status">Loading categories…</p> : !categories.length ? <p>No product categories to display.</p> :
        <div className="table-wrap"><table><thead><tr><th>Category</th><th>Sub-categories</th><th>Live products</th>{canManageSignup && <th>Show at sign-up</th>}<th>MMT mapping</th><th aria-label="Mapping actions" /></tr></thead><tbody>
          {categories.map(category => {
            const option = options.find(item => item.categoryId === category.id);
            return <tr key={category.id}><td>{category.name}{category.active === false && <small>Retired</small>}
              <button type="button" className="link-button catalogue-usage-link" aria-label={`Check usage of ${category.name}`}
                onClick={() => setReviewTarget({ categoryId: category.id, name: category.name })}>Check usage</button></td>
              <td><details><summary>{category.subcategories.length} sub-categories</summary><ul>{category.subcategories.map(sub => <li key={sub.id}>{sub.name}
                {sub.active === false && <small>Retired</small>}
                {usage?.subcategories && <small>{liveProductCount(usage.subcategories[sub.id] ?? 0)}</small>}
                <button type="button" className="link-button catalogue-usage-link" aria-label={`Check usage of ${sub.name}`}
                  onClick={() => setReviewTarget({ categoryId: category.id, subcategoryId: sub.id, name: sub.name })}>Check usage</button>
              </li>)}</ul></details></td><td>{usage ? usage.categories[category.code] ?? 0 : '—'}</td>
              {canManageSignup && <td><input type="checkbox" role="switch" aria-label={`Show ${category.name} at sign-up`} checked={option?.status ?? false} disabled={!option || signupBusy || category.active === false} onChange={() => { if (option) void changeSignup(option); }} /></td>}
              <CategoryMapping category={category} canEdit={canEditMapping && category.active !== false} openMapping={category.id === mapCategory} onSaved={(code, refreshedListings) => {
                setCategories(current => current.map(row => row.id === category.id ? { ...row, mmtCategoryCode: code } : row));
                setMappingNotice(refreshedListings
                  ? `Mapping saved. Refreshed ${refreshedListings} MakeMyTrip ${refreshedListings === 1 ? 'listing' : 'listings'}.`
                  : 'Mapping saved.');
              }} />
            </tr>;
          })}
        </tbody></table></div>}</>}
    </div>}
    {reviewTarget && <AdminTaxonomyReview target={reviewTarget} canManage={canManageDestinations} canOpenProducts={canOpenProducts}
      onClose={() => setReviewTarget(undefined)} onSaved={active => {
        setMappingNotice(`${reviewTarget.name} ${active ? 'restored' : 'retired'}.`);
        setReviewTarget(undefined);
        setIncludeRetired(true);
        setTaxonomyRevision(value => value + 1);
      }} />}
  </section>;
}
