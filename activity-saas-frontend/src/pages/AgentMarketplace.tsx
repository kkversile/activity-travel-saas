import { useCallback, useEffect, useRef, useState, type ComponentProps, type FormEvent } from 'react';
import { api } from '../api';
import hero from '../assets/partner-experiences/munnar-jpg.jpg';
import { durationRange } from '../components/product-wizard/duration';
import MarketplacePhoto, { type MarketplaceMedia } from '../components/MarketplacePhoto';
import AgentOfferRow from '../components/AgentOfferRow';
import { Badge, ErrorBox, Field, Loading, money } from '../components/Ui';
import { SharedDatePicker } from '../components/SharedDatePicker';

export type AgentSearchContext = {
  serviceDate: string; openDated?: boolean;
  travellers: Array<{ travellerType: string; quantity: number }>;
  units?: number; searchAttemptId?: string;
};
type SearchOffer = ComponentProps<typeof AgentOfferRow>['offer'] & {
  ratePlanId: string; sessionId?: string; name?: string;
};
type SearchProduct = {
  id: string; name: string; shortDescription?: string; coverMedia?: MarketplaceMedia | null;
  starRating?: number | string | null; minDurationMinutes?: number; maxDurationMinutes?: number;
  destination: { city?: string; state?: string; country?: string };
  startingPrices?: { amount: number | string; currency: string }[];
  qaOnlyTestFixture?: boolean;
  variants: { id: string; name: string; durationMinutes?: number; privateShared?: string; pickupIncluded?: boolean; offers: SearchOffer[] }[];
};
export type AgentSearchState = AgentSearchContext & {
  destination: string; query: string; category: string; subType: string; durationMin: string; durationMax: string;
  priceMin: string; priceMax: string; currency: string; bookingMode: string; pickupIncluded: string;
  minRating: string; privateShared: string; childSuitable: boolean; sort: string;
  results?: { count: number; products: SearchProduct[] };
};

function initialState(): AgentSearchState {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  const serviceDate = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
  return { serviceDate, openDated: false, travellers: [{ travellerType: 'ADULT', quantity: 2 }], destination: '',
    query: '', category: '', subType: '', durationMin: '', durationMax: '', priceMin: '', priceMax: '', currency: '',
    bookingMode: '', pickupIncluded: '', minRating: '', privateShared: '', childSuitable: false, sort: 'RELEVANCE' };
}

const categories = [['', 'All activities'], ['ACTIVITY', 'Activities'], ['GUIDED_TOUR', 'Guided tours'], ['TICKET_ONLY', 'Attraction tickets']];
const sorts = [['RELEVANCE', 'Recommended'], ['PRICE_ASC', 'Price low to high'], ['PRICE_DESC', 'Price high to low'],
  ['RATING', 'Top rated'], ['EARLIEST_SESSION', 'Earliest session']];

