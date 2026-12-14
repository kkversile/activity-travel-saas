import { useEffect, useState } from 'react';
import { api } from '../api';
import { Panel } from '../components/Ui';
import PartnerSupport from './PartnerSupport';

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
export type VendorReview = {
  verified?: boolean; reported?: boolean; photos?: string[]; topics?: string[];
  id: string; reviewerName?: string | null; rating: number; title?: string | null; comment?: string | null;
  reviewedAt: string; vendorReply?: string | null; productName: string; source: string;
};

export { PartnerReviewsPage } from './PartnerReviewsPage';

export { PartnerAvailabilityPage } from './Availability';

export function PartnerHelpPage({ canViewAgreement, readOnly }: { canViewAgreement: boolean; readOnly: boolean }) {
  const [manager, setManager] = useState<string | null>(null);
  useEffect(() => {
    if (!canViewAgreement) return;
    let active = true;
    api.request<{ manager: string | null }>('/vendor/agreement').then(value => { if (active) setManager(value.manager); }).catch(() => undefined);
    return () => { active = false; };
  }, [canViewAgreement]);
  return <>
    <header className="partner-page-header"><div><h1>Help &amp; support</h1><p>Find your supply contact and get help with listings, payouts or bookings.</p></div></header>
    <PartnerSupport readOnly={readOnly} />
    <div className="partner-page-grid support-answers">
      <Panel title="Quick answers">
        <details className="partner-help-answer"><summary>When do I get paid?</summary><p>Check the next settlement date and payout status in <a href={base + '/vendor/payouts'}>Payments</a>.</p></details>
        <details className="partner-help-answer"><summary>Where do I see QC feedback?</summary><p>Open a product marked Needs changes in <a href={base + '/vendor/products'}>Products</a> to see the reviewer’s notes.</p></details>
        <details className="partner-help-answer"><summary>Can I change prices for one day?</summary><p>Choose the product, rate plan and date in <a href={base + '/vendor/availability'}>Availability</a>. Edit the selected slot’s price or capacity. To apply peak prices to several dates, use Rates &amp; availability in the product editor.</p></details>
        <details className="partner-help-answer"><summary>A guest didn’t turn up. What do I do?</summary><p>Open the reservation in <a href={base + '/vendor/bookings'}>Bookings</a> and record a no-show when that action is available.</p></details>
      </Panel>
      <Panel title="Your supply manager">
        <p><b>{manager || 'Voya Supply team'}</b></p>
        <p className="muted">Use the contact details provided when your business joined Voya.</p>
        {canViewAgreement && <a href={base + '/vendor/agreement'} className="btn">View agreement</a>}
      </Panel>
    </div>
  </>;
}
