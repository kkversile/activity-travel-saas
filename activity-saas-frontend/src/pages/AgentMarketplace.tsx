import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type FormEvent } from 'react';
import { api } from '../api';
import hero from '../assets/partner-experiences/munnar-jpg.jpg';
import { durationRange } from '../components/product-wizard/duration';
import MarketplacePhoto, { type MarketplaceMedia } from '../components/MarketplacePhoto';
import type AgentOfferRow from '../components/AgentOfferRow';
import AgentPriceBreakdown from '../components/AgentPriceBreakdown';
import { ErrorBox, Field, Loading, money, shortDate } from '../components/Ui';
import { SharedDatePicker } from '../components/SharedDatePicker';
import './agent-marketplace-controls.css';

export type AgentSearchContext = {
  serviceDate: string; openDated?: boolean;
  travellers: Array<{ travellerType: string; quantity: number }>;
  units?: number; searchAttemptId?: string;
};
type SearchOffer = ComponentProps<typeof AgentOfferRow>['offer'] & {
  ratePlanId: string; sessionId?: string; name?: string; startsAt?: string;
};
type SearchProduct = {
  id: string; name: string; shortDescription?: string; coverMedia?: MarketplaceMedia | null;
  searchAttemptId?: string;
  starRating?: number | string | null; minDurationMinutes?: number; maxDurationMinutes?: number;
  destination: { city?: string; state?: string; country?: string };
  startingPrices?: { amount: number | string; currency: string }[];
  qaOnlyTestFixture?: boolean;
  variants: { id: string; name: string; durationMinutes?: number; privateShared?: string; pickupIncluded?: boolean; offers: SearchOffer[] }[];
};
type SavedActivity = { id: string; name?: string; destination?: SearchProduct['destination']; coverMedia?: MarketplaceMedia | null };
export type AgentSearchState = AgentSearchContext & {
  destination: string; query: string; category: string; subType: string; durationMin: string; durationMax: string;
  priceMin: string; priceMax: string; currency: string; bookingMode: string; pickupIncluded: string;
  minRating: string; privateShared: string; childSuitable: boolean; sort: string;
  results?: SearchResults;
};

type SearchResults = { count: number; products: SearchProduct[] };

