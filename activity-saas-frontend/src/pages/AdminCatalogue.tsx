import { useEffect, useState } from 'react';
import { api } from '../api';
import AdminRegistrationOfferTypes, { type OfferType } from './AdminRegistrationOfferTypes';
import ProductDestinationSettings from '../components/ProductDestinationSettings';
import { useDestinationCatalogue } from '../components/product-wizard/DestinationPicker';
import { editorCategories, type Taxonomy } from '../components/product-wizard/editorChoices';

type CatalogueCategory = Taxonomy & { mmtCategoryCode: string | null };
type Place = { country: string; state: string; city: string };
type Usage = { categories: Record<string, number>; destinations: Array<Place & { products: number; vendors: number }> };
const placeKey = (p: Place) => JSON.stringify([p.country,p.state,p.city].map(value => value.trim().toLowerCase()));

function DestinationList({ canAdd, usage, openLocations }: { canAdd: boolean; usage: Usage | null; openLocations?: () => void }) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(0);
  const catalogue = useDestinationCatalogue(revision);
  const counts = new Map(usage?.destinations.map(p => [placeKey(p), p]));
  if (editing) return <><button className="btn" onClick={() => { setEditing(false); setRevision(revision + 1); }}>Back to destinations</button><ProductDestinationSettings /></>;
  return <div>
    <div className="admin-dashboard-tools"><input aria-label="Search city" placeholder="Search city" value={query} onChange={e => setQuery(e.target.value)} />
      {canAdd && <button className="btn primary" onClick={() => setEditing(true)}>Add destination</button>}
      {openLocations && <button className="btn" onClick={openLocations}>Locations</button>}</div>
    {catalogue.error && <p role="alert">{catalogue.error}</p>}
    <div className="table-wrap"><table><thead><tr><th>City</th><th>State</th><th>Country</th><th>Live products</th><th>Vendors</th></tr></thead><tbody>
      {catalogue.destinations.filter(p => p.city.toLowerCase().includes(query.trim().toLowerCase())).map(p => <tr key={placeKey(p)}>
        <td>{p.city}</td><td>{p.state}</td><td>{p.country}</td><td>{usage ? counts.get(placeKey(p))?.products ?? 0 : '—'}</td><td>{usage ? counts.get(placeKey(p))?.vendors ?? 0 : '—'}</td></tr>)}
    </tbody></table></div>
  </div>;
}

