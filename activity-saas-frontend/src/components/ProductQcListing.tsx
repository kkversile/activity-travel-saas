import { API_BASE, type ProductRevision } from '../api';
import { money } from './Ui';

type PricePeriod = {
  status: string; effectiveFrom: string; effectiveTo: string | null; currency: string; pricingUnit: string | null;
  supplierBaseAmount: string | null; travellerPrices: { travellerType: string; amount: string }[];
};
type Rate = {
  name: string; status: string; currency: string; unitType: string; basePrice: string; validFrom: string; validTo: string;
  pricePeriods: PricePeriod[];
  cancellationRules: { minDaysBefore: number; maxDaysBefore: number | null; chargeType: string; chargeValue: string }[];
};
type Option = {
  variantCode: string; name: string; description: string | null; status: string; durationMinutes: number | null;
  minPax: number | null; maxPax: number | null; cutOffMinutes: number | null;
  venue?: string; latitude?: string; longitude?: string; pickupIncluded: boolean; pickupInput: string | null;
  pickupTimings: string | null; dropoffTimings: string | null;
  inclusions: string[]; exclusions: string[]; suitableFor: string[]; ratePlans: Rate[];
  schedules: {
    name: string; status: string; operatingDays: string[]; timezone: string; defaultCapacity: number | null; capacityUnit: string;
    effectiveFrom: string; effectiveTo: string | null; slotTemplates: { startTime: string; endTime: string | null }[];
  }[];
  ticketTypes: { name: string; ageFrom: number | null; ageTo: number | null }[];
};
type Licence = { type: string; currentStatus: string; expiresAt: string | null };
type Listing = ProductRevision & {
  addOns: { name: string; price: string }[];
  variants: Option[];
};
export type ProductQcReviewData = {
  productId: string; vendorName: string; currency: string; live: boolean; revision: Listing; previous: Listing | null;
  checklist: { key: string; label: string }[];
  vendorSite: { url: string; source: string } | null;
  licences: Licence[];
};

type ListingField = { label: string; value: string };
const join = (values: ReadonlyArray<string | number | null | undefined>, sep = ' · ') => values
  .filter(value => value !== '' && value != null).join(sep);
const lines = (values: ReadonlyArray<string | null | undefined>) => join(values, '\n');
const date = (value: string | null) => value?.slice(0, 10);
const readable = (value: string | null | undefined) => value?.toLowerCase().replace(/_/g, ' ');
const pin = (latitude: string | number | undefined, longitude: string | number | undefined) =>
  latitude != null && longitude != null ? `${latitude}, ${longitude}` : '';
const amount = (value: string, currency: string) => money(value, currency);

function optionDetails(option: Option): ListingField[] {
  return [
    { label: 'Description', value: option.description || '' },
    { label: 'Booking rules', value: join([
      option.durationMinutes == null ? '' : option.durationMinutes + ' minutes',
      option.minPax == null && option.maxPax == null ? '' : `Guests ${option.minPax ?? '—'}–${option.maxPax ?? '—'}`,
      option.cutOffMinutes == null ? '' : 'Cutoff ' + option.cutOffMinutes + ' minutes',
    ]) },
    { label: 'Meeting and transfers', value: lines([
      join([option.venue, pin(option.latitude, option.longitude)]),
      option.pickupIncluded ? join(['Pickup included', option.pickupInput, option.pickupTimings]) : '',
      option.dropoffTimings ? 'Drop-off ' + option.dropoffTimings : '',
    ]) },
    { label: 'Included', value: lines(option.inclusions) },
    { label: 'Excluded', value: lines(option.exclusions) },
    { label: 'Suitable for', value: lines(option.suitableFor) },
    { label: 'Tickets and ages', value: lines(option.ticketTypes.map(ticket => join([
      ticket.name, ticket.ageFrom == null && ticket.ageTo == null ? '' : `${ticket.ageFrom ?? '—'}–${ticket.ageTo ?? '—'} years`,
    ]))) },
    { label: 'Schedules', value: lines(option.schedules.map(schedule => join([
      schedule.name, readable(schedule.status), join(schedule.operatingDays, ', '),
      join(schedule.slotTemplates.map(slot => join([slot.startTime, slot.endTime], '–')), ', '), schedule.timezone,
      join([date(schedule.effectiveFrom), date(schedule.effectiveTo)], ' to '),
      schedule.defaultCapacity == null ? '' : `Capacity ${schedule.defaultCapacity} ${readable(schedule.capacityUnit)}`,
    ]))) },
    { label: 'Configured rates', value: lines(option.ratePlans.map(rate => lines([
      join([rate.name, readable(rate.status), readable(rate.unitType), join([date(rate.validFrom), date(rate.validTo)], ' to ')]),
      rate.pricePeriods.length ? '' : amount(rate.basePrice, rate.currency),
      ...rate.pricePeriods.map(period => join([
        period.status === 'DRAFT' ? 'Submitted' : 'Active',
        join([date(period.effectiveFrom), date(period.effectiveTo)], ' to '), readable(period.pricingUnit),
        period.travellerPrices.length
          ? join(period.travellerPrices.map(price => `${readable(price.travellerType)} ${amount(price.amount, period.currency)}`), ', ')
          : period.supplierBaseAmount == null ? '' : amount(period.supplierBaseAmount, period.currency),
      ])),
      ...rate.cancellationRules.map(rule => join([
        `${rule.minDaysBefore}${rule.maxDaysBefore == null ? '+' : '–' + rule.maxDaysBefore} days before`,
        (rule.chargeType === 'PERCENTAGE' ? rule.chargeValue + '%' : amount(rule.chargeValue, rate.currency)) + ' cancellation charge',
      ])),
    ]))) },
  ];
}

