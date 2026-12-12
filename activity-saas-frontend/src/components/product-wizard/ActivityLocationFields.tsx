import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { validMeetingPin } from '../../../../activity-saas-backend/src/common/single-product-qc';
import { OnboardingLocationMap, reverseGeocodeLocation, type ActivityLocationSelection } from '../OnboardingLocationMap';
import { api } from '../../api';
import { Field } from '../Ui';
import type { WizardStepProps } from './types';

type Props = Pick<WizardStepProps, 'locked' | 'onSaveMeetingPoint'> & {
  form: Pick<WizardStepProps['revisionForm'], 'address' | 'lat' | 'lon' | 'meetingPinConfirmed'>;
  onChange: WizardStepProps['onRevisionChange'];
};

type LookupStatus = '' | 'pending' | 'unavailable';

const DECIMAL_COORDINATE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

export default function ActivityLocationFields({ form, locked, onChange, onSaveMeetingPoint }: Props) {
  const lookup = useRef<AbortController | null>(null);
  const preservePinForManualAddress = useRef(false);
  const savingRef = useRef(false);
  const saveMeetingPointRef = useRef(onSaveMeetingPoint);
  saveMeetingPointRef.current = onSaveMeetingPoint;
  const [status, setStatus] = useState<LookupStatus>('');
  const [saving, setSaving] = useState(false);
  const hasPin = validMeetingPin(form.lat, form.lon);
  const disabled = locked || saving;

  useEffect(() => () => lookup.current?.abort(), []);

  function cancelLookup() {
    lookup.current?.abort();
    lookup.current = null;
    setStatus('');
  }

  function changeAddress(address: string) {
    cancelLookup();
    onChange('address', address);
    if (!preservePinForManualAddress.current || !address) {
      preservePinForManualAddress.current = false;
      onChange('lat', '');
      onChange('lon', '');
    }
  }

  function usePublishedAddress(address: string) {
    preservePinForManualAddress.current = false;
    changeAddress(address);
  }

  function moveMapPin(lat: string, lon: string) {
    cancelLookup();
    preservePinForManualAddress.current = !form.address.trim();
    onChange('lat', lat);
    onChange('lon', lon);
  }

  function rememberLocation(selection: ActivityLocationSelection | undefined, address: string) {
    if (!selection || selection.saved) return;
    const { name, lat, lon } = selection;
    void api.request('/vendor/locations/saved', {
      method: 'POST',
      body: JSON.stringify({ name, address, lat, lon }),
    }).catch(() => {
      // The product can still be saved when the reusable location lookup is unavailable.
    });
  }

  function changeCoordinates(lat: string, lon: string, selection?: ActivityLocationSelection) {
    cancelLookup();
    if (selection) onChange('meetingPinConfirmed', false);
    onChange('lat', lat);
    onChange('lon', lon);
    const knownAddress = selection?.address?.trim();
    onChange('address', knownAddress ?? '');
    preservePinForManualAddress.current = true;
    if (!validMeetingPin(lat, lon)) return;
    if (knownAddress) {
      preservePinForManualAddress.current = false;
      rememberLocation(selection, knownAddress);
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
        onChange('address', details.address);
        rememberLocation(selection, details.address);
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
      const saved = await saveMeetingPointRef.current({ address, lat, lon });
      if (saved && address) rememberLocation(selection, address);
      setStatus(address ? '' : 'unavailable');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return <section className="form-full experience-subcard" aria-labelledby="activity-location-heading">
    <h4 id="activity-location-heading">Activity location</h4>
    <div className="product-location-layout activity-location-layout">
      <OnboardingLocationMap
        latitude={form.lat} longitude={form.lon} address={form.address} interactive={!disabled}
        searchId="activity-address-search" searchLabel="Search activity address" mapLabel="Activity location map"
        searchOnType={false} showDefaultMarker={false} collapsibleMap
        onChange={moveMapPin}
        onConfirmCandidate={selection => changeCoordinates(String(selection.lat), String(selection.lon), selection)}
        onUseAsMeetingPoint={onSaveMeetingPoint ? useAsMeetingPoint : undefined}
        onUsePublishedAddress={usePublishedAddress}
      />
      <div>
        <Field label="Activity address" hint="Open the map to place or adjust the pin.">
          <input value={form.address} onChange={event => changeAddress(event.target.value)}
            disabled={disabled} placeholder="Full activity address" />
        </Field>
        <div className="experience-form-grid two">
          <Field label="Latitude" error={form.lat && (Number(form.lat) < -90 || Number(form.lat) > 90) ? 'Enter a latitude from −90 to 90.' : undefined}>
            <input type="number" inputMode="decimal" step="any" min="-90" max="90" value={form.lat}
              onChange={event => changeCoordinates(event.target.value, form.lon)} onPaste={pasteCoordinates} disabled={disabled} />
          </Field>
          <Field label="Longitude" error={form.lon && (Number(form.lon) < -180 || Number(form.lon) > 180) ? 'Enter a longitude from −180 to 180.' : undefined}>
            <input type="number" inputMode="decimal" step="any" min="-180" max="180" value={form.lon}
              onChange={event => changeCoordinates(form.lat, event.target.value)} onPaste={pasteCoordinates} disabled={disabled} />
          </Field>
        </div>
        {status === 'pending' && <p className="experience-help" role="status">Looking up the address…</p>}
        {status === 'unavailable' && <p className="experience-help" role="status">The pin is set. Enter the activity address if it could not be found.</p>}
        {hasPin && <div className="activity-location-map-actions">
          <button className="btn small" type="button" disabled={disabled || form.meetingPinConfirmed}
            onClick={() => void useAsMeetingPoint()}>
            {form.meetingPinConfirmed ? 'Meeting point confirmed' : onSaveMeetingPoint ? 'Use as meeting point' : 'Confirm meeting point'}
          </button>
        </div>}
      </div>
    </div>
  </section>;
}