function LanguageList({ canAdd }: { canAdd: boolean }) {
  const [revision, setRevision] = useState(0);
  const { guideLanguages, error, loading } = useDestinationCatalogue(revision);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function save() {
    setBusy(true);
    try {
      const result = await api.request<{ added: boolean }>('/product-entry/guide-languages', { method: 'POST', body: JSON.stringify({ name }) });
      setFeedback(result.added ? 'Language added.' : 'This language is already available.');
      setRevision(value => value + 1);
      setName('');
      setEditing(false);
    } catch (cause) { setFeedback(cause instanceof Error ? cause.message : 'Could not save the language.'); }
    finally { setBusy(false); }
  }
  return <><p className="muted">Guide languages appear in this order in the product editor.</p>
    {error && <p role="alert">The latest guide languages could not be loaded.</p>}
    <ul className="catalogue-languages">{guideLanguages.map(language => <li key={language}>{language}</li>)}</ul>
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

export default function AdminCatalogue({ canManageDestinations, canManageSignup, canEditMapping, openLocations }: {
  canManageDestinations: boolean;
  canManageSignup: boolean;
  canEditMapping: boolean;
  openLocations?: () => void;
}) {
  const [tab, setTab] = useState('Categories');
  const [mapCategory] = useState(() => canEditMapping ? new URLSearchParams(window.location.search).get('mapCategory') : null);
  const [categories, setCategories] = useState<CatalogueCategory[]>([]);
  const [mappingNotice, setMappingNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api.request<CatalogueCategory[]>('/vendor/activity-categories').then(data => {
      if (active) setCategories(data.filter(row => editorCategories.has(row.code) || row.id === mapCategory));
    }).catch(() => { if (active) setError('Categories could not be loaded.'); }).finally(() => { if (active) setLoading(false); });
    api.request<Usage>('/admin/catalogue/usage').then(data => { if (active) setUsage(data); }).catch(() => { if (active) setError('Catalogue usage could not be loaded.'); });
    return () => { active = false; };
  }, [mapCategory]);
  const [options, setOptions] = useState<OfferType[]>([]);
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupError, setSignupError] = useState('');
  useEffect(() => {
    if (!canManageSignup || tab !== 'Categories') return;
    let active = true;
    setSignupError('');
    api.request<{ items: OfferType[] }>('/admin/registration-offer-types')
      .then(data => { if (active) setOptions(data.items); })
      .catch(() => { if (active) setSignupError('Vendor sign-up options could not be loaded.'); });
    return () => { active = false; };
  }, [canManageSignup, tab]);
  async function changeSignup(option: OfferType) {
    setSignupBusy(true);
    setSignupError('');
    try {
      const saved = await api.request<{ items: OfferType[] }>(`/admin/registration-offer-types/${encodeURIComponent(option.id)}`, {
        method: 'PATCH', body: JSON.stringify({ status: !option.status }),
      });
      setOptions(saved.items);
    } catch (cause) { setSignupError(cause instanceof Error ? cause.message : 'Could not save the sign-up option.'); }
    finally { setSignupBusy(false); }
  }
  const tabs = ['Categories', 'Destinations', 'Languages', ...(canManageSignup ? ['Vendor sign-up'] : [])];
  return <section className="admin-catalogue">
    <div className="admin-hero"><div><h2>Catalogue setup</h2><p className="muted">Manage the lists used by vendors, agents and channels.</p></div>
      {mapCategory && <a className="btn" href={import.meta.env.BASE_URL + 'admin/distribution?section=sync-errors'}>Back to feed errors</a>}
    </div>
    <div className="queue-filters" role="group" aria-label="Catalogue sections">{tabs.map(name => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</div>
    {error && <p role="alert">{error}</p>}
    {signupError && <p role="alert">{signupError}</p>}
    {tab === 'Categories' && mappingNotice && <div className="alert success" role="status">{mappingNotice}</div>}
    {tab === 'Categories' && mapCategory && !loading && !error && !categories.some(category => category.id === mapCategory) &&
      <p role="alert">This category is no longer available for mapping.</p>}
    {tab === 'Vendor sign-up' ? <div className="overview-card"><p>Vendor sign-up uses the product categories selected in Catalogue setup.</p>
      <button className="btn" onClick={() => setTab('Categories')}>Choose categories for sign-up</button>
      <details><summary>Manage registration options and display order</summary><AdminRegistrationOfferTypes /></details></div> : <div className="overview-card">
      {tab === 'Destinations' ? <DestinationList usage={usage} canAdd={canManageDestinations} openLocations={openLocations} /> :
        tab === 'Languages' ? <LanguageList canAdd={canManageDestinations} /> :
        loading ? <p role="status">Loading categories…</p> : !categories.length ? <p>No active product categories.</p> : <div className="table-wrap"><table><thead><tr><th>Category</th><th>Sub-categories</th><th>Live products</th>{canManageSignup && <th>Show at sign-up</th>}<th>MMT mapping</th><th aria-label="Mapping actions" /></tr></thead><tbody>
          {categories.map(category => {
            const option = options.find(item => item.categoryId === category.id);
            return <tr key={category.id}><td>{category.name}</td><td><details><summary>{category.subcategories.length} sub-categories</summary><ul>{category.subcategories.map(sub => <li key={sub.id}>{sub.name}</li>)}</ul></details></td><td>{usage ? usage.categories[category.code] ?? 0 : '—'}</td>
              {canManageSignup && <td><input type="checkbox" role="switch" aria-label={`Show ${category.name} at sign-up`} checked={option?.status ?? false} disabled={!option || signupBusy} onChange={() => { if (option) void changeSignup(option); }} /></td>}
              <CategoryMapping category={category} canEdit={canEditMapping} openMapping={category.id === mapCategory} onSaved={(code, refreshedListings) => {
                setCategories(current => current.map(row => row.id === category.id ? { ...row, mmtCategoryCode: code } : row));
                setMappingNotice(refreshedListings
                  ? `Mapping saved. Refreshed ${refreshedListings} MakeMyTrip ${refreshedListings === 1 ? 'listing' : 'listings'}.`
                  : 'Mapping saved.');
              }} />
            </tr>;
          })}
        </tbody></table></div>}
    </div>}
  </section>;
}
