import { useProductToolPath } from './product-wizard/productTools';
import type { Map as LeafletMap, Marker } from 'leaflet';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api } from '../api';
import type { PublishedLocationCandidate, PublishedLocationLead } from '../../../activity-saas-backend/src/activity-ai/activity-ai-location';
import { activityLocationParts, matchesActivityLocality, matchesActivityVenue } from '../../../activity-saas-backend/src/common/activity-location-matching';
import { validMeetingPin } from '../../../activity-saas-backend/src/common/single-product-qc';

const DEFAULT_LOCATION: [number, number] = [10.2381, 77.4892];

export type ReverseGeocodeDetails = { address?: string; city?: string; state?: string; country?: string; pincode?: string };
export async function reverseGeocodeLocation(latitude: number, longitude: number, signal?: AbortSignal): Promise<ReverseGeocodeDetails> {
  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.search = new URLSearchParams({
    format: 'jsonv2', lat: String(latitude), lon: String(longitude), zoom: '18', addressdetails: '1',
  }).toString();
  const response = await fetch(url.toString(), { signal });
  if (!response.ok) throw new Error('Address lookup failed.');
  const result = await response.json() as { display_name?: string; address?: Record<string, string> };
  const address = result.address ?? {};
  return {
    address: result.display_name,
    city: address.city ?? address.town ?? address.village ?? address.municipality,
    state: address.state,
    country: address.country,
    pincode: address.postcode,
  };
}

type PublishedLocationResult = {
  candidate: PublishedLocationCandidate | null;
  lead: PublishedLocationLead | null;
  choices?: PublishedLocationCandidate[];
};

export type ActivityLocationVenue = { name: string; locality?: string; searchName?: string; saved?: boolean };
export type ActivityLocationSelection = ActivityLocationVenue & { lat: number; lon: number; address?: string };
type PublicEntrance = { label: string; lat: number; lon: number; source: string; url: string };
type SearchResult = ActivityLocationSelection & {
  id: string;
  address: string;
  source?: string;
  license?: string;
  licenseUrl?: string;
  publicEntrance?: PublicEntrance;
};

async function findLocations(query: string, openStreetMapOnly: boolean, toolPath: (path: string) => string) {
  const provider = openStreetMapOnly ? '&provider=openstreetmap' : '';
  const matches = await api.request<SearchResult[]>(toolPath(`/vendor/locations/search?q=${encodeURIComponent(query)}${provider}`));
  return matches.filter(match => match.address && validMeetingPin(match.lat, match.lon));
}

function resultDetails(result: SearchResult): ReverseGeocodeDetails {
  return {
    address: result.address,
  };
}

type LocationMapProps = {
  latitude?: string | number | null;
  longitude?: string | number | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  autoGeocodeAddress?: boolean;
  interactive?: boolean;
  searchOnType?: boolean;
  searchLabel?: string;
  showDefaultMarker?: boolean;
  collapsibleMap?: boolean;
  onChange: (latitude: string, longitude: string) => void;
  onSelectAddress?: (address: string) => void;
  onUsePublishedAddress?: (address: string, venue: ActivityLocationVenue) => void;
  onUseEnteredAddress?: (address: string) => void;
  mapControls?: ReactNode;
  onConfirmCandidate?: (selection: ActivityLocationSelection) => void;
  onUseAsMeetingPoint?: (selection: ActivityLocationSelection) => void;
  onReverseGeocode?: (details: ReverseGeocodeDetails) => void;
  searchId?: string;
  mapLabel?: string;
};

