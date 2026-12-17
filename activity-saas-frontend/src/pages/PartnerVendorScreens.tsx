import { useContext } from 'react';
import { VendorHelpContext, type HelpInfo } from '../vendorHelp';
import './vendor-help.css';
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


const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function cycle(payout?: HelpInfo['payout']) {
  if (!payout) return 'Payout timing depends on your agreement.';
  const cycles: Record<string, string> = { DAILY: 'daily', WEEKLY: 'weekly', FORTNIGHTLY: 'every two weeks', POST_SERVICE: 'after service', MANUAL: 'manual' };
  const day = payout.cycleMode === 'WEEKLY' && payout.weeklyDay != null ? days[payout.weeklyDay] : null;
  const delay = payout.settlementDelayDays;
  return 'Your settlement cycle is ' + (day ? 'weekly on ' + day : cycles[payout.cycleMode] || 'set in your agreement') + '.' +
    (delay ? ' A settlement delay of ' + delay + (delay === 1 ? ' day' : ' days') + ' applies.' : '');
}

export function PartnerHelpPage({ canViewAgreement, readOnly }: { canViewAgreement: boolean; readOnly: boolean }) {
  const help = useContext(VendorHelpContext);
  const name = help?.manager || 'Voya Supply team';
  const initials = name.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase();
  const contact = help?.contact;
  const available = contact?.phone || contact?.email || contact?.whatsapp;
  return <>
    <header className="partner-page-header"><div><h1>Help &amp; support</h1>
      <p>Your supply manager is your first contact for anything about listings, payouts or bookings.</p>
    </div></header>
    <div className="vendor-help">
      <PartnerSupport readOnly={readOnly} responseHours={help?.responseHours} />
      <aside className="partner-page-column">
        <Panel title="Your supply manager" className="help-manager">
          <div className="help-identity"><span className="partner-avatar" aria-hidden="true">{initials}</span>
            <div><b>{name}</b>
              {help?.teamContact && help.manager && available && <small>Via the Voya Supply team</small>}
              {contact?.hours && <small>{contact.hours}</small>}
            </div>
          </div>
          {available && contact ? <dl>
            {contact.phone && <><dt>Call</dt><dd><a href={'tel:' + contact.phone}>{contact.phone}</a></dd></>}
            {contact.whatsapp && <><dt>WhatsApp</dt><dd><a href={'https://wa.me/' + contact.whatsapp.slice(1)} target="_blank" rel="noreferrer">{contact.whatsapp}</a></dd></>}
            {contact.email && <><dt>Email</dt><dd><a href={'mailto:' + contact.email}>{contact.email}</a></dd></>}
          </dl> : <p className="muted">Raise a request here to reach the Voya Supply team. Replies appear in Your requests.</p>}
          {canViewAgreement && <a href={base + '/vendor/agreement'} className="btn small">View agreement</a>}
        </Panel>
      <Panel title="Quick answers">
        <details className="partner-help-answer"><summary>When do I get paid?</summary><p>{cycle(help?.payout)} {canViewAgreement ? <>Check the next settlement date and payout status in <a href={base + '/vendor/payouts'}>Payments</a>.</> : 'Ask your owner or accounts team for the next payment date.'}</p></details>
        <details className="partner-help-answer"><summary>How long does QC take?</summary><p>{help?.qcHours ? 'The review target is ' + help.qcHours + ' business hour' + (help.qcHours === 1 ? '. ' : 's. ') : 'Review times vary. '}Open a product marked Needs changes in <a href={base + '/vendor/products'}>Products</a> to see the reviewer’s notes.</p></details>
        <details className="partner-help-answer"><summary>Can I change prices for one day?</summary><p>Choose the product, rate plan and date in <a href={base + '/vendor/availability'}>Availability</a>. Edit the selected slot’s price or capacity. To apply peak prices to several dates, use Rates &amp; availability in the product editor.</p></details>
        <details className="partner-help-answer"><summary>A guest didn’t turn up</summary><p>After the activity starts, open the confirmed reservation in <a href={base + '/vendor/bookings'}>Bookings</a> and record a no-show when available. Check the saved cancellation policy for refund and payout terms.</p></details>
      </Panel>
      </aside>
    </div>
  </>;
}
