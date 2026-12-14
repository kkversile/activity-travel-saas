import type { PickupOption, pickupOffer } from '../../../activity-saas-backend/src/common/pickup-options';
import { money } from './Ui';

export type PickupOffer = NonNullable<ReturnType<typeof pickupOffer>>;

export default function PickupAreaChoice({ offer, option, currency, onChange, postalCode, onPostalCodeChange }: {
  offer: PickupOffer;
  option: PickupOption | '';
  currency?: string;
  postalCode: string;
  onPostalCodeChange: (value: string) => void;
  onChange: (option: PickupOption | '') => void;
}) {
  return <>
    {offer.standardAreas && <p>Standard pickup area: {offer.standardAreas}</p>}
    {offer.pricedByPostalCode && <label className="field">
      <span>Pickup PIN code</span>
      <input required autoComplete="postal-code" inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6}
        value={postalCode} onChange={event => onPostalCodeChange(event.target.value)} />
      <small>Enter the six-digit PIN code for the pickup address to check coverage and the fee.</small>
    </label>}
    {!offer.pricedByPostalCode && offer.distantFee && <label className="field">
      <span>Pickup area</span>
      <select required value={option} onChange={event => onChange(event.target.value as PickupOption | '')}>
        <option value="">Choose your pickup area</option>
        <option value="STANDARD">Within the standard pickup area</option>
        <option value="DISTANT">Outside the standard pickup area (+{money(offer.distantFee, currency)})</option>
      </select>
      <small>The distant pickup fee is charged once per booking.</small>
    </label>}
  </>;
}
