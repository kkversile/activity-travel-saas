import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { api } from '../api';
import { durationRange } from '../components/product-wizard/duration';
import MarketplacePhoto, { type MarketplaceMedia } from '../components/MarketplacePhoto';
import AgentOfferRow from '../components/AgentOfferRow';
import { SharedDatePicker } from '../components/SharedDatePicker';
import { ErrorBox, Field, Loading, money, Panel, shortDate } from '../components/Ui';
import type { AgentSearchContext } from './AgentMarketplace';
import { GuestFeedback } from './GuestFeedback';
import BookingWizard, { type AgentCheckoutDraft } from './BookingWizard';
import './agent-checkout.css';

type Offer = ComponentProps<typeof BookingWizard>['offer'] & ComponentProps<typeof AgentOfferRow>['offer'] & {
  availability?: { availableCapacity?: number };
  timezone?: string | null;
};

type Variant = {
  id: string;
  name: string;
  description?: string;
  durationMinutes?: number;
  privateShared?: string;
  pickupIncluded?: boolean;
  pickupType?: string;
  pickupInput?: string;
  pickupTimings?: string;
  dropoffIncluded?: boolean;
  dropoffTimings?: string;
  offers: Offer[];
};

type Product = {
  id: string;
  _listingRevisionId?: string;
  name: string;
  experienceMasterId?: string;
  description?: string;
  destination: { city?: string; state?: string; country?: string };
  media?: MarketplaceMedia[];
  minDurationMinutes?: number;
  maxDurationMinutes?: number;
  startingPrices?: { amount: number | string; currency: string }[];
  highlights?: string[];
  inclusions?: string[];
  exclusions?: string[];
  importantInfo?: string[];
  variants?: Variant[];
  reviews?: ComponentProps<typeof GuestFeedback>['reviews'];
  qaOnlyTestFixture?: boolean;
};

type OfferRequest = { context: AgentSearchContext; linkedProductName?: string };
type ProductProps = {
  productId: string;
  context: AgentSearchContext;
  onBack: () => void;
  onViewBookings?: () => void;
  onSubmissionPending?: (pending: boolean) => void;
  canBook: boolean;
};

function offerKey(offer: Offer) {
  return offer.ratePlanId + ':' + (offer.sessionId || 'open');
}

function offerLabel(offer: Offer, variant: Variant) {
  const timing = offer.openDated
    ? 'Valid ' + offer.openDatedValidityDays + ' days from purchase'
    : [shortDate(offer.serviceDate), offer.localStartTime].filter(Boolean).join(' · ');
  return [variant.name, offer.name && offer.name !== variant.name ? offer.name : '', timing].filter(Boolean).join(' · ');
}

function matchingOffer(offers: Offer[], previous: Offer) {
  return offers.find(offer => offerKey(offer) === offerKey(previous))
    ?? offers.find(offer => previous.localStartTime && offer.ratePlanId === previous.ratePlanId &&
      offer.localStartTime === previous.localStartTime);
}

