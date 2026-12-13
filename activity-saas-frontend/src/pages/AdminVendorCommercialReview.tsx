import { vendorCommercialDate } from '../components/VendorCommercialEffectiveDate';

type Amount = { currency: string; amount: string; bookings: number };
type Terms = { model: string | null; commissionPercent: string | null };

export type VendorCommercialReview = {
  current: Terms;
  proposed: Terms;
  period: { from: string; to: string };
  gmv: Amount[];
  canViewImpact: boolean;
  impact: (Amount & { supplierBasis: string })[] | null;
  reason: string;
  canDecide: boolean;
  superOnly: boolean;
  effectiveAt?: string | null;
};

const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
const bookingCount = (count: number) => `${count.toLocaleString('en-IN')} ${count === 1 ? 'booking' : 'bookings'}`;
const currencyAmount = (amount: string, currency: string, signed = false) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
  signDisplay: signed ? 'exceptZero' : 'auto',
}).format(Number(amount));

function term(terms: Terms) {
  if (terms.model === 'NET_RATE') return 'Net rate';
  return terms.model === 'COMMISSIONABLE' && terms.commissionPercent != null
    ? `${Number(terms.commissionPercent)}% commission` : 'Not configured';
}

export default function AdminVendorCommercialReview({ review }: { review: VendorCommercialReview }) {
  const appliesLater = review.effectiveAt && Date.parse(review.effectiveAt) > Date.now();
  return <>
    <p className="vendor-review-commercial-diff"><b>Commercial terms</b>{' '}
      <del>{term(review.current)}</del> <span aria-hidden="true">→</span>{' '}
      <ins>{term(review.proposed)}{appliesLater && review.effectiveAt && ` from ${vendorCommercialDate(review.effectiveAt)}`}</ins></p>
    <dl className="queue-review-details vendor-review-commercial-history">
      <div>
        <dt>Vendor GMV (90 days)</dt>
        <dd>{review.gmv.length ? review.gmv.map(row => <span key={row.currency}>
          <strong>{currencyAmount(row.amount, row.currency)}</strong> · {bookingCount(row.bookings)}
        </span>) : 'No bookings in this period'}</dd>
      </div>
      {review.canViewImpact && <div>
        <dt>Revenue impact (est.)</dt>
        <dd>{review.impact === null ? 'Requires two commission rates' : !review.impact.length ? 'No comparable bookings'
          : review.impact.map(row => <span key={row.currency}>
            <strong className={Number(row.amount) < 0 ? 'negative' : Number(row.amount) > 0 ? 'positive' : undefined}>
              {currencyAmount(row.amount, row.currency, true)}
            </strong> per 90 days
            <small>{currencyAmount(row.supplierBasis, row.currency)} commission basis · {bookingCount(row.bookings)}</small>
          </span>)}</dd>
      </div>}
    </dl>
    <p className="muted vendor-review-commercial-note">{date.format(new Date(review.period.from))} to {date.format(new Date(review.period.to))} UTC.
      {Boolean(review.impact?.length) && ' Estimate uses the rate difference and the pre-tax supplier basis of eligible agreement-priced bookings.'}
    </p>
    <dl className="queue-review-details">
      <div><dt>Effective</dt><dd>{appliesLater && review.effectiveAt
        ? `${vendorCommercialDate(review.effectiveAt)} at midnight India time`
        : 'On approval for vendor pricing defaults'}
        {!appliesLater && review.effectiveAt && <small>Requested date · {vendorCommercialDate(review.effectiveAt)}</small>}
      </dd></div>
      <div><dt>Reason given</dt><dd>{review.reason}</dd></div>
    </dl>
  </>;
}
