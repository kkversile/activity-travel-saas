import type { PickupOption, pickupOffer } from '../../../activity-saas-backend/src/common/pickup-options';
import { money } from './Ui';

export type PickupOffer = NonNullable<ReturnType<typeof pickupOffer>>;

export default function PickupAreaChoice({ offer, option, currency, onChange }: {
  offer: PickupOffer;
  option: PickupOption | '';
  currency?: string;
  onChange: (option: PickupOption | '') => void;
}) {
  return <>
    {offer.standardAreas && <p>Standard pickup area: {offer.standardAreas}</p>}
    {offer.distantFee && <label className="field">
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
