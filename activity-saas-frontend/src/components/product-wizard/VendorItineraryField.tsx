import { Field } from '../Ui';
import { editItinerary, type VendorItinerary } from './vendorItinerary';

const types: Record<string, string> = {
  entry: 'Entry', guided: 'Guided', free_time: 'Free time', photo: 'Photo stop', pass_by: 'Pass by',
  MEETING_POINT: 'Meeting point', ACTIVITY: 'Activity', MEAL: 'Meal', TRANSFER: 'Transfer', ATTRACTION: 'Attraction', FREE_TIME: 'Free time',
};

export default function VendorItineraryField({ value, onChange, errors, locked }: {
  value: VendorItinerary; onChange: (value: VendorItinerary) => void; errors?: Record<string, string>; locked: boolean;
}) {
  function update(index: number, field: 'stopType' | 'travel' | 'ticketPolicy' | 'replacementStop', next: string) {
    onChange({ ...value, changed: true, stops: value.stops.map((stop, i) => i === index ? { ...stop, [field]: next } : stop) });
  }

  return <div className="vendor-itinerary">
    <Field label="Itinerary stops · stop | time there (only for multi-stop tours)" error={errors?.itinerary}
      hint="Leave blank for a single location. For a tour, enter at least two stops in visiting order, one per line.">
      <textarea rows={3} value={value.text} disabled={locked} onChange={event => onChange(editItinerary(value, event.target.value))}
        placeholder={'Gateway of India | 30 min\nColaba Causeway | 45 min'} />
    </Field>
    {value.stops.length > 0 && <details className="advanced-details">
      <summary>Advanced stop details</summary>
      {value.stops.map((stop, index) => <fieldset className="listing-choice-group" key={index}>
        <legend>{index + 1}. {stop.stopName || 'Unnamed stop'}</legend>
        <div className="experience-form-grid two">
          <Field label="Nature of stop">
            <select disabled={locked} value={stop.stopType} onChange={event => update(index, 'stopType', event.target.value)}>
              {Object.entries(types).filter(([key]) => key === stop.stopType || key === key.toLowerCase())
                .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              {!Object.hasOwn(types, stop.stopType) && <option value={stop.stopType}>{stop.stopType}</option>}
            </select>
          </Field>
          <Field label="Travel to next stop (minutes)" error={errors?.['travel-' + stop.line]}>
            <input type="text" inputMode="numeric" value={stop.travel} disabled={locked} onChange={event => update(index, 'travel', event.target.value)} />
          </Field>
          <Field label="Ticket policy">
            <input value={stop.ticketPolicy} placeholder="Included / own expense" disabled={locked} onChange={event => update(index, 'ticketPolicy', event.target.value)} />
          </Field>
          <Field label="Replacement stop" hint="Use only a supplier-confirmed replacement.">
            <input value={stop.replacementStop} placeholder="If unavailable" disabled={locked} onChange={event => update(index, 'replacementStop', event.target.value)} />
          </Field>
        </div>
      </fieldset>)}
    </details>}
  </div>;
}