export function OnboardingLocationMap({
  latitude, longitude, address, city, state, country, autoGeocodeAddress = false,
  interactive = true, searchOnType = true, searchLabel = 'Search location', showDefaultMarker = false,
  collapsibleMap = false,
  onChange, onSelectAddress, onUsePublishedAddress, onUseEnteredAddress, mapControls, onConfirmCandidate, onUseAsMeetingPoint, onReverseGeocode, searchId = 'onboarding-location-search', mapLabel = 'Business location map',
}: LocationMapProps) {
  const toolPath = useProductToolPath();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap>(null);
  const markerRef = useRef<Marker>(null);
  const onChangeRef = useRef(onChange);
  const onReverseGeocodeRef = useRef(onReverseGeocode);
  const confirmCandidateRef = useRef<(pin: PublishedLocationCandidate) => void>(() => {});
  const unifiedLocation = Boolean(onUseEnteredAddress);
  const [query, setQuery] = useState(() => unifiedLocation ? address ?? '' : '');
  useEffect(() => { if (unifiedLocation) setQuery(address ?? ''); }, [address, unifiedLocation]);
  const [mapExpanded, setMapExpanded] = useState(false);
  const mapVisible = !collapsibleMap || mapExpanded;
  const mapId = `${searchId}-map`;
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selectedVenue, setSelectedVenue] = useState<SearchResult | null>(null);
  const publicEntrance = selectedVenue?.publicEntrance;
  const sourceCredits = new Map(results.flatMap(({ source, license, licenseUrl }) =>
    source && license && licenseUrl ? [[source, { license, licenseUrl }] as const] : []));
  if (sourceCredits.has('Wikidata') && !sourceCredits.has('OpenStreetMap')) {
    sourceCredits.set('OpenStreetMap', { license: 'ODbL 1.0', licenseUrl: 'https://www.openstreetmap.org/copyright' });
  }
  const [suggestion, setSuggestion] = useState<PublishedLocationResult | null>(null);
  const choices = useMemo(() => suggestion?.choices?.slice(0, 2) ?? [], [suggestion?.choices]);
  const comparingPins = interactive && choices.length > 1;
  const candidate = suggestion?.candidate ?? choices[0] ?? null;
  const pins = comparingPins ? choices : candidate ? [candidate] : [];
  const lead = suggestion?.lead ?? null;
  const leadAddressFilled = Boolean(lead && lead.address === address);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const lastSelectedQueryRef = useRef('');
  const searchSequence = useRef(0);
  onChangeRef.current = onChange;
  onReverseGeocodeRef.current = onReverseGeocode;
  confirmCandidateRef.current = confirmCandidate;

  const canResearch = Boolean(onConfirmCandidate) && !searchOnType;
  const preview = interactive && candidate !== null;
  const displayLatitude = preview ? candidate?.lat : latitude;
  const displayLongitude = preview ? candidate?.lon : longitude;
  const lat = Number(displayLatitude);
  const lng = Number(displayLongitude);
  const hasCoordinates = validMeetingPin(displayLatitude, displayLongitude) && (!showDefaultMarker || !(lat === 0 && lng === 0));
  const mapPosition = useRef<{ center: [number, number]; hasCoordinates: boolean; preview: boolean }>({
    center: DEFAULT_LOCATION, hasCoordinates: false, preview: false,
  });
  mapPosition.current = { center: hasCoordinates ? [lat, lng] : DEFAULT_LOCATION, hasCoordinates, preview };

  useEffect(() => {
    if (!canResearch) return;
    ++searchSequence.current;
    setSuggestion(current => current?.lead?.address === address && interactive && !validMeetingPin(latitude, longitude)
      ? current
      : null);
    setSearching(false);
  }, [address, latitude, longitude, interactive, canResearch]);

  async function reverseGeocode(latitudeValue: number, longitudeValue: number) {
    if (!onReverseGeocodeRef.current) return;
    try {
      const details = await reverseGeocodeLocation(latitudeValue, longitudeValue);
      onReverseGeocodeRef.current?.(details);
    } catch {
      // Selecting a point remains usable when the optional reverse-geocoder is unavailable.
    }
  }

  useEffect(() => {
    if (!mapVisible) return;
    let disposed = false;
    let resizeTimer: number | undefined;
    import('leaflet').then((L) => {
      if (disposed || !containerRef.current || mapRef.current) return;
      const position = mapPosition.current;
      const map = L.map(containerRef.current, { zoomControl: true, attributionControl: true, dragging: interactive, scrollWheelZoom: interactive, doubleClickZoom: interactive, boxZoom: interactive, keyboard: interactive, touchZoom: interactive }).setView(position.center, position.hasCoordinates ? 14 : 10);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 }).addTo(map);
      const marker = L.marker(position.center, { draggable: interactive && !position.preview, icon: L.divIcon({ className: 'voyaMapMarker', html: '<span></span>', iconSize: [24, 32], iconAnchor: [12, 30] }) });
      if (comparingPins) {
        const points: [number, number][] = choices.map(({ lat, lon }) => [lat, lon]);
        choices.forEach((pin, index) => {
          L.marker(points[index], {
            title: `Select pin ${index + 1}`,
            icon: L.divIcon({ className: 'voyaMapChoiceMarker', html: `<span>${index + 1}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
          }).on('click', () => confirmCandidateRef.current(pin)).addTo(map);
        });
        map.fitBounds(points, { padding: [24, 24], maxZoom: 16 });
      } else if (position.hasCoordinates || showDefaultMarker) {
        marker.addTo(map);
      }
      const updateLocation = (latitudeValue: number, longitudeValue: number) => { onChangeRef.current(latitudeValue.toFixed(6), longitudeValue.toFixed(6)); void reverseGeocode(latitudeValue, longitudeValue); };
      marker.on('dragend', () => {
        if (mapPosition.current.preview) return;
        const position = marker.getLatLng();
        updateLocation(position.lat, position.lng);
      });
      if (interactive) map.on('click', event => {
        if (mapPosition.current.preview) return;
        marker.setLatLng(event.latlng);
        if (!map.hasLayer(marker)) marker.addTo(map);
        updateLocation(event.latlng.lat, event.latlng.lng);
      });
      mapRef.current = map;
      markerRef.current = marker;
      resizeTimer = window.setTimeout(() => map.invalidateSize(), 0);
    });
    return () => {
      disposed = true;
      window.clearTimeout(resizeTimer);
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [choices, comparingPins, interactive, mapVisible, showDefaultMarker]);

  useEffect(() => {
    if (comparingPins || !mapRef.current || !markerRef.current) return;
    if (!hasCoordinates) {
      if (!showDefaultMarker) markerRef.current.remove();
      return;
    }
    const next: [number, number] = [lat, lng];
    markerRef.current.setLatLng(next);
    if (!mapRef.current.hasLayer(markerRef.current)) markerRef.current.addTo(mapRef.current);
    if (interactive && !preview) markerRef.current.dragging?.enable();
    else markerRef.current.dragging?.disable();
    mapRef.current.setView(next, showDefaultMarker ? undefined : Math.max(mapRef.current.getZoom(), 15));
  }, [lat, lng, comparingPins, hasCoordinates, interactive, preview, showDefaultMarker]);

  async function searchLocation(searchValue = query) {
    if (!interactive) return;
    const parts = activityLocationParts(searchValue);
    const search = parts.join(', ');
    const sequence = ++searchSequence.current;
    setResults([]);
    setSelectedVenue(null);
    setSuggestion(null);
    if (search.length < 3) {
      setSearching(false);
      setSearchError('Enter at least three characters to search.');
      return;
    }
    setSearching(true);
    setSearchError('');
    try {
      if (canResearch) {
        const saved = await api.request<SearchResult[]>(toolPath(`/vendor/locations/saved?q=${encodeURIComponent(search)}`));
        if (sequence !== searchSequence.current) return;
        if (saved.length) {
          setResults(saved.map(result => ({ ...result, saved: true })));
          return;
        }
      }
      const startedAt = Date.now();
      let locations = await findLocations(search, canResearch, toolPath);
      if (sequence !== searchSequence.current) return;
      const localities = parts.slice(1);
      const eligible = (matches: SearchResult[]) => canResearch
        ? matches.filter(location => matchesActivityLocality(location, localities))
        : matches;
      const exact = (matches: SearchResult[]) => canResearch
        ? matches.filter(location => matchesActivityVenue(location, parts[0]))
        : matches;
      let nearby = eligible(locations);
      locations = exact(nearby);
      if (!locations.length && !searchOnType && localities.length && parts[0].length >= 3) {
        // Space out a broader manual retry and preserve the specified locality on its results.
        const remaining = 1000 - (Date.now() - startedAt);
        if (remaining > 0) await new Promise(resolve => window.setTimeout(resolve, remaining));
        if (sequence !== searchSequence.current) return;
        const broader = await findLocations(parts[0], canResearch, toolPath);
        if (sequence !== searchSequence.current) return;
        const usable = eligible(broader);
        locations = exact(usable);
        if (!nearby.length) nearby = usable;
      }
      if (locations.length) {
        setResults(locations);
        return;
      }

      const originalQuery = searchValue.trim();
      if (canResearch && originalQuery.length <= 200) {
        try {
          const published = await api.request<PublishedLocationResult>(toolPath('/activity-ai/location-candidate'), {
            method: 'POST',
            body: JSON.stringify({ query: originalQuery }),
          });
          if (sequence !== searchSequence.current) return;
          if (published.candidate || published.lead || published.choices?.length) {
            setSuggestion(published);
            if ((published.choices?.length ?? 0) > 1) setMapExpanded(true);
            return;
          }
        } catch {
          if (sequence !== searchSequence.current) return;
          setResults(nearby);
          setSearchError('Location lookup is unavailable right now. Try again or set the pin on the map.');
          return;
        }
      }
      setResults(nearby);
      setSearchError(nearby.length
        ? 'No exact venue match. Check the nearby results before choosing a pin.'
        : 'No matching locations found. Try a broader search.');
    } catch (error) {
      if (sequence === searchSequence.current) setSearchError((error as Error).message || 'Location search is unavailable right now.');
    } finally {
      if (sequence === searchSequence.current) {
        setSearching(false);
      }
    }
  }

  useEffect(() => {
    if (!searchOnType) return;
    const search = query.trim();
    if (!interactive || search.length < 3 || lastSelectedQueryRef.current === search) {
      if (search.length < 3) {
        setResults([]);
        setSearchError('');
      }
      return;
    }
    const timer = window.setTimeout(() => { void searchLocation(search); }, 350);
    return () => window.clearTimeout(timer);
  }, [interactive, query, searchOnType]);

  useEffect(() => {
    if (!autoGeocodeAddress || hasCoordinates || !address?.trim()) return;
    const search = [address, city, state, country].filter((value) => value?.trim()).join(', ');
    const queries = [...new Set([search, address.trim(), address.split(',')[0]?.trim()].filter((value) => value && value.length >= 3))];
    if (!queries.length || lastSelectedQueryRef.current === `auto:${search}`) return;
    let disposed = false;
    const timer = window.setTimeout(async () => {
      try {
        for (const query of queries) {
          const matches = await api.request<SearchResult[]>(toolPath(`/vendor/locations/search?q=${encodeURIComponent(query)}`));
          if (disposed) return;
          const result = matches[0];
          const nextLatitude = Number(result?.lat);
          const nextLongitude = Number(result?.lon);
          if (!result || !Number.isFinite(nextLatitude) || !Number.isFinite(nextLongitude)) continue;
          lastSelectedQueryRef.current = `auto:${search}`;
          onChangeRef.current(nextLatitude.toFixed(6), nextLongitude.toFixed(6));
          onReverseGeocodeRef.current?.(resultDetails(result));
          return;
        }
      } catch {
        // The user can still use the visible search box or map pin when automatic lookup is unavailable.
      }
    }, 250);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [address, city, state, country, autoGeocodeAddress, hasCoordinates]);

  function changeQuery(value: string) {
    ++searchSequence.current;
    lastSelectedQueryRef.current = '';
    setQuery(value);
    setResults([]);
    setSelectedVenue(null);
    setSuggestion(null);
    setSearchError('');
    setSearching(false);
  }

  function confirmCandidate(pin: PublishedLocationCandidate) {
    if (!onConfirmCandidate) return;
    onConfirmCandidate({ ...pin, searchName: query.trim() });
    setSuggestion(null);
    if (onUseAsMeetingPoint) setMapExpanded(true);
  }

  function selectResult(result: SearchResult, saveMeetingPoint = false) {
    ++searchSequence.current;
    if (canResearch && onConfirmCandidate) {
      const selection = { ...result, searchName: query.trim() };
      setSelectedVenue(result.publicEntrance ? selection : null);
      if (saveMeetingPoint && onUseAsMeetingPoint) onUseAsMeetingPoint(selection);
      else {
        onConfirmCandidate(result.saved ? selection : { ...selection, lat: Number(result.lat.toFixed(6)), lon: Number(result.lon.toFixed(6)) });
        if (onUseAsMeetingPoint) setMapExpanded(true);
      }
    } else {
      onChange(Number(result.lat).toFixed(6), Number(result.lon).toFixed(6));
      onSelectAddress?.(result.address);
      onReverseGeocode?.(resultDetails(result));
    }
    lastSelectedQueryRef.current = result.address;
    setQuery(result.address);
    setResults([]);
    setSearchError('');
    setSearching(false);
  }

  function usePublicEntrance(saveMeetingPoint = false) {
    if (!selectedVenue || !publicEntrance || !onConfirmCandidate) return;
    const { lat, lon } = publicEntrance;
    const selection = { ...selectedVenue, lat, lon };
    if (saveMeetingPoint && onUseAsMeetingPoint) onUseAsMeetingPoint(selection);
    else {
      onConfirmCandidate(selection);
      setMapExpanded(true);
    }
  }

  return <div className="onboarding-location-widget">
    {(interactive || searchOnType || unifiedLocation) && <form className="location-search" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void searchLocation(); }}>
      <label htmlFor={searchId}>{searchLabel}</label>
      <div className="location-search-row">
        <input id={searchId} value={query} onChange={event => changeQuery(event.target.value)} placeholder={searchOnType ? "Type a city, address or landmark" : "Search for an activity or enter its address"} autoComplete="off" aria-autocomplete={searchOnType ? 'list' : undefined} aria-controls={results.length ? `${searchId}-results` : undefined} disabled={!interactive} />
        {!searchOnType && interactive && <button className="btn location-search-button" type="submit" disabled={searching}>
          {searching && <span className="location-search-spinner" aria-hidden="true" />}
          {searching ? 'Searching…' : 'Search'}
        </button>}
        {searchOnType && searching && <span className="location-search-status" role="status">Searching…</span>}
      </div>
      {!searchOnType && <span className="sr-only" role="status">{searching ? 'Searching for a location.' : ''}</span>}
      {searchError && <small className="field-error" role="alert">{searchError}</small>}
      {onUseEnteredAddress && interactive && !searching && !results.length && !suggestion && query.trim() !== (address ?? '').trim() &&
        <div className="activity-location-map-actions">
          <button className="btn small" type="button" onClick={() => onUseEnteredAddress(query.trim())}>
            {query.trim() ? 'Use entered address' : 'Clear location'}
          </button>
        </div>}
      {interactive && results.length > 0 && (onUseAsMeetingPoint
        ? <div id={`${searchId}-results`} className="activity-meeting-search-results" role="group" aria-label="Location search results">
          {results.map(result => <section key={result.id} className="activity-location-candidate" aria-label={result.name}>
            <strong>{result.name}</strong>
            <small>{result.address}{result.source ? ` · ${result.source}` : ''}</small>
            {result.publicEntrance && <small>Verified public entrance available</small>}
            <div>
              <button className="btn primary small" type="button" onClick={() => selectResult(result, true)}>Use as meeting point</button>
              <button className="btn small" type="button" onClick={() => selectResult(result)}>Adjust pin</button>
            </div>
          </section>)}
        </div>
        : <div id={`${searchId}-results`} className={`location-search-results${sourceCredits.size ? ' activity-open-location-results' : ''}`}
          role="listbox" aria-label="Location search results">
          {results.map(result => <button key={result.id} type="button" role="option" onClick={() => selectResult(result)}>
            <b>{result.name}</b><small>{result.address}{result.source ? ` · ${result.source}` : ''}</small>
            {result.publicEntrance && <small>Verified public entrance available</small>}
          </button>)}
        </div>)}
      {interactive && sourceCredits.size > 0 && <small className="activity-location-attribution">
        {[...sourceCredits].map(([source, { license, licenseUrl }]) => <a key={source} href={licenseUrl} target="_blank" rel="noreferrer">
          {source === 'OpenStreetMap' ? '© OpenStreetMap contributors' : source} · {license}
        </a>)}
      </small>}
    </form>}
    {interactive && publicEntrance && <section className="activity-location-candidate" aria-label="Verified public entrance">
      <strong>Verified public entrance</strong>
      <span>{publicEntrance.label}</span>
      <a href={publicEntrance.url} target="_blank" rel="noreferrer">{publicEntrance.source} entrance source</a>
      <div>
        {onUseAsMeetingPoint && <button className="btn primary small" type="button" onClick={() => usePublicEntrance(true)}>Use entrance as meeting point</button>}
        <button className="btn small" type="button" onClick={() => usePublicEntrance()}>Use entrance pin</button>
      </div>
    </section>}
    {preview && <div className={comparingPins ? 'activity-location-pin-grid' : undefined}>
      {pins.map((pin, index) => <section key={`${pin.source.url}#${pin.lat},${pin.lon}`} className="activity-location-candidate"
        aria-label={comparingPins ? `Pin ${index + 1}` : 'Suggested activity pin'}>
        <strong>{comparingPins ? `Pin ${index + 1} · ` : ''}{pin.name}</strong>
        {pin.address && <span>{pin.address}</span>}
        <span>Latitude {pin.lat} · Longitude {pin.lon}</span>
        <small>{pin.evidence}</small>
        <a href={pin.source.url} target="_blank" rel="noreferrer">Source: {pin.source.title}</a>
        <div>
          {onUseAsMeetingPoint && <button className="btn primary small" type="button" onClick={() => {
            onUseAsMeetingPoint({ ...pin, searchName: query.trim() });
            setSuggestion(null);
          }}>Use as meeting point</button>}
          <button className={onUseAsMeetingPoint ? 'btn small' : 'btn primary small'} type="button" onClick={() => confirmCandidate(pin)}>
            {comparingPins ? `Select pin ${index + 1}` : onUseAsMeetingPoint ? 'Adjust pin' : 'Confirm pin'}
          </button>
          {!comparingPins && <button className="btn small" type="button" onClick={() => setSuggestion(null)}>Dismiss</button>}
        </div>
      </section>)}
    </div>}
    {interactive && lead && <section className="activity-location-candidate" aria-label="Matching venue">
      <strong>{lead.name}</strong>
      <span>{lead.address}</span>
      <small>{leadAddressFilled
        ? 'Address filled. Set the pin on the map or enter coordinates.'
        : 'This listing has an address only.'}</small>
      {onUsePublishedAddress && !leadAddressFilled && <div>
        <button className="btn primary small" type="button" onClick={() => onUsePublishedAddress(lead.address, { name: lead.name, searchName: query.trim() })}>Use address</button>
      </div>}
      <a href={lead.source.url} target="_blank" rel="noreferrer">Source: {lead.source.title}</a>
      <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lead.name}, ${lead.address}`)}`}
        target="_blank" rel="noreferrer">Find on Google Maps</a>
    </section>}
    {(collapsibleMap || comparingPins) && <div className="activity-location-map-actions">
      {collapsibleMap && <button className="btn small" type="button"
        aria-expanded={mapVisible} aria-controls={mapId} onClick={() => setMapExpanded(expanded => !expanded)}>
        {mapVisible ? 'Hide map' : 'Show map'}
      </button>}
      {comparingPins && <button className="btn small" type="button" onClick={() => setSuggestion(null)}>Dismiss pins</button>}
    </div>}
    <div id={collapsibleMap ? mapId : undefined} className="onboarding-location-map"
      ref={containerRef} aria-label={mapLabel} hidden={!mapVisible} />
    {mapVisible && mapControls}
  </div>;
}
