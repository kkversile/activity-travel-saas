import { useProductToolPath } from './productTools';
import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { matchActivityPinDestination, type ProductDestination } from '../../../../activity-saas-backend/src/common/product-entry-contract';
import { activityLocationKey } from '../../../../activity-saas-backend/src/common/activity-location-matching';
import { validMeetingPin } from '../../../../activity-saas-backend/src/common/single-product-qc';
import { OnboardingLocationMap, reverseGeocodeLocation, type ActivityLocationSelection, type ActivityLocationVenue } from '../OnboardingLocationMap';
import { api } from '../../api';
import { Field } from '../Ui';
import DestinationPicker, { type useDestinationCatalogue } from './DestinationPicker';
import type { WizardStepProps } from './types';

type Props = Pick<WizardStepProps, 'locked' | 'onSaveMeetingPoint' | 'fieldErrors'> & {
  form: WizardStepProps['revisionForm'];
  onChange: WizardStepProps['onRevisionChange'];
  catalogue: ReturnType<typeof useDestinationCatalogue>;
};

function destinationFields(destination: ProductDestination | null) {
  return {
    countryName: destination?.country ?? '',
    stateName: destination?.state ?? '',
    cityName: destination?.city ?? '',
  };
}

type LookupStatus = '' | 'pending' | 'unavailable' | 'reuse-unavailable';

const DECIMAL_COORDINATE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

