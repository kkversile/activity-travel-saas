import type { ReactNode } from 'react';
import type { AgentSearchContext } from '../pages/AgentMarketplace';
import { Badge, money, shortDate } from './Ui';
import './agent-offer-row.css';

type Offer = {
  serviceDate: string;
  openDated?: boolean;
  openDatedValidityDays?: number;
  localStartTime?: string;
  bookingMode?: string;
  price?: {
    currency: string;
    finalAmount: string | number;
    ticketMrp?: string;
    promotion?: {
      name?: string;
      originalAmount?: string;
      savings?: string;
      discountPercent?: string;
    };
  };
};

function partyLabel({ travellers, units }: AgentSearchContext) {
  const labels = travellers.filter(t => t.quantity > 0).map(({ travellerType, quantity }) => {
    const type = travellerType.toLowerCase().replace(/_/g, ' ');
    const label = quantity === 1 ? type : type === 'child' ? 'children' : type + 's';
    return quantity + ' ' + label;
  });
  if (units) labels.push(units + (units === 1 ? ' unit' : ' units'));
  return labels.join(', ');
}

export default function AgentOfferRow({ offer, context, children }: {
  offer: Offer;
  context: AgentSearchContext;
  children: ReactNode;
}) {
  const { price } = offer;
  const promo = price?.promotion;
  const total = price?.finalAmount;
  const original = promo?.originalAmount;
  const savings = promo?.savings;
  const discountPercent = promo?.discountPercent;
  const hasDiscount = total != null && original != null && savings != null && discountPercent != null &&
    Number(savings) > 0 && Number(original) > Number(total);
  const party = partyLabel(context);
  const validity = offer.openDated
    ? `Valid ${offer.openDatedValidityDays} days from purchase`
    : [shortDate(offer.serviceDate), offer.localStartTime].filter(Boolean).join(' ');

  return (
    <div className="agent-offer-row">
      <div className="agent-offer-time">
        <span>{validity}</span>
        <Badge value={offer.bookingMode || 'ON_REQUEST'} />
      </div>
      <div className="agent-offer-price">
        <span className="agent-offer-party">{party ? 'Total for ' + party : 'Total'}</span>
        <div className="agent-offer-amounts">
          {hasDiscount ? (
            <del aria-label="Original price">{money(original, price?.currency)}</del>
          ) : price?.ticketMrp && Number(price.ticketMrp) > Number(total) ? (
            <del aria-label="Ticket MRP">{money(price.ticketMrp, price.currency)}</del>
          ) : null}
          <strong aria-label={hasDiscount ? 'Discounted price' : 'Total price'}>
            {total == null ? 'Unavailable' : money(total, price?.currency)}
          </strong>
          {hasDiscount && <span className="agent-offer-discount">{discountPercent}% off</span>}
        </div>
        {hasDiscount && (
          <div className="agent-offer-promotion">
            <span>{promo?.name || 'Promotion'}</span>
            <span>You save {money(savings, price?.currency)}</span>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
