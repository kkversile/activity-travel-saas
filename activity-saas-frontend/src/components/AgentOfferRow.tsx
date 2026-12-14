import type { ReactNode } from 'react';
import type { AgentSearchContext } from '../pages/AgentMarketplace';
import AgentPriceBreakdown, { type AgentOfferPrice } from './AgentPriceBreakdown';
import { Badge, shortDate } from './Ui';

type Offer = {
  serviceDate: string;
  openDated?: boolean;
  openDatedValidityDays?: number;
  localStartTime?: string;
  bookingMode?: string;
  price?: AgentOfferPrice;
};

export default function AgentOfferRow({ offer, context, children }: {
  offer: Offer;
  context: AgentSearchContext;
  children: ReactNode;
}) {
  const validity = offer.openDated
    ? `Valid ${offer.openDatedValidityDays} days from purchase`
    : [shortDate(offer.serviceDate), offer.localStartTime].filter(Boolean).join(' ');

  return (
    <div className="agent-offer-row">
      <div className="agent-offer-time">
        <span>{validity}</span>
        <Badge value={offer.bookingMode || 'ON_REQUEST'} />
      </div>
      <AgentPriceBreakdown price={offer.price} context={context} />
      {children}
    </div>
  );
}