export default function ActivityLocationFields({ form, locked, onChange, onSaveMeetingPoint, catalogue, fieldErrors }: Props) {
  const toolPath = useProductToolPath();
  const lookup = useRef<AbortController | null>(null);
  const preservePinForManualAddress = useRef(false);
  const selectedVenue = useRef<(ActivityLocationVenue & { address?: string }) | undefined>(undefined);
  const savingRef = useRef(false);
  const saveMeetingPointRef = useRef(onSaveMeetingPoint);
  saveMeetingPointRef.current = onSaveMeetingPoint;
  const [status, setStatus] = useState<LookupStatus>('');
  const [saving, setSaving] = useState(false);
  const [savedVenue, setSavedVenue] = useState<{ key: string; venue?: ActivityLocationSelection }>();
  const hasPin = validMeetingPin(form.lat, form.lon);
  const disabled = locked || saving;
  const address = form.address.trim();
  const pinKey = JSON.stringify([address, form.lat, form.lon]);
  const fromAddress = hasPin ? matchActivityPinDestination(address, catalogue.destinations) : null;
  const appliedVenue = selectedVenue.current?.address?.trim() === address ? selectedVenue.current : undefined;
  const venue = appliedVenue ?? (savedVenue?.key === pinKey ? savedVenue.venue : undefined);
  const automaticDestination = fromAddress ?? (hasPin && venue
    ? matchActivityPinDestination(address, catalogue.destinations, venue) : null);
  const lookupSavedVenue = !locked && form.meetingPinConfirmed && hasPin && Boolean(address) &&
    !automaticDestination && !appliedVenue && savedVenue?.key !== pinKey;

  useEffect(() => () => lookup.current?.abort(), []);
  useEffect(() => {
    if (!lookupSavedVenue) return;
    const controller = new AbortController();
    void api.request<ActivityLocationSelection[]>(toolPath('/vendor/locations/saved?q=' + encodeURIComponent(address)), {
      signal: controller.signal,
    }).then(results => {
      if (!controller.signal.aborted) setSavedVenue({ key: pinKey, venue: results.find(result =>
        Number(result.lat) === Number(form.lat) && Number(result.lon) === Number(form.lon)) });
    }).catch(() => {
      if (!controller.signal.aborted) setSavedVenue({ key: pinKey });
    });
    return () => controller.abort();
  }, [lookupSavedVenue, pinKey, address, form.lat, form.lon, toolPath]);

  useEffect(() => {
    if (!locked && !saving && automaticDestination) syncDestination(automaticDestination);
  }, [automaticDestination, form.countryName, form.stateName, form.cityName, locked, saving]);

  function syncDestination(destination: ProductDestination | null) {
    const fields = destinationFields(destination);
    for (const key of ['countryName', 'stateName', 'cityName'] as const) {
      if (form[key] !== fields[key]) onChange(key, fields[key]);
    }
  }

  function cancelLookup() {
    lookup.current?.abort();
    lookup.current = null;
    setStatus('');
  }

  function changeAddress(address: string) {
    cancelLookup();
    onChange('address', address);
    onChange('meetingPinConfirmed', false);
    syncDestination(null);
    if (!preservePinForManualAddress.current || !address) {
      selectedVenue.current = undefined;
      preservePinForManualAddress.current = false;
      onChange('lat', '');
      onChange('lon', '');
    }
  }

  function usePublishedAddress(address: string, venue: ActivityLocationVenue) {
    preservePinForManualAddress.current = false;
    changeAddress(address);
    selectedVenue.current = { ...venue, address };
  }

  function moveMapPin(lat: string, lon: string) {
    if (!form.address.trim()) {
      changeCoordinates(lat, lon);
      return;
    }
    cancelLookup();
    preservePinForManualAddress.current = !form.address.trim();
    onChange('lat', lat);
    onChange('lon', lon);
  }

  async function rememberLocation(venue: ActivityLocationVenue | undefined, address: string, lat: number, lon: number, confirmed = false) {
    if (!venue) return true;
    const { name, saved } = venue;
    const searchName = confirmed ? venue.searchName?.trim() : undefined;
    const searchKey = activityLocationKey(searchName ?? '');
    const reusableAlias = searchName && searchName.length <= 500 && searchKey.length >= 3 &&
      searchKey !== activityLocationKey(name) && searchKey !== activityLocationKey(address);
    if (saved && !reusableAlias) return true;
    try {
      await api.request(toolPath('/vendor/locations/saved'), {
        method: 'POST',
        body: JSON.stringify({ name, address, lat, lon, ...(reusableAlias ? { searchName } : {}) }),
      });
      return true;
    } catch {
      return false;
    }
  }

  function changeCoordinates(lat: string, lon: string, selection?: ActivityLocationSelection) {
    cancelLookup();
    if (selection) {
      selectedVenue.current = selection;
      onChange('meetingPinConfirmed', false);
    }
    onChange('lat', lat);
    onChange('lon', lon);
    const knownAddress = selection?.address?.trim();
    onChange('address', knownAddress ?? '');
    syncDestination(knownAddress ? matchActivityPinDestination(knownAddress, catalogue.destinations, selection) : null);
    preservePinForManualAddress.current = true;
    if (!validMeetingPin(lat, lon)) return;
    if (knownAddress) {
      preservePinForManualAddress.current = false;
      void rememberLocation(selection, knownAddress, Number(lat), Number(lon));
      return;
    }

    const controller = new AbortController();
    lookup.current = controller;
    setStatus('pending');
    const timer = window.setTimeout(async () => {
      try {
        const details = await reverseGeocodeLocation(
          Number(lat), Number(lon), AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        );
        if (controller.signal.aborted) return;
        if (!details.address) {
          setStatus('unavailable');
          return;
        }
        preservePinForManualAddress.current = false;
        if (selection) selectedVenue.current = { ...selection, address: details.address };
        onChange('address', details.address);
        const destination = matchActivityPinDestination(details.address, catalogue.destinations, selection);
        if (destination) syncDestination(destination);
        void rememberLocation(selection, details.address, Number(lat), Number(lon));
        setStatus('');
      } catch {
        if (!controller.signal.aborted) setStatus('unavailable');
      }
    }, 1000);
    controller.signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
  }

  function pasteCoordinates(event: ClipboardEvent<HTMLInputElement>) {
    const parts = event.clipboardData.getData('text/plain').trim().split(/\s*,\s*|\s+/);
    if (disabled || parts.length !== 2 || !parts.every(part => DECIMAL_COORDINATE.test(part))) return;
    event.preventDefault();
    const [lat, lon] = parts.map(part => part.replace(/^\+/, ''));
    changeCoordinates(lat, lon);
  }

  async function useAsMeetingPoint(selection?: ActivityLocationSelection) {
    const lat = String(selection?.lat ?? form.lat);
    const lon = String(selection?.lon ?? form.lon);
    if (locked || savingRef.current || !validMeetingPin(lat, lon)) return;
    if (!saveMeetingPointRef.current) {
      onChange('meetingPinConfirmed', true);
      return;
    }
    cancelLookup();
    if (selection) selectedVenue.current = selection;
    const pickedVenue = selectedVenue.current ?? venue;
    savingRef.current = true;
    setSaving(true);
    const controller = new AbortController();
    lookup.current = controller;
    let address = selection ? selection.address?.trim() ?? '' : form.address.trim();
    try {
      if (!address) {
        setStatus('pending');
        try {
          const details = await reverseGeocodeLocation(Number(lat), Number(lon),
            AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]));
          address = details.address?.trim() ?? '';
        } catch {
          // Keep the selected coordinates if the optional address lookup fails.
        }
      }
      if (controller.signal.aborted) return;
      preservePinForManualAddress.current = !address;
      if (selection && address) selectedVenue.current = { ...selection, address };
      const destination = matchActivityPinDestination(address, catalogue.destinations, selection ?? venue);
      const fields = destination || selection ? destinationFields(destination) : {};
      const saved = await saveMeetingPointRef.current({ address, lat, lon, ...fields });
      const remembered = !saved || !address || await rememberLocation(pickedVenue, address, Number(lat), Number(lon), true);
      setStatus(!remembered ? 'reuse-unavailable' : address ? '' : 'unavailable');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const showFallback = !automaticDestination && !(locked && form.cityName && form.stateName && form.countryName) && (
    Boolean(fieldErrors?.countryName || fieldErrors?.stateName || fieldErrors?.cityName || fieldErrors?.destination) ||
    (!catalogue.loading && !lookupSavedVenue && Boolean(address || hasPin))
  );
  const mapControls = <div className="experience-form-grid two activity-pin-coordinates">
    <Field label="Latitude" error={form.lat && (Number(form.lat) < -90 || Number(form.lat) > 90) ? 'Enter a latitude from −90 to 90.' : undefined}>
      <input type="number" inputMode="decimal" step="any" min="-90" max="90" value={form.lat}
        onChange={event => changeCoordinates(event.target.value, form.lon)} onPaste={pasteCoordinates} disabled={disabled} />
    </Field>
    <Field label="Longitude" error={form.lon && (Number(form.lon) < -180 || Number(form.lon) > 180) ? 'Enter a longitude from −180 to 180.' : undefined}>
      <input type="number" inputMode="decimal" step="any" min="-180" max="180" value={form.lon}
        onChange={event => changeCoordinates(form.lat, event.target.value)} onPaste={pasteCoordinates} disabled={disabled} />
    </Field>
  </div>;
  return <section className="form-full experience-subcard activity-location-layout" aria-label="Activity location">
    <OnboardingLocationMap
      latitude={form.lat} longitude={form.lon} address={form.address} interactive={!disabled}
      searchId="activity-address-search" searchLabel="Location" mapLabel="Activity location map"
      searchOnType={false} showDefaultMarker={false} collapsibleMap mapControls={mapControls}
      onChange={moveMapPin} onUseEnteredAddress={changeAddress}
      onConfirmCandidate={selection => changeCoordinates(String(selection.lat), String(selection.lon), selection)}
      onUseAsMeetingPoint={onSaveMeetingPoint ? useAsMeetingPoint : undefined}
      onUsePublishedAddress={usePublishedAddress}
    />
    {status === 'pending' && <p className="experience-help" role="status">Looking up the address…</p>}
    {status === 'unavailable' && <p className="experience-help" role="status">The pin is set. Use Location to enter the activity address.</p>}
    {status === 'reuse-unavailable' && <p className="experience-help" role="status">Meeting point saved. Search again and select the pin to add it to saved locations.</p>}
    {hasPin && <div className="activity-location-map-actions">
      <button className="btn small" type="button" disabled={disabled || form.meetingPinConfirmed}
        onClick={() => void useAsMeetingPoint()}>
        {form.meetingPinConfirmed ? 'Meeting point confirmed' : onSaveMeetingPoint ? 'Use as meeting point' : 'Confirm meeting point'}
      </button>
    </div>}
    {showFallback && <DestinationPicker form={form} locked={disabled} onChange={onChange} fieldErrors={fieldErrors} catalogue={catalogue} fallback />}
  </section>;
}