function localDate(day: Date) {
  return [day.getFullYear(), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0')].join('-');
}

function initialState(): AgentSearchState {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  const serviceDate = localDate(day);
  return { serviceDate, openDated: false, travellers: [{ travellerType: 'ADULT', quantity: 2 }], destination: '',
    query: '', category: '', subType: '', durationMin: '', durationMax: '', priceMin: '', priceMax: '', currency: '',
    bookingMode: '', pickupIncluded: '', minRating: '', privateShared: '', childSuitable: false, sort: 'RELEVANCE' };
}

const categories = [
  { value: '', label: 'All activities' },
  { value: 'ACTIVITY', label: 'Activities' },
  { value: 'GUIDED_TOUR', label: 'Guided walks', openDated: false },
  { value: 'TICKET_ONLY', label: 'Attraction tickets', openDated: true },
];
const productTypes = [
  ['ACTIVITY', 'Activities'], ['MEALS', 'Meals'], ['TRANSFER', 'Transfers'],
  ['PACKAGE_ADDON', 'Package add-ons'], ['OTHERS', 'Other'],
];
// Use the same legacy subtype aliases as the vendor product wizard. Only product enum
// members are safe in the API's category field, which also compares against Prisma ProductType.
const guidedSubtypes = ['GUIDED_TOUR', 'GUIDED_EXPERIENCE', 'SIGHTSEEING'];
const attractionSubtypes = ['ATTRACTION', 'TICKET_ONLY'];
const partySearchDelay = 300;
const offerLimit = 50;

function categoryFilters(category: string, subType: string): { category?: string; subType?: string }[] {
  const type = category.trim().toUpperCase();
  const explicitSubtype = subType.trim().toUpperCase();
  if (!type || productTypes.some(([value]) => value === type)) {
    return [{ category: type || undefined, subType: explicitSubtype || undefined }];
  }

  const aliases = guidedSubtypes.includes(type) ? guidedSubtypes
    : attractionSubtypes.includes(type) ? attractionSubtypes : [type];
  return aliases
    .filter((alias) => !explicitSubtype || alias === explicitSubtype)
    .map((alias) => ({ subType: alias }));
}

function rankMarketplaceCards(products: SearchProduct[], sort: string, preferredCurrency = 'INR') {
  if (sort === 'PRICE_ASC' || sort === 'PRICE_DESC') {
    const compareCurrency = (left: string, right: string) =>
      Number(right === preferredCurrency) - Number(left === preferredCurrency) || left.localeCompare(right);
    const cardPrice = (product: SearchProduct) => {
      const prices = new Map<string, number>();
      const addMinimum = (currency: string, amount: number) => {
        if (Number.isFinite(amount)) prices.set(currency, Math.min(prices.get(currency) ?? Infinity, amount));
      };
      for (const price of product.startingPrices ?? []) addMinimum(price.currency, Number(price.amount));
      if (!prices.size) {
        for (const offer of lowestOffers(product.variants.flatMap((variant) => variant.offers))) {
          addMinimum(offer.price?.currency || 'INR', Number(offer.price?.finalAmount));
        }
      }
      const currency = [...prices.keys()].sort(compareCurrency)[0];
      return currency ? { currency, amount: prices.get(currency)! } : undefined;
    };
    const direction = sort === 'PRICE_ASC' ? 1 : -1;
    return products.map((product) => ({ product, price: cardPrice(product) })).sort((left, right) => {
      if (!left.price) return right.price ? 1 : 0;
      if (!right.price) return -1;
      return compareCurrency(left.price.currency, right.price.currency) || direction * (left.price.amount - right.price.amount);
    }).map(({ product }) => product);
  }
  if (sort === 'RATING') return [...products].sort((left, right) => Number(right.starRating ?? 0) - Number(left.starRating ?? 0));
  if (sort === 'EARLIEST_SESSION') {
    const earliestSession = (product: SearchProduct) => Math.min(...product.variants.flatMap((variant) =>
      variant.offers.map((offer) => Date.parse(offer.startsAt || offer.serviceDate)).filter(Number.isFinite)));
    return [...products].sort((left, right) => earliestSession(left) - earliestSession(right));
  }
  return products;
}

function offerModeLabel(mode: string) {
  if (mode === 'INSTANT') return 'Instant confirmation';
  if (mode === 'VENDOR_CONFIRMATION') return 'Vendor confirmation';
  if (mode === 'MANUAL_ON_REQUEST') return 'On request';
  return mode.replaceAll('_', ' ');
}
const sorts = [['RELEVANCE', 'Recommended'], ['PRICE_ASC', 'Starting price low to high'], ['PRICE_DESC', 'Starting price high to low'],
  ['RATING', 'Top rated'], ['EARLIEST_SESSION', 'Earliest session']];

const emptyFilters = {
  category: '', subType: '', units: undefined, durationMin: '', durationMax: '', priceMin: '', priceMax: '',
  currency: '', bookingMode: '', pickupIncluded: '', minRating: '', privateShared: '', childSuitable: false,
} satisfies Partial<AgentSearchState>;

function countFilters(state: AgentSearchState) {
  const { currency, ...filters } = emptyFilters;
  const priceCurrency = !state.priceMin && !state.priceMax && state.currency ? 1 : 0;
  return priceCurrency + Object.keys(filters).filter((key) => Boolean(state[key as keyof typeof filters])).length;
}

function loadSaved(key: string | undefined): SavedActivity[] {
  if (!key) return [];
  try {
    const stored: unknown = JSON.parse(localStorage.getItem('voya-agent-saved:' + key) || '[]');
    return Array.isArray(stored) ? stored.flatMap((entry): SavedActivity[] => {
      if (typeof entry === 'string') return [{ id: entry }];
      if (entry && typeof entry.id === 'string') return [entry];
      return [];
    }) : [];
  } catch {
    return [];
  }
}

function quoteContext(criteria: AgentSearchContext): AgentSearchContext {
  return {
    serviceDate: criteria.serviceDate, openDated: criteria.openDated || undefined,
    travellers: criteria.travellers.filter(({ quantity }) => quantity > 0),
    units: criteria.units || undefined,
  };
}

function lowestOffers(offers: SearchOffer[]) {
  const currencies = new Map<string, SearchOffer>();
  for (const offer of offers) {
    const price = offer.price;
    if (price?.finalAmount == null) continue;
    const key = price.currency ?? '';
    const lowest = currencies.get(key);
    if (!lowest || Number(price.finalAmount) < Number(lowest.price?.finalAmount)) currencies.set(key, offer);
  }
  return [...currencies.values()];
}

export default function AgentMarketplace({ onView, initial, onStateChange, savedKey, savedView, onSavedViewChange }: {
  onView: (id: string, context: AgentSearchContext, trigger?: HTMLElement) => void;
  initial?: AgentSearchState;
  onStateChange?: (state: AgentSearchState) => void;
  savedKey?: string;
  savedView?: boolean;
  onSavedViewChange?: (saved: boolean) => void;
}) {
  const [state, setState] = useState<AgentSearchState>(initial ?? initialState);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [currencies, setCurrencies] = useState<string[]>([]);
  const [saved, setSaved] = useState(() => loadSaved(savedKey));
  const [localSavedView, setLocalSavedView] = useState(false);
  const savedOnly = savedView ?? localSavedView;
  const [savedQuotes, setSavedQuotes] = useState<{
    contextKey: string; searchAttemptId: string; products: SearchProduct[];
  }>();
  const [filterValues, setFilterValues] = useState<AgentSearchState>(state);
  const filters = useRef<HTMLDialogElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const resultsSection = useRef<HTMLElement>(null);
  const returnToMarketplace = useRef<HTMLButtonElement>(null);
  const removedBookmarkIndex = useRef<number | null>(null);
  const requestVersion = useRef(0);
  const searchController = useRef<AbortController>(null);
  const partyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const initialSearch = useRef(state);

  useEffect(() => { api.request<string[]>('/marketplace/currencies').then(setCurrencies).catch(() => setCurrencies([])); }, []);

  useLayoutEffect(() => {
    const index = removedBookmarkIndex.current;
    if (index === null) return;
    removedBookmarkIndex.current = null;
    if (!savedOnly) return;
    const bookmarks = resultsSection.current?.querySelectorAll<HTMLButtonElement>('.agent-bookmark');
    const next = bookmarks?.[index] ?? bookmarks?.[index - 1] ?? returnToMarketplace.current;
    next?.focus();
  }, [saved, savedOnly]);

  const search = useCallback(async (criteria: AgentSearchState, revealResults = false) => {
    const sequence = ++requestVersion.current;
    clearTimeout(partyTimer.current);
    searchController.current?.abort();
    const controller = new AbortController();
    searchController.current = controller;
    const context = quoteContext(criteria);
    const filters = categoryFilters(criteria.category, criteria.subType);
    const serviceFilters = {
      destination: criteria.destination.trim() || undefined, query: criteria.query.trim() || undefined,
      durationMin: criteria.durationMin ? Number(criteria.durationMin) : undefined,
      durationMax: criteria.durationMax ? Number(criteria.durationMax) : undefined,
      priceMin: criteria.currency && criteria.priceMin ? Number(criteria.priceMin) : undefined,
      priceMax: criteria.currency && criteria.priceMax ? Number(criteria.priceMax) : undefined,
      currency: criteria.currency || undefined, bookingMode: criteria.bookingMode || undefined,
      pickupIncluded: criteria.pickupIncluded === '' ? undefined : criteria.pickupIncluded === 'true',
      minRating: criteria.minRating ? Number(criteria.minRating) : undefined,
      privateShared: criteria.privateShared || undefined, childSuitable: criteria.childSuitable, sort: criteria.sort, limit: offerLimit,
    };
    setBusy(true);
    setError('');
    try {
      const batches = await Promise.all(filters.map(async (categoryFilter) => {
        // Each alias has its own server-side allocation. Retain its attempt ID on every
        // result so opening details uses the same quote and experience-selection lock.
        const searchAttemptId = crypto.randomUUID();
        const result = await api.request<SearchResults>('/marketplace/search', {
          method: 'POST', signal: controller.signal,
          body: JSON.stringify({ ...context, ...serviceFilters, ...categoryFilter, searchAttemptId }),
        });
        return { result, searchAttemptId };
      }));
      if (requestVersion.current !== sequence || controller.signal.aborted) return;

      // The API does not return a comparable relevance score for products, so keep
      // the relative order within each batch and interleave their ranked results.
      const longestBatch = Math.max(0, ...batches.map(({ result }) => result.products.length));
      const byId = new Map<string, SearchProduct>();
      let duplicates = 0;
      for (let index = 0; index < longestBatch; index++) {
        for (const { result, searchAttemptId } of batches) {
          const product = result.products[index];
          if (!product) continue;
          if (byId.has(product.id)) duplicates++;
          else byId.set(product.id, { ...product, searchAttemptId });
        }
      }
      const results = {
        count: batches.reduce((sum, { result }) => sum + result.count, 0) - duplicates,
        products: rankMarketplaceCards([...byId.values()], criteria.sort, criteria.currency || undefined).slice(0, offerLimit),
      };
      const next = { ...criteria, ...context, searchAttemptId: undefined, results };
      setState(next);
      onStateChange?.(next);
      if (revealResults) {
        requestAnimationFrame(() => {
          if (requestVersion.current !== sequence) return;
          resultsHeading.current?.focus({ preventScroll: true });
          resultsHeading.current?.scrollIntoView?.({
            block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
          });
        });
      }
    } catch (cause) {
      if (requestVersion.current === sequence && !controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (requestVersion.current === sequence) setBusy(false);
    }
  }, [onStateChange]);

  useEffect(() => {
    if (!initialSearch.current.results) void search(initialSearch.current);
    return () => {
      requestVersion.current++;
      searchController.current?.abort();
      clearTimeout(partyTimer.current);
    };
  }, [search]);

  const adults = state.travellers.find(({ travellerType }) => travellerType === 'ADULT')?.quantity ?? 0;
  const children = state.travellers.find(({ travellerType }) => travellerType === 'CHILD')?.quantity ?? 0;
  const readyToSearch = adults > 0 && Boolean(state.openDated || state.serviceDate);
  const savedContextKey = JSON.stringify(quoteContext(state));
  const shouldQuoteSaved = savedOnly && saved.length > 0 && readyToSearch;

  useEffect(() => {
    if (!shouldQuoteSaved) return;
    const controller = new AbortController();
    const searchAttemptId = crypto.randomUUID();
    setSavedQuotes(undefined);
    api.request<NonNullable<AgentSearchState['results']>>('/marketplace/search', {
      method: 'POST', signal: controller.signal,
      body: JSON.stringify({ ...JSON.parse(savedContextKey), searchAttemptId, limit: offerLimit }),
    }).then((results) => {
      if (!controller.signal.aborted) setSavedQuotes({ contextKey: savedContextKey, searchAttemptId, products: results.products ?? [] });
    }).catch(() => {
      if (!controller.signal.aborted) setSavedQuotes({ contextKey: savedContextKey, searchAttemptId, products: [] });
    });
    return () => controller.abort();
  }, [savedContextKey, shouldQuoteSaved]);

  function update(next: Partial<AgentSearchState>) {
    requestVersion.current++;
    searchController.current?.abort();
    clearTimeout(partyTimer.current);
    setBusy(false);
    setError('');
    setState((current) => ({ ...current, ...next, results: undefined, searchAttemptId: undefined }));
  }

  function changeParty(adultCount: number, childCount: number) {
    const travellers = [
      { travellerType: 'ADULT', quantity: adultCount }, { travellerType: 'CHILD', quantity: childCount },
    ];
    update({ travellers });
    if (savedOnly || adultCount < 1 || childCount < 0 || ![adultCount, childCount].every(Number.isInteger)
      || (!state.openDated && !state.serviceDate)) return;
    setBusy(true);
    partyTimer.current = setTimeout(() => { void search({ ...state, travellers }); }, partySearchDelay);
  }

  function changeSavedView(next: boolean) {
    if (next === savedOnly) return;
    if (savedView === undefined) setLocalSavedView(next);
    onSavedViewChange?.(next);
  }

  function resetSearch() {
    const next = initialState();
    update(next);
    void search(next, true);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    changeSavedView(false);
    void search(state, true);
  }

  function editFilters(values: Partial<AgentSearchState>) {
    setFilterValues((previous) => ({ ...previous, ...values }));
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    filters.current?.close();
    changeSavedView(false);
    const mode = categories.find(({ value }) => value === filterValues.category)?.openDated;
    const criteria = { ...filterValues, openDated: mode ?? filterValues.openDated };
    update(criteria);
    void search(criteria, true);
  }

  function toggleSaved({ id, name, destination, coverMedia }: SavedActivity) {
    const index = saved.findIndex((item) => item.id === id);
    if (savedOnly && index >= 0) removedBookmarkIndex.current = index;
    const next = index >= 0
      ? saved.filter((item) => item.id !== id) : [...saved, { id, name, destination, coverMedia }];
    setSaved(next);
    if (savedKey) {
      try { localStorage.setItem('voya-agent-saved:' + savedKey, JSON.stringify(next)); } catch { /* Keep the in-session selection. */ }
    }
  }

  function openProduct(product: SavedActivity, trigger: HTMLElement, searchAttemptId?: string) {
    onView(product.id, {
      ...quoteContext(state), searchAttemptId,
    }, trigger);
  }

  function chooseCategory(value: string, openDated?: boolean) {
    if (value === state.category) return;
    changeQuoteContext({ category: value, subType: '', openDated: openDated ?? state.openDated });
  }

  function changeTicketType(openDated: boolean) {
    const categoryMode = categories.find(({ value }) => value === state.category)?.openDated;
    changeQuoteContext({
      openDated,
      category: categoryMode == null || categoryMode === openDated ? state.category : '',
    });
  }

  function changeQuoteContext(changes: Partial<AgentSearchState>) {
    if (changes.serviceDate && changes.serviceDate < localDate(new Date())) return;
    const next = { ...state, ...changes };
    update(changes);
    if (!savedOnly && adults > 0 && (next.openDated || next.serviceDate)) void search(next);
  }

  const results = state.results;
  const currentSavedQuotes = savedQuotes?.contextKey === savedContextKey ? savedQuotes : undefined;
  const visible = savedOnly ? saved.map((bookmark) => {
    const product = currentSavedQuotes?.products.find((candidate) => candidate.id === bookmark.id);
    return { summary: product ?? bookmark, product, searchAttemptId: product ? currentSavedQuotes?.searchAttemptId : undefined };
  }) : (results?.products ?? []).map((product) => ({
    summary: product, product, searchAttemptId: product.searchAttemptId ?? state.searchAttemptId,
  }));
  const activeFilters = countFilters(state);

  return <div className="agent-market">
    {!savedOnly && <>
      <section className="agent-market-hero">
        <img src={hero} alt="" fetchPriority="high" />
        <div>
          <p>Voya Agent Marketplace</p>
          <h2>Find your clients’ <em>next adventure.</em></h2>
          <span>Explore published activities, compare available options, and review agent quotes.</span>
        </div>
        <small title="Munnar – Tea Plantations by Ingo Mehling, CC BY-SA 4.0">Munnar, Kerala</small>
      </section>

      <form id="agent-market-search" className="agent-market-search" role="search" aria-label="Search marketplace activities" onSubmit={submit}>
        <div className="agent-search-main">
          <Field label="Destination"><input value={state.destination}
            onChange={(event) => update({ destination: event.target.value })} placeholder="City or state" /></Field>
          <Field label="Activity or keyword"><input type="search" value={state.query}
            onChange={(event) => update({ query: event.target.value })} placeholder="Product or option" /></Field>
          <button className="btn primary agent-search-submit" type="submit" disabled={busy || !readyToSearch}
            aria-label={busy ? 'Searching…' : 'Search activities'}>
            <span className="agent-search-submit-full">{busy ? 'Searching…' : 'Search activities'}</span>
            <span className="agent-search-submit-compact" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="6" /><path d="m16 16 4 4" />
              </svg>
              {busy ? 'Searching…' : 'Search'}
            </span>
          </button>
        </div>
        <div className="agent-search-context">
          <Field label="Ticket type"><select value={state.openDated ? 'open' : 'dated'}
            onChange={(event) => changeTicketType(event.target.value === 'open')}>
            <option value="dated">Specific date</option><option value="open">Open-dated tickets</option>
          </select></Field>
          {!state.openDated && <Field label="Service date"><SharedDatePicker confirmSelection ariaLabel="Service date" value={state.serviceDate}
            min={localDate(new Date())}
            onChange={(serviceDate) => changeQuoteContext({ serviceDate })} placeholder="Service date" /></Field>}
          <Field label="Adults"><input type="number" min="1" required value={adults}
            onChange={(event) => changeParty(Number(event.target.value), children)} /></Field>
          <Field label="Children"><input type="number" min="0" value={children}
            onChange={(event) => changeParty(adults, Number(event.target.value))} /></Field>
        </div>
      </form>
    </>}

    <section ref={resultsSection} className="agent-market-results" aria-labelledby="agent-explore-title">
      {!savedOnly && <div className="agent-filter-chips" aria-label="Activity categories">
        {categories.map(({ value, label, openDated }) => <button type="button" className="btn" key={value}
          aria-pressed={state.category === value} onClick={() => chooseCategory(value, openDated)}>{label}</button>)}
      </div>}

      <div className="agent-results-heading">
        <div><h2 ref={resultsHeading} tabIndex={-1} id="agent-explore-title">{savedOnly ? 'Saved activities' : 'Explore activities'}</h2>
          {savedOnly ? <p role="status">{visible.length} saved {visible.length === 1 ? 'activity' : 'activities'}</p>
            : results && <p role="status">
              {results.products.length < results.count ? 'Showing ' + results.products.length + ' of ' : ''}
              {results.count} eligible {results.count === 1 ? 'activity' : 'activities'}
              {' · '}{state.openDated ? 'Open-dated tickets' : shortDate(state.serviceDate)}
            </p>}
        </div>
        <div className="agent-result-tools">
          {savedOnly ? <button ref={returnToMarketplace} type="button" className="btn" onClick={() => changeSavedView(false)}>Back to marketplace</button> : <>
            <button type="button" className="btn" onClick={() => changeSavedView(true)}>Saved{saved.length ? ' · ' + saved.length : ''}</button>
            <button type="button" className="btn" aria-haspopup="dialog" data-active={activeFilters > 0 || undefined}
              onClick={() => { setFilterValues(state); filters.current?.showModal(); }}>
              Filters{activeFilters ? ' · ' + activeFilters : ''}
            </button>
            <select aria-label="Sort activities" value={state.sort} onChange={(event) => {
              const sort = event.target.value;
              const next = { ...state, sort };
              update({ sort });
              if (adults > 0) void search(next);
            }}>{sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          </>}
        </div>
      </div>

      {!savedOnly && error && <ErrorBox error={error} />}
      {!savedOnly && busy && <Loading text="Checking availability and prices…" />}
      {!savedOnly && !busy && !results && !error && <p className="agent-empty">Search by destination, dates and travellers to see eligible offers.</p>}
      {(savedOnly || (!busy && results)) && (visible.length ? <div className="agent-product-grid">{visible.map(({ summary, product, searchAttemptId }) => {
        const variants = product?.variants ?? [];
        const offers = variants.flatMap((variant) => variant.offers);
        const modes = [...new Set(offers.map((offer) => offer.bookingMode).filter(Boolean))];
        const groups = [...new Set(variants.map((variant) => variant.privateShared).filter(Boolean))];
        const duration = durationRange(product?.minDurationMinutes, product?.maxDurationMinutes);
        const quotes = lowestOffers(offers);
        const startingPrices = product?.startingPrices ?? [];
        const canOpen = savedOnly || offers.length > 0;
        const name = summary.name || 'Saved activity';
        const isSaved = saved.some((item) => item.id === summary.id);
        return <article className="agent-product-card" key={summary.id}>
          <div className="agent-card-photo">
            <MarketplacePhoto media={summary.coverMedia} productName={name} />
            {modes.length === 1 && <div className="agent-card-mode">
              <span className={'badge ' + modes[0]!.toLowerCase().replaceAll('_', '-')}>{offerModeLabel(modes[0]!)}</span>
            </div>}
            <button type="button" className="agent-bookmark" aria-pressed={isSaved}
              aria-label={(isSaved ? 'Remove from saved: ' : 'Save: ') + name}
              onClick={() => toggleSaved(summary)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill={isSaved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.65">
                <path d="M6 4h12v16l-6-4-6 4z"/>
              </svg>
            </button>
          </div>
          <div className="agent-card-content">
            <div className="agent-card-meta"><span>{[summary.destination?.city, summary.destination?.state].filter(Boolean).join(', ')}</span>
              {product && <span>{product.starRating ? '★ ' + product.starRating : 'Unrated'}</span>}</div>
            <h3>{name}</h3>
            {(duration || groups.length > 0) && <div className="agent-card-facts muted">
              {duration && <span>{duration}</span>}
              {groups.length > 0 && <span className="agent-card-group">{groups.join(' · ')}</span>}
            </div>}
            {product?.qaOnlyTestFixture && <div className="qa-fixture-notice" role="status"><strong>QA only · insurance unverified</strong></div>}
            {savedOnly && !product && <p className="agent-card-status muted">{shouldQuoteSaved && !currentSavedQuotes
              ? 'Checking live availability…' : 'Check current dates and availability.'}</p>}
            {(startingPrices.length > 0 || quotes.length > 0 || canOpen) && <div className="agent-card-footer">
              <div className="agent-card-price">
                {startingPrices.length > 0 && <p className="agent-starting-price">Standard price from {startingPrices.map((price) => money(price.amount, price.currency)).join(' / ')}</p>}
                {quotes.length > 0 && <div className="agent-card-quote">
                  {new Set(offers.map(({ price }) => price?.currency + ':' + price?.finalAmount)).size > 1 && <small>Lowest current offer</small>}
                  {quotes.map((offer) => <AgentPriceBreakdown key={offer.price?.currency ?? ''} price={offer.price} context={state} />)}
                </div>}
              </div>
              {canOpen && <button type="button" className="btn small agent-card-detail"
                aria-label={'View details for ' + name} disabled={!readyToSearch}
                onClick={(event) => openProduct(summary, event.currentTarget, searchAttemptId)}>View details</button>}
            </div>}
          </div>
        </article>;
      })}</div> : <div className="agent-empty">
        <p>{savedOnly ? 'No activities saved yet.' : 'No eligible offers match these search filters.'}</p>
        {!savedOnly && <button className="btn" type="button" onClick={resetSearch}>Reset search</button>}
      </div>)}
    </section>

    <dialog ref={filters} className="agent-menu-dialog agent-filter-dialog" aria-labelledby="agent-filters-title">
      <header><h2 id="agent-filters-title">Filter activities</h2>
        <button type="button" className="agent-nav-link agent-menu-close" onClick={() => filters.current?.close()} aria-label="Close filters">×</button></header>
      <form onSubmit={applyFilters}><div className="agent-advanced-fields">
        <Field label="Maximum quoted total">
          <input type="number" min="0" step="any" value={filterValues.priceMax}
            placeholder={'Any total (' + (filterValues.currency || 'INR') + ')'}
            onChange={(e) => editFilters({ priceMax: e.target.value, currency: filterValues.currency || 'INR' })} />
        </Field>
        <label className="check-row agent-filter-instant"><input type="checkbox" checked={filterValues.bookingMode === 'INSTANT'}
          onChange={(e) => editFilters({ bookingMode: e.target.checked ? 'INSTANT' : '' })} /> Instant confirmation only</label>
        <Field label="Category"><select value={filterValues.category} onChange={(e) => editFilters({ category: e.target.value })}>
          <option value="">Any category</option>
          <option value="GUIDED_TOUR">Guided walks</option><option value="TICKET_ONLY">Attraction tickets</option>
          {productTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></Field>
        <Field label="Sub-type"><input value={filterValues.subType} onChange={(e) => editFilters({ subType: e.target.value })} placeholder="Any sub-type" /></Field>
        <Field label="Units"><input type="number" min="1" step="1" value={filterValues.units ?? ''} onChange={(e) => editFilters({ units: e.target.value ? Number(e.target.value) : undefined })} /></Field>
        <Field label="Minimum duration (min)"><input type="number" min="0" value={filterValues.durationMin} onChange={(e) => editFilters({ durationMin: e.target.value })} /></Field>
        <Field label="Maximum duration (min)"><input type="number" min="0" value={filterValues.durationMax} onChange={(e) => editFilters({ durationMax: e.target.value })} /></Field>
        <Field label="Currency"><select value={filterValues.currency} onChange={(e) => editFilters({
          currency: e.target.value, ...(!e.target.value ? { priceMin: '', priceMax: '' } : {}),
        })}><option value="">Any currency</option>{Array.from(new Set(['INR', ...currencies])).map((currency) => <option key={currency}>{currency}</option>)}</select></Field>
        <Field label="Minimum price"><input disabled={!filterValues.currency} type="number" min="0" step="any" value={filterValues.priceMin} onChange={(e) => editFilters({ priceMin: e.target.value })} /></Field>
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
      <footer><button className="btn" type="button" onClick={() => editFilters(emptyFilters)}>Reset</button>
        <button className="btn primary" type="submit" disabled={!readyToSearch}>Apply filters</button></footer></form>
    </dialog>
  </div>;
}