function listingFields(listing: Listing): ListingField[] {
  return [
    { label: 'Title', value: listing.productName },
    { label: 'Category', value: join([listing.category, listing.subCategory || listing.subType]) },
    { label: 'Summary', value: listing.shortDescription || '' },
    { label: 'Description', value: listing.description },
    { label: 'Highlights', value: lines(listing.highlights) },
    { label: 'Location', value: join([listing.cityName, listing.stateName, listing.countryName]) },
    { label: 'Duration', value: join([listing.durationValue, readable(listing.durationUnit)], ' ') },
    { label: 'Languages', value: join(listing.guideLanguages || [], ', ') },
    { label: 'Included', value: lines(listing.included || []) },
    { label: 'Excluded', value: lines(listing.notIncluded || []) },
    { label: 'Meeting point', value: lines([listing.meetingPoint, listing.address, pin(listing.lat, listing.lon), readable(listing.meetingModel)]) },
    { label: 'End point', value: listing.endPoint || '' },
    { label: 'Itinerary', value: lines(listing.itineraryStops?.map(stop => join([
      stop.stopName, stop.stayDurationMinutes == null ? '' : stop.stayDurationMinutes + ' minutes', stop.ticketPolicy,
    ])) || []) },
    { label: 'Cancellation', value: readable(listing.cancellationPreset) || '' },
    { label: 'Amendment policy', value: listing.amendmentPolicy || '' },
    { label: 'Safety measures', value: lines(listing.safetyMeasures || []) },
    { label: 'Accessibility', value: lines(listing.accessibility || []) },
    { label: 'Things to carry', value: lines(listing.thingsToCarry || []) },
    { label: 'Important information', value: lines([listing.thingsToKnow, ...(listing.importantInfo || []), ...(listing.additionalInfo || [])]) },
    { label: 'Voucher', value: lines([listing.voucherInstructions, listing.voucherAcceptedAs, ...(listing.howToRedeem || [])]) },
    { label: 'Terms', value: lines(listing.terms || []) },
    { label: 'Booking questions', value: lines(listing.bookingQuestions?.map(question => join([question.label, question.required ? 'Required' : 'Optional'])) || []) },
    { label: 'Frequently asked questions', value: lines(Array.isArray(listing.faqs) ? listing.faqs.map(faq => lines([faq?.question, faq?.answer])) : []) },
    { label: 'Paid add-ons', value: lines(listing.addOns.map(addOn => join([addOn.name, addOn.price]))) },
  ];
}

