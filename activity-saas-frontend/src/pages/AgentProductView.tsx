import { GuestFeedback } from './GuestFeedback';
import { durationRange } from '../components/product-wizard/duration';
import { useEffect, useState } from 'react';
import { api } from '../api';
import MarketplacePhoto, { type MarketplaceMedia } from '../components/MarketplacePhoto';
import AgentOfferRow from '../components/AgentOfferRow';
import { ErrorBox, Loading, money, Panel, shortDate } from '../components/Ui';
import type { AgentSearchContext } from './AgentMarketplace';
import BookingWizard from './BookingWizard';

export default function AgentProductView({ productId, context, onBack, onViewBookings, canBook }: {
  productId: string; context: AgentSearchContext; onBack: () => void; onViewBookings?: () => void; canBook: boolean;
}) {
  const [product, setProduct] = useState<any>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<any>(null);

  useEffect(() => {
    const controller = new AbortController();
    setProduct(null);
    setSelected(null);
    setError('');
    api.request<any>('/marketplace/products/' + productId + '/view', {
      method: 'POST', body: JSON.stringify(context), signal: controller.signal,
    }).then((listing) => {
      if (!controller.signal.aborted) setProduct(listing);
    }).catch((cause) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    });
    return () => controller.abort();
  }, [productId, context]);

  const back = <button type="button" className="link-button" onClick={onBack}>← Back to marketplace</button>;
  if (error) return <>{back}<ErrorBox error={error} /></>;
  if (!product) return <>{back}<Loading text="Loading published activity…" /></>;
  if (selected) return <div className="agent-detail-reveal"><BookingWizard product={product} offer={selected} context={context}
    onDone={() => setSelected(null)} onViewBookings={onViewBookings} /></div>;
  const photos: MarketplaceMedia[] = (product.media ?? []).filter((media: MarketplaceMedia) => media.kind !== 'VIDEO');
  const details: [string, string[] | undefined][] = [
    ['Inclusions', product.inclusions], ['Exclusions', product.exclusions], ['Important information', product.importantInfo],
  ];
  const party = context.travellers.map(({ quantity, travellerType }) => quantity + ' ' + travellerType.toLowerCase()).join(', ');

  function chooseOffer(offer: unknown) {
    setSelected(offer);
    window.scrollTo(0, 0);
  }

  return <div className="agent-detail-reveal">
    {back}
    <div className="agent-product-layout">
      <div>
        <div className="agent-product-cover agent-card-photo"><MarketplacePhoto media={photos[0]} productName={product.name} gallery /></div>
        <header>
          <h2 className="agent-product-title">{product.name}</h2>
          <p>{[product.destination.city, product.destination.state, product.destination.country].filter(Boolean).join(', ')}
            {' · '}{product.minDurationMinutes && durationRange(product.minDurationMinutes, product.maxDurationMinutes)}</p>
          {Boolean(product.startingPrices?.length) && <p className="agent-starting-price">
            Standard price from {product.startingPrices.map((price: any) => money(price.amount, price.currency)).join(' / ')}
          </p>}
        </header>
        {product.qaOnlyTestFixture && <div className="qa-fixture-notice" role="status"><strong>QA only · public liability insurance unverified</strong><span>This listing uses a marked demo document and a temporary QA commercial override.</span></div>}
        <Panel title="About the activity"><p>{product.description}</p>
          <div className="chips">{product.highlights?.map((item: string) => <span className="chip" key={item}>{item}</span>)}</div>
        </Panel>
        {details.some(([, items]) => items?.length) && <Panel title="What travellers should know">
          <div className="form-grid three">{details.map(([label, items]) => items?.length ? <div key={label}>
            <b>{label}</b><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
          </div> : null)}</div>
        </Panel>}
        {photos.length > 1 && <Panel title="Gallery"><div className="agent-product-photos">{photos.slice(1).map((photo) =>
          <MarketplacePhoto key={photo.id} media={photo} productName={product.name} gallery />)}</div></Panel>}
        <GuestFeedback reviews={product.reviews} />
      </div>

      <Panel title="Options & availability">
        <p>{context.openDated ? 'Open-dated tickets' : shortDate(context.serviceDate)} · {party}</p>
        {!product.variants?.some((variant: any) => variant.offers?.length) && <div className="agent-empty">No eligible offers for this search. Try a different date or group size.</div>}
        {product.variants?.map((variant: any) => <section className="agent-variant-summary" key={variant.id}>
          <h3>{variant.name}</h3>
          <small>{[variant.description, variant.durationMinutes ? variant.durationMinutes + ' min' : 'Flexible',
            variant.privateShared || 'Standard'].filter(Boolean).join(' · ')}</small>
          <small>{variant.pickupIncluded ? ['Pickup included', variant.pickupType, variant.pickupInput, variant.pickupTimings].filter(Boolean).join(' · ') : 'Pickup not included'}
            {variant.dropoffIncluded && ' · Drop-off ' + (variant.dropoffTimings || 'included')}</small>
          {variant.offers?.map((offer: any) => <div key={offer.ratePlanId + ':' + (offer.sessionId || 'open')}>
            {offer.name && <strong>{offer.name}</strong>}
            {typeof offer.availability?.availableCapacity === 'number' && !offer.openDated &&
              <small className="agent-availability">Available capacity: {offer.availability.availableCapacity}</small>}
            <AgentOfferRow offer={offer} context={context}>
              {canBook ? <button className="btn small primary" onClick={() => chooseOffer(offer)}>Book this offer</button>
                : <small className="muted">Booking is unavailable for your role.</small>}
            </AgentOfferRow>
          </div>)}
        </section>)}
      </Panel>
    </div>
  </div>;
}