function loadSaved(key: string | undefined): string[] {
  if (!key) return [];
  try {
    const stored: unknown = JSON.parse(localStorage.getItem('voya-agent-saved:' + key) || '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export default function AgentMarketplace({ onView, initial, onStateChange, savedKey }: {
  onView: (id: string, context: AgentSearchContext) => void;
  initial?: AgentSearchState;
  onStateChange?: (state: AgentSearchState) => void;
  savedKey?: string;
}) {
  const [state, setState] = useState<AgentSearchState>(initial ?? initialState);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [saved, setSaved] = useState(() => loadSaved(savedKey));
  const [savedOnly, setSavedOnly] = useState(false);
  const [filterValues, setFilterValues] = useState<AgentSearchState>(state);
  const filters = useRef<HTMLDialogElement>(null);
  const requestVersion = useRef(0);
  const initialSearch = useRef(state);

  useEffect(() => { api.request<string[]>('/marketplace/currencies').then(setCurrencies).catch(() => setCurrencies([])); }, []);

  const search = useCallback(async (criteria: AgentSearchState) => {
    const sequence = ++requestVersion.current;
    const context: AgentSearchContext = {
      serviceDate: criteria.serviceDate, openDated: criteria.openDated || undefined,
      travellers: criteria.travellers.filter(({ quantity }) => quantity > 0),
      units: criteria.units || undefined, searchAttemptId: crypto.randomUUID(),
    };
    setBusy(true);
    setError('');
    try {
      const results = await api.request<NonNullable<AgentSearchState['results']>>('/marketplace/search', {
        method: 'POST', body: JSON.stringify({
          ...context, destination: criteria.destination.trim() || undefined, query: criteria.query.trim() || undefined,
          category: criteria.category.trim() || undefined, subType: criteria.subType.trim() || undefined,
          durationMin: criteria.durationMin ? Number(criteria.durationMin) : undefined,
          durationMax: criteria.durationMax ? Number(criteria.durationMax) : undefined,
          priceMin: criteria.currency && criteria.priceMin ? Number(criteria.priceMin) : undefined,
          priceMax: criteria.currency && criteria.priceMax ? Number(criteria.priceMax) : undefined,
          currency: criteria.currency || undefined, bookingMode: criteria.bookingMode || undefined,
          pickupIncluded: criteria.pickupIncluded === '' ? undefined : criteria.pickupIncluded === 'true',
          minRating: criteria.minRating ? Number(criteria.minRating) : undefined,
          privateShared: criteria.privateShared || undefined, childSuitable: criteria.childSuitable, sort: criteria.sort, limit: 50,
        }),
      });
      if (requestVersion.current !== sequence) return;
      const next = { ...criteria, ...context, results };
      setState(next);
      onStateChange?.(next);
    } catch (cause) {
      if (requestVersion.current === sequence) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (requestVersion.current === sequence) setBusy(false);
    }
  }, [onStateChange]);

  useEffect(() => {
    if (!initialSearch.current.results) void search(initialSearch.current);
    return () => { requestVersion.current++; };
  }, [search]);

  const adults = state.travellers.find(({ travellerType }) => travellerType === 'ADULT')?.quantity ?? 0;
  const children = state.travellers.find(({ travellerType }) => travellerType === 'CHILD')?.quantity ?? 0;

  function update(next: Partial<AgentSearchState>) {
    requestVersion.current++;
    setBusy(false);
    setError('');
    setState((current) => ({ ...current, ...next, results: undefined, searchAttemptId: undefined }));
  }

  function changeParty(adultCount: number, childCount: number) {
    update({ travellers: [
      { travellerType: 'ADULT', quantity: adultCount }, { travellerType: 'CHILD', quantity: childCount },
    ] });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    filters.current?.close();
    void search(state);
  }

  function editFilters(values: Partial<AgentSearchState>) {
    setFilterValues((previous) => ({ ...previous, ...values }));
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    filters.current?.close();
    void search(filterValues);
  }

  function toggleSaved(id: string) {
    const next = saved.includes(id) ? saved.filter((value) => value !== id) : [...saved, id];
    setSaved(next);
    if (savedKey) {
      try { localStorage.setItem('voya-agent-saved:' + savedKey, JSON.stringify(next)); } catch { /* Keep the in-session selection. */ }
    }
  }

  function openProduct(product: SearchProduct, offer: SearchOffer) {
    onView(product.id, {
      serviceDate: state.serviceDate, openDated: offer.openDated || state.openDated || undefined,
      travellers: state.travellers, units: state.units, searchAttemptId: state.searchAttemptId,
    });
  }

  const results = state.results;
  const visible = results?.products.filter((product) => !savedOnly || saved.includes(product.id)) ?? [];

  return <div className="agent-market">
    <section className="agent-market-hero">
      <img src={hero} alt="" fetchPriority="high" />
      <div>
        <p>Voya Agent Marketplace</p>
        <h2>Find your clients’ <em>next adventure.</em></h2>
        <span>Explore published activities, compare available options, and review agent quotes.</span>
      </div>
      <small title="Munnar – Tea Plantations by Ingo Mehling, CC BY-SA 4.0">Munnar, Kerala</small>
    </section>

    <form id="agent-market-search" className="agent-market-search" onSubmit={submit}>
      <div className="agent-search-main">
        <Field label="Destination"><input value={state.destination}
          onChange={(event) => update({ destination: event.target.value })} placeholder="City or state" /></Field>
        <Field label="Activity or keyword"><input type="search" value={state.query}
          onChange={(event) => update({ query: event.target.value })} placeholder="Product or option" /></Field>
        <button className="btn primary" type="submit" disabled={busy || adults < 1 || (!state.serviceDate && !state.openDated)}>
          {busy ? 'Searching…' : 'Search activities'}
        </button>
      </div>
      <div className="agent-search-context">
        <Field label="Ticket type"><select value={state.openDated ? 'open' : 'dated'}
          onChange={(event) => update({ openDated: event.target.value === 'open' })}>
          <option value="dated">Specific date</option><option value="open">Open-dated tickets</option>
        </select></Field>
        {!state.openDated && <Field label="Service date"><SharedDatePicker ariaLabel="Service date" value={state.serviceDate}
          onChange={(serviceDate) => update({ serviceDate })} placeholder="Service date" /></Field>}
        <Field label="Adults"><input type="number" min="1" required value={adults}
          onChange={(event) => changeParty(Number(event.target.value), children)} /></Field>
        <Field label="Children"><input type="number" min="0" value={children}
          onChange={(event) => changeParty(adults, Number(event.target.value))} /></Field>
      </div>
    </form>

    <section className="agent-market-results" aria-labelledby="agent-explore-title">
      <div className="agent-filter-chips" aria-label="Activity categories">
        {categories.map(([value, label]) => <button type="button" className="btn" key={value} aria-pressed={state.category === value}
          onClick={() => { if (state.category !== value) { const next = { ...state, category: value }; update({ category: value }); if (adults > 0) void search(next); } }}>{label}</button>)}
      </div>

      <div className="agent-results-heading">
        <div><h2 id="agent-explore-title">{savedOnly ? 'Saved activities' : 'Explore activities'}</h2>
          {results && <p role="status">{savedOnly ? visible.length : results.count} eligible {(!savedOnly && results.count === 1) || (savedOnly && visible.length === 1) ? 'activity' : 'activities'}</p>}
        </div>
        <div className="agent-result-tools">
          <button type="button" className="btn" aria-pressed={savedOnly} onClick={() => setSavedOnly(!savedOnly)}>Saved{saved.length ? ' · ' + saved.length : ''}</button>
          <button type="button" className="btn" aria-haspopup="dialog" onClick={() => { setFilterValues(state); filters.current?.showModal(); }}>Filters</button>
          <select aria-label="Sort activities" value={state.sort} onChange={(event) => {
            const sort = event.target.value;
            const next = { ...state, sort };
            update({ sort });
            if (adults > 0) void search(next);
          }}>{sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </div>
      </div>

      {error && <ErrorBox error={error} />}
      {busy && <Loading text="Checking availability and prices…" />}
      {!busy && !results && !error && <p className="agent-empty">Search by destination, dates and travellers to see eligible offers.</p>}
      {!busy && results && (visible.length ? <div className="agent-product-grid">{visible.map((product) => {
        const modes = [...new Set(product.variants.flatMap((variant) => variant.offers.map((offer) => offer.bookingMode)).filter(Boolean))];
        return <article className="agent-product-card" key={product.id}>
          <div className="agent-card-photo">
            <MarketplacePhoto media={product.coverMedia} productName={product.name} />
            {modes.length === 1 && <div className="agent-card-mode"><Badge value={modes[0]!} /></div>}
            <button type="button" className="agent-bookmark" aria-pressed={saved.includes(product.id)}
              aria-label={(saved.includes(product.id) ? 'Remove from saved: ' : 'Save: ') + product.name}
              onClick={() => toggleSaved(product.id)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill={saved.includes(product.id) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.65">
                <path d="M6 4h12v16l-6-4-6 4z"/>
              </svg>
            </button>
          </div>
          <div className="agent-card-content">
            <div className="agent-card-meta"><span>{[product.destination.city, product.destination.state].filter(Boolean).join(', ')}</span>
              <span>{product.starRating ? '★ ' + product.starRating : 'Unrated'}</span></div>
            <h3>{product.name}</h3>
            {product.minDurationMinutes && <p className="muted">{durationRange(product.minDurationMinutes, product.maxDurationMinutes ?? product.minDurationMinutes)}</p>}
            {Boolean(product.startingPrices?.length) && <p className="agent-starting-price">Standard price from {product.startingPrices!.map((price) => money(price.amount, price.currency)).join(' / ')}</p>}
            {product.qaOnlyTestFixture && <div className="qa-fixture-notice" role="status"><strong>QA only · insurance unverified</strong></div>}
            {product.variants.map((variant) => <div className="agent-variant-summary" key={variant.id}>
              <strong>{variant.name}</strong>
              <small>{[variant.durationMinutes ? variant.durationMinutes + ' min' : 'Flexible', variant.privateShared, variant.pickupIncluded ? 'Pickup included' : 'Pickup not included'].filter(Boolean).join(' · ')}</small>
              {variant.offers.map((offer) => <AgentOfferRow key={offer.ratePlanId + ':' + (offer.sessionId || 'open')} offer={offer} context={state}>
                <button type="button" className="btn small" onClick={() => openProduct(product, offer)}>View details</button>
              </AgentOfferRow>)}
            </div>)}
          </div>
        </article>;
      })}</div> : <div className="agent-empty">{savedOnly ? 'No saved activities are available for this search.' : 'No eligible offers match these search filters.'}</div>)}
    </section>

    <dialog ref={filters} className="agent-menu-dialog agent-filter-dialog" aria-labelledby="agent-filters-title">
      <header><h2 id="agent-filters-title">Filter activities</h2>
        <button type="button" className="agent-nav-link agent-menu-close" onClick={() => filters.current?.close()} aria-label="Close filters">×</button></header>
      <form onSubmit={applyFilters}><div className="agent-advanced-fields">
        <Field label="Category"><input value={filterValues.category} onChange={(e) => editFilters({ category: e.target.value })} placeholder="Any category" /></Field>
        <Field label="Sub-type"><input value={filterValues.subType} onChange={(e) => editFilters({ subType: e.target.value })} placeholder="Any sub-type" /></Field>
        <Field label="Units"><input type="number" min="1" step="1" value={filterValues.units ?? ''} onChange={(e) => editFilters({ units: e.target.value ? Number(e.target.value) : undefined })} /></Field>
        <Field label="Minimum duration (min)"><input type="number" min="0" value={filterValues.durationMin} onChange={(e) => editFilters({ durationMin: e.target.value })} /></Field>
        <Field label="Maximum duration (min)"><input type="number" min="0" value={filterValues.durationMax} onChange={(e) => editFilters({ durationMax: e.target.value })} /></Field>
        <Field label="Currency"><select value={filterValues.currency} onChange={(e) => editFilters({ currency: e.target.value })}><option value="">Any currency</option>{currencies.map((currency) => <option key={currency}>{currency}</option>)}</select></Field>
        <Field label="Minimum price"><input disabled={!filterValues.currency} type="number" min="0" step="any" value={filterValues.priceMin} onChange={(e) => editFilters({ priceMin: e.target.value })} /></Field>
        <Field label="Maximum price"><input disabled={!filterValues.currency} type="number" min="0" step="any" value={filterValues.priceMax} onChange={(e) => editFilters({ priceMax: e.target.value })} /></Field>
        <Field label="Booking mode"><select value={filterValues.bookingMode} onChange={(e) => editFilters({ bookingMode: e.target.value })}>
          <option value="">Any</option><option value="INSTANT">Instant confirmation</option><option value="VENDOR_CONFIRMATION">Vendor confirmation</option><option value="MANUAL_ON_REQUEST">On request</option>
        </select></Field>
        <Field label="Pickup"><select value={filterValues.pickupIncluded} onChange={(e) => editFilters({ pickupIncluded: e.target.value })}>
          <option value="">Any</option><option value="true">Included</option><option value="false">Not included</option></select></Field>
        <Field label="Minimum rating"><input type="number" min="0" max="5" step="0.1" value={filterValues.minRating} onChange={(e) => editFilters({ minRating: e.target.value })} /></Field>
        <Field label="Group type"><select value={filterValues.privateShared} onChange={(e) => editFilters({ privateShared: e.target.value })}>
          <option value="">Any</option><option value="PRIVATE">Private</option><option value="SHARED">Shared</option></select></Field>
        <label className="check-row"><input type="checkbox" checked={filterValues.childSuitable} onChange={(e) => editFilters({ childSuitable: e.target.checked })} /> Child suitable</label>
      </div>
      <footer><button className="btn primary" type="submit" disabled={adults < 1}>Apply filters</button></footer></form>
    </dialog>
  </div>;
}
