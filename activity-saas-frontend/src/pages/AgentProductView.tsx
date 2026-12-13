import { durationRange } from "../components/product-wizard/duration";
import { useEffect, useState } from 'react';
import { api } from '../api';
import MarketplacePhoto, { type MarketplaceMedia } from '../components/MarketplacePhoto';
import { Badge, ErrorBox, Loading, money, Panel, shortDate } from '../components/Ui';
import type { AgentSearchContext } from './AgentMarketplace';
import BookingWizard from './BookingWizard';

export default function AgentProductView({ productId, context, onBack, canBook }: { productId: string; context: AgentSearchContext; onBack: () => void; canBook: boolean }) {
  const [product, setProduct] = useState<any>(null); const [error, setError] = useState(''); const [selected, setSelected] = useState<any>(null);
  useEffect(() => { setProduct(null); setSelected(null); setError(''); api.request<any>(`/marketplace/products/${productId}/view`, { method: 'POST', body: JSON.stringify(context) }).then(setProduct).catch((e) => setError(e.message)); }, [productId, context]);
  if (error) return <><button className="link-button" onClick={onBack}>Back to marketplace</button><ErrorBox error={error} /></>;
  if (!product) return <Loading text="Loading published customer view..." />;
  if (selected) return <BookingWizard product={product} offer={selected} context={context} onDone={() => setSelected(null)} />;
  const photos: MarketplaceMedia[] = (product.media ?? []).filter((media: MarketplaceMedia) => media.kind !== 'VIDEO');
  return <><button className="link-button" onClick={onBack}>Back to marketplace</button><div className="admin-hero"><div><h2>{product.name}</h2>{product.minDurationMinutes && <p>{durationRange(product.minDurationMinutes, product.maxDurationMinutes)}</p>}
    {Boolean(product.startingPrices?.length) && <p><b>From {product.startingPrices.map((price: any) => money(price.amount, price.currency)).join(" / ")}</b></p>}
    <p className="muted">{product.destination.city}, {product.destination.state}, {product.destination.country} · {context.openDated ? "Open-dated tickets" : context.serviceDate} · {context.travellers.map((item) => `${item.quantity} ${item.travellerType.toLowerCase()}`).join(', ')}</p></div></div>{product.qaOnlyTestFixture && <div className="qa-fixture-notice" role="status"><strong>QA only · public liability insurance unverified</strong><span>This listing uses a marked demo document and a temporary QA commercial override.</span></div>}<Panel><p>{product.description}</p><div className="chips">{product.highlights?.map((item: string) => <span className="chip" key={item}>{item}</span>)}</div></Panel>{(product.inclusions?.length > 0 || product.exclusions?.length > 0 || product.importantInfo?.length > 0) && <Panel title="What travellers should know"><div className="form-grid three">{product.inclusions?.length > 0 && <div><b>Inclusions</b><ul>{product.inclusions.map((item: string) => <li key={item}>{item}</li>)}</ul></div>}{product.exclusions?.length > 0 && <div><b>Exclusions</b><ul>{product.exclusions.map((item: string) => <li key={item}>{item}</li>)}</ul></div>}{product.importantInfo?.length > 0 && <div><b>Important information</b><ul>{product.importantInfo.map((item: string) => <li key={item}>{item}</li>)}</ul></div>}</div></Panel>}
    <Panel title="Gallery">
      <div className="listing-list">
        {photos.length ? photos.map(photo => (
          <MarketplacePhoto key={photo.id} media={photo} productName={product.name} gallery />
        )) : <MarketplacePhoto productName={product.name} gallery />}
      </div>
    </Panel>
    <Panel title="Eligible offers"><div className="listing-list">{product.variants?.map((variant: any) => <div className="listing-card" key={variant.id}><div className="listing-info"><b>{variant.name}</b><small>{variant.description || ''} · {variant.durationMinutes ? `${variant.durationMinutes} min` : 'Flexible'} · {variant.privateShared || 'Standard'}</small><small>{variant.pickupIncluded ? `Pickup: ${variant.pickupType || 'included'} ${variant.pickupInput || ''} ${variant.pickupTimings || ''}` : 'Pickup not included'}{variant.dropoffIncluded ? ` · Drop-off ${variant.dropoffTimings || ''}` : ''}</small>{variant.offers?.map((offer: any) => <div className="rate-meta" key={`${offer.ratePlanId}-${offer.sessionId}`}><span>{(offer.openDated ? "Valid " + offer.openDatedValidityDays + " days from purchase" : shortDate(offer.serviceDate))} {offer.localStartTime || ''} · <Badge value={offer.bookingMode || 'ON_REQUEST'} /></span><strong>{offer.price?.ticketMrp && <><del aria-label="Ticket MRP">{money(offer.price.ticketMrp, offer.price.currency)}</del>{' '}</>}{money(offer.price?.finalAmount || 0, offer.price?.currency)}</strong>{canBook ? <button className="btn small primary" onClick={() => setSelected(offer)}>Book this offer</button> : <small className="muted">Booking is not available for Viewer users.</small>}</div>)}</div></div>)}</div></Panel></>;
}