function AgentActivity({ productId, context, onBack, onViewBookings, onSubmissionPending, canBook }: ProductProps) {
  const [request, setRequest] = useState<OfferRequest>({ context });
  const [loaded, setLoaded] = useState<{ request: OfferRequest; product: Product }>();
  const [failure, setFailure] = useState<{ request: OfferRequest; message: string }>();
  const [selection, setSelection] = useState<Offer>();
  const [review, setReview] = useState(false);
  const [checkoutLocked, setCheckoutLocked] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const draft = useRef<AgentCheckoutDraft>(null);
  const product = loaded?.product;
  const hasProduct = Boolean(product);
  const current = loaded?.request === request ? loaded.product : undefined;
  const error = failure?.request === request ? failure.message : '';
  const refreshing = Boolean(product && !current && !error);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const bookingContext = request.context;
    async function load() {
      if (!bookingContext.travellers.some(({ quantity }) => quantity > 0)) return;
      try {
        if (request.linkedProductName) {
          // A managed experience must be allocated again for the edited date or party.
          const search = await api.request<{ products: { id: string }[] }>('/marketplace/search', {
            method: 'POST', body: JSON.stringify({ ...bookingContext, query: request.linkedProductName, limit: 50 }), signal,
          });
          if (!search.products.some(listing => listing.id === productId)) {
            throw new Error('This supplier has no available offer for the updated selection. Try another date or group size.');
          }
        }
        const listing = await api.request<Product>('/marketplace/products/' + productId + '/view', {
          method: 'POST', body: JSON.stringify(bookingContext), signal,
        });
        if (!signal.aborted) setLoaded({ request, product: listing });
      } catch (cause) {
        if (!signal.aborted) setFailure({ request, message: cause instanceof Error ? cause.message : String(cause) });
      }
    }
    void load();
    return () => controller.abort();
  }, [productId, request]);

  useLayoutEffect(() => {
    if (!heading.current || !hasProduct) return;
    const scroll = heading.current.closest('.agent-activity-scroll');
    if (!scroll) return;
    scroll.scrollTop = 0;
    heading.current.focus({ preventScroll: true });
  }, [hasProduct, review]);

  function updateSelection(values: Partial<AgentSearchContext>) {
    const linkedProductName = product?.experienceMasterId && !request.context.openDated ? product.name : undefined;
    setRequest({
      context: { ...request.context, ...values, searchAttemptId: linkedProductName ? crypto.randomUUID() : undefined },
      linkedProductName,
    });
  }

  function changeParty(travellerType: string, raw: string) {
    const quantity = Math.max(0, Math.min(99, Math.floor(Number(raw) || 0)));
    const travellers = request.context.travellers.some(row => row.travellerType === travellerType)
      ? request.context.travellers.map(row => row.travellerType === travellerType ? { ...row, quantity } : row)
      : [...request.context.travellers, { travellerType, quantity }];
    updateSelection({ travellers: travellers.filter(row => row.quantity > 0) });
  }

  function backToDetails() {
    setCheckoutLocked(false);
    setReview(false);
  }

  function openReview(offer: Offer) {
    setSelection(offer);
    setReview(true);
  }

  const title = review ? 'Review your offer' : product?.name || 'Activity details';
  if (!product) return <div className="agent-drawer-content">
    <h2 ref={heading} id="agent-activity-title" tabIndex={-1}>{title}</h2>
    {error ? <><ErrorBox error={error} /><button className="btn" type="button" onClick={onBack}>Back to marketplace</button></>
      : <Loading text="Loading published activity…" />}
  </div>;

  const photos = (product.media ?? []).filter(media => media.kind !== 'VIDEO');
  const variants = current?.variants ?? [];
  const offers = variants.flatMap(variant => variant.offers);
  const activeOffer = selection && matchingOffer(offers, selection);
  const preferredOffer = activeOffer ?? offers[0];
  const pickupScope = activeOffer && variants.find(variant => variant.offers.includes(activeOffer))?.id;
  const earliestDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: activeOffer?.timezone || selection?.timezone || preferredOffer?.timezone || 'Asia/Kolkata',
  }).format(new Date());
  const partyTypes = new Set(['ADULT', 'CHILD', ...request.context.travellers.map(row => row.travellerType)]);
  const hasTravellers = request.context.travellers.some(({ quantity }) => quantity > 0);
  const noOffer = !refreshing && !error && (!hasTravellers || !offers.length || (review && !activeOffer));
  const pricing = product.startingPrices?.map(price => money(price.amount, price.currency)).join(' / ');
  const destination = [product.destination.city, product.destination.state, product.destination.country].filter(Boolean).join(', ');
  const duration = product.minDurationMinutes && durationRange(product.minDurationMinutes, product.maxDurationMinutes);
  const restrictions: [string, string[] | undefined][] = [
    ['Inclusions', product.inclusions], ['Exclusions', product.exclusions], ['Important information', product.importantInfo],
  ];

  if (review) return <div key="review" className="agent-drawer-stage agent-activity-review">
    <div className="agent-drawer-content">
      <button type="button" className="btn agent-activity-back" onClick={backToDetails} disabled={checkoutLocked}>← Activity details</button>
      <h2 ref={heading} id="agent-activity-title" tabIndex={-1}>{title}</h2>
      <p className="muted">Review live prices and availability before booking.</p>
      <div className="agent-review-listing">
        {photos[0] && <MarketplacePhoto media={photos[0]} productName={product.name} gallery />}
        <div><strong>{product.name}</strong><p>{[destination, duration].filter(Boolean).join(' · ')}</p></div>
      </div>
      <div className="agent-review-fields" aria-label="Offer details" aria-busy={refreshing}>
        {request.context.openDated
          ? <div className="field"><span>Ticket type</span><strong>Open-dated</strong></div>
          : <Field label="Service date"><SharedDatePicker value={request.context.serviceDate} min={earliestDate}
            confirmSelection disabled={checkoutLocked} ariaLabel="Service date"
            onChange={serviceDate => {
              if (serviceDate >= earliestDate && serviceDate !== request.context.serviceDate) updateSelection({ serviceDate });
            }} /></Field>}
        {[...partyTypes].map(type => <Field key={type} label={type === 'ADULT' ? 'Adults' : type === 'CHILD' ? 'Children' : type.toLowerCase().replaceAll('_', ' ')}>
          <input type="number" inputMode="numeric" min="0" max="99" disabled={checkoutLocked}
            value={request.context.travellers.find(row => row.travellerType === type)?.quantity ?? 0}
            onChange={event => changeParty(type, event.target.value)} />
        </Field>)}
        <Field label={request.context.openDated ? 'Ticket option' : 'Session'}>
          <select disabled={refreshing || !offers.length || checkoutLocked} value={activeOffer ? offerKey(activeOffer) : ''}
            onChange={event => setSelection(offers.find(offer => offerKey(offer) === event.target.value) ?? selection)}>
            {!activeOffer && <option value="">{refreshing ? 'Checking availability…' : 'Choose an available option'}</option>}
            {variants.flatMap(variant => variant.offers.map(offer =>
              <option key={offerKey(offer)} value={offerKey(offer)}>{offerLabel(offer, variant)}</option>))}
          </select>
        </Field>
      </div>
      {activeOffer?.availability?.availableCapacity != null && !activeOffer.openDated &&
        <p className="agent-availability">Available capacity: {activeOffer.availability.availableCapacity}</p>}
      {refreshing && hasTravellers && <p role="status" className="muted">Refreshing rates and availability…</p>}
      {!hasTravellers && <ErrorBox error="Choose at least one traveller." />}
      {error && <ErrorBox error={error} />}
      {noOffer && hasTravellers && <p className="agent-empty" role="status">Choose an available session or try a different date or group size.</p>}
    </div>
    {activeOffer && current
      ? <BookingWizard key={offerKey(activeOffer) + ':' + JSON.stringify(request.context)}
        product={current} offer={activeOffer} context={request.context} pickupScope={pickupScope || activeOffer.ratePlanId} embedded
        onDone={backToDetails} onViewBookings={onViewBookings} onSelectionLock={setCheckoutLocked}
        onSubmissionPending={onSubmissionPending} draftRef={draft} />
      : <footer className="agent-drawer-footer"><span>Booking total</span>
        <strong>{refreshing && hasTravellers ? 'Refreshing quote…' : 'Unavailable'}</strong></footer>}
  </div>;

  return <div key="details" className="agent-drawer-stage agent-activity-details">
    {photos[0] && <div className="agent-activity-photo agent-card-photo">
      <MarketplacePhoto media={photos[0]} productName={product.name} gallery />
    </div>}
    <div className="agent-drawer-content">
      <p className="agent-activity-eyebrow">{destination}</p>
      <h2 ref={heading} id="agent-activity-title" tabIndex={-1}>{title}</h2>
      {duration && <p className="muted">{duration}</p>}
      {pricing && <p className="agent-starting-price">Standard price from {pricing}</p>}
      {product.qaOnlyTestFixture && <div className="qa-fixture-notice" role="status">
        <strong>QA only · public liability insurance unverified</strong>
        <span>This listing uses a marked demo document and a temporary QA commercial override.</span>
      </div>}
      <Panel title="About the activity" className="agent-activity-overview"><p>{product.description}</p>
        <div className="chips">{product.highlights?.map(item => <span className="chip" key={item}>{item}</span>)}</div>
      </Panel>
      {restrictions.some(([, items]) => items?.length) && <Panel title="What travellers should know" className="agent-activity-notes">
        {restrictions.map(([label, items]) => items?.length ? <div key={label}>
          <b>{label}</b><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div> : null)}
      </Panel>}
      <Panel title="Options & availability">
        <p>{request.context.openDated ? 'Open-dated tickets' : shortDate(request.context.serviceDate)} · {
          request.context.travellers.map(({ quantity, travellerType }) => quantity + ' ' + travellerType.toLowerCase()).join(', ')
        }</p>
        {refreshing && <Loading text="Checking availability…" />}
        {error && <ErrorBox error={error} />}
        {noOffer && <div className="agent-empty">No eligible offers for this search. Try a different date or group size.</div>}
        {variants.map(variant => <section key={variant.id} className="agent-variant-summary">
          <h3>{variant.name}</h3>
          <small>{[variant.description, variant.durationMinutes ? variant.durationMinutes + ' min' : 'Flexible',
            variant.privateShared || 'Standard'].filter(Boolean).join(' · ')}</small>
          <small>{variant.pickupIncluded ? ['Pickup included', variant.pickupType, variant.pickupInput, variant.pickupTimings].filter(Boolean).join(' · ') : 'Pickup not included'}
            {variant.dropoffIncluded && ' · Drop-off ' + (variant.dropoffTimings || 'included')}</small>
          {variant.offers.map(offer => <div className="agent-activity-offer" key={offerKey(offer)}>
            {offer.name && <strong>{offer.name}</strong>}
            {offer.availability?.availableCapacity != null && !offer.openDated &&
              <small className="agent-availability">Available capacity: {offer.availability.availableCapacity}</small>}
            <AgentOfferRow offer={offer} context={request.context}>
              {canBook ? <button type="button" className="btn small" onClick={() => openReview(offer)}>Book this offer</button>
                : <small className="muted">Booking is unavailable for your role.</small>}
            </AgentOfferRow>
          </div>)}
        </section>)}
      </Panel>
      {photos.length > 1 && <Panel title="Gallery"><div className="agent-product-photos">{photos.slice(1).map(photo =>
        <MarketplacePhoto key={photo.id} media={photo} productName={product.name} gallery />)}</div></Panel>}
      <GuestFeedback reviews={product.reviews} />
    </div>
    <footer className="agent-drawer-footer">
      <span>{pricing ? <>From <strong>{pricing}</strong></> : 'Live offers'}</span>
      <button type="button" className="btn primary" disabled={!preferredOffer || !canBook}
        onClick={() => preferredOffer && openReview(preferredOffer)}>Choose an offer</button>
    </footer>
  </div>;
}

export default function AgentProductView(props: ProductProps) {
  return <AgentActivity key={props.productId} {...props} />;
}