function mediaLink(media: NonNullable<Listing['media']>[number]) {
  if (media.fileAssetId) return API_BASE + '/files/public/' + encodeURIComponent(media.fileAssetId) + '/content';
  if (media.externalUrl && /^https?:\/\//i.test(media.externalUrl)) return media.externalUrl;
  return undefined;
}

function listingDiff(listing: Listing) {
  const fields = listingFields(listing).map(field => ({ ...field, key: field.label }));
  for (const option of listing.variants) {
    fields.push({ key: option.variantCode, label: 'Option', value: join([option.name, readable(option.status)]) });
    for (const field of optionDetails(option)) {
      fields.push({ key: option.variantCode + '/' + field.label, label: option.name + ' · ' + field.label, value: field.value });
    }
  }
  return new Map(fields.map(field => [field.key, field]));
}

function ListingFields({ fields }: { fields: ListingField[] }) {
  return <dl className="product-qc-fields">{fields.filter(field => field.value).map(({ label, value }) => <div key={label}>
    <dt>{label}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

export function ProductQcOverview({ review }: { review: ProductQcReviewData }) {
  const { revision, previous } = review;
  if (previous) {
    const baseline = listingDiff(previous);
    const proposed = listingDiff(revision);
    const changes = [...new Set([...baseline.keys(), ...proposed.keys()])].flatMap(key => {
      const before = baseline.get(key)?.value || '';
      const value = proposed.get(key)?.value || '';
      return before === value ? [] : [{ key, label: (proposed.get(key) ?? baseline.get(key))!.label, before, value }];
    });
    for (const [kind, label] of [['IMAGE', 'Photos'], ['VIDEO', 'Videos']] as const) {
      const media = (listing: Listing) => listing.media?.filter(item => item.kind === kind)
        .map(({ id: _id, ...item }) => item) ?? [];
      const before = media(previous);
      const after = media(revision);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        changes.push({ key: kind, label, before: String(before.length),
          value: String(after.length) + (before.length === after.length ? ' · selection or details changed' : '') });
      }
    }
    return <section className="product-qc-changes">
      <h3>What changed</h3>
      {changes.length ? <dl className="product-qc-diff">{changes.map(({ key, label, before, value }) => <div key={key}>
        <dt>{label}</dt>
        <dd><span className="sr-only">Previous</span><del>{before || '—'}</del>
          <span aria-hidden="true" className="product-qc-change-arrow"> → </span>
          <span className="sr-only">Submitted</span><ins>{value || '—'}</ins></dd>
      </div>)}</dl> : <p>No changes in the listing fields reviewed here.</p>}
      {review.live && <p className="muted">The live version stays available while this edit is under review.</p>}
    </section>;
  }
  const photos = revision.media?.filter(media => media.kind === 'IMAGE').length || 0;
  const options = revision.variants.filter(option => option.status === 'ACTIVE');
  const enteredRates = options.flatMap(option => option.ratePlans)
    .filter(rate => rate.currency === review.currency && rate.status === 'ACTIVE' && !rate.pricePeriods.length)
    .map(rate => Number(rate.basePrice)).filter(price => Number.isFinite(price) && price > 0);
  return <div className="product-qc-summary">
    <ListingFields fields={[
      { label: 'Vendor', value: review.vendorName },
      { label: 'Category', value: join([revision.category, revision.subCategory || revision.subType]) || 'Not specified' },
      { label: 'Options', value: join([options.length, join(options.map(option => option.name), ', ')]) },
      { label: 'Base rate from', value: enteredRates.length ? money(Math.min(...enteredRates), review.currency) : 'See configured rates in preview' },
      { label: 'Photos', value: String(photos) },
    ]} />
  </div>;
}

export function ProductQcListing({ listing, licences, currency }: { listing: Listing; licences: Licence[]; currency: string }) {
  return <>
    {Boolean(listing.media?.length) && <div className="product-qc-images">{listing.media?.map(media => {
      const url = mediaLink(media);
      return <figure key={media.id}>
        {url && (media.kind === 'IMAGE'
          ? <img src={url} loading="lazy" referrerPolicy="no-referrer" alt={media.description || 'Submitted product photo'} />
          : <a href={url} target="_blank" rel="noopener noreferrer">Open submitted video</a>)}
        {Boolean(media.description || media.rightsStatus || media.rightsNote) && <figcaption>
          {join([media.description, readable(media.rightsStatus), media.rightsNote])}
        </figcaption>}
      </figure>;
    })}</div>}
    <ListingFields fields={listingFields(listing)} />
    <h4>Options, inventory and rates</h4>
    <p className="muted">Configured prices in {currency} and plan currencies. Compare the final customer price for the same departure.</p>
    {!listing.variants.length && <p>No options were submitted.</p>}
    {listing.variants.map(option => <details key={option.variantCode} open className="product-qc-option">
      <summary>{option.name} · {readable(option.status)}</summary>
      <ListingFields fields={optionDetails(option)} />
    </details>)}
    <h4>Vendor licences and insurance</h4>
    {licences.length ? <ListingFields fields={licences.map(licence => ({
      label: readable(licence.type) || licence.type,
      value: join([readable(licence.currentStatus), licence.expiresAt && 'Expires ' + date(licence.expiresAt)]),
    }))} /> : <p>No licence or insurance records are available for this vendor.</p>}
  </>;
}
