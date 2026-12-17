import { dateLabel } from './vendorCalendar';
import { amendmentSummary } from '../../../../activity-saas-backend/src/common/amendment-terms';
import type { RevisionForm } from './types';

export type PlanSummary = {
  id: string; code: string; name: string; duration?: number; minAge?: number; maxAge?: number;
  departures: string[]; date?: string; start?: string; cancellation?: string; amendments?: string;
  periods: { from: string; to?: string; days: string[] }[];
  prices?: {ticket: string; band?: string; net?: string; amount: string | null; mrp?: string; currency: string}[];
};

function time(value: string) {
  const hour = Number(value.slice(0,2));
  return (hour%12 || 12) + value.slice(2,5) + (hour >= 12 ? ' PM' : ' AM');
}
export function scheduleSummary(plans: PlanSummary[]) {
  const periods = plans.flatMap(p => p.periods);
  if (!periods.length) return '';
  const from = periods.map(p => p.from).sort()[0];
  const to = periods.map(p => p.to).sort().at(-1);
  return [dateLabel(from) + (to ? ' – ' + dateLabel(to) : ''), periods.every(p => p.days.length === 7) ? 'Daily' : 'Selected days'].filter(Boolean).join(' · ');
}

export function PlanComparison({plans,form,edit}: {plans: PlanSummary[]; form: RevisionForm; edit?: (id:string) => void}) {
  const policy = form.amendmentPolicy ? amendmentSummary({ mode: form.amendmentPolicy }) : '';
  return <details className="gp-compare">
    <summary>Compare rate plans ({plans.length})</summary>
    <p>Vendor view only. Prices are for one ticket on the first available departure shown for each plan.</p>
    <div className="gp-plan-list">
      {plans.map(plan => <article key={plan.id}>
        <div className="gp-line"><strong>{plan.code} · {plan.name}</strong>
          {edit && <button type="button" className="link-button" onClick={() => edit(plan.id)}>Edit {plan.code}</button>}</div>
        <p>{[plan.duration && plan.duration+' min',plan.minAge!=null && 'Ages '+plan.minAge+(plan.maxAge!=null ? '–'+plan.maxAge : '+'),plan.departures.map(time).join(', ')].filter(Boolean).join(' · ')}</p>
        {plan.date && <small>Sample · {dateLabel(plan.date)} {plan.start && time(plan.start)}</small>}
        {plan.prices?.length ? <table aria-label={plan.code+' prices'}>
          <thead><tr><th>Ticket</th><th>Net</th><th>Guest</th><th>MRP</th></tr></thead>
          <tbody>{plan.prices.map(row => {
            const amount = (value?:string|null) => value==null ? '—' : new Intl.NumberFormat('en-IN',
              {style:'currency',currency:row.currency || 'INR',minimumFractionDigits:0}).format(Number(value));
            return <tr key={row.ticket+'-'+row.band}>
              <td>{row.band && <small>{row.band === 'saarc' ? 'SAARC' : row.band}<br/></small>}{row.ticket.toLowerCase()}</td>
              <td>{amount(row.net)}</td><td>{amount(row.amount)}</td><td>{amount(row.mrp)}</td>
            </tr>;
          })}</tbody>
        </table> : <p>No upcoming price available.</p>}
        {plan.cancellation && <p>{plan.cancellation}</p>}
        <p>{plan.amendments || policy}</p>
        <strong>{plan.prices?.length && plan.prices.every(p => p.amount != null) ? 'Sample priced' : 'Check availability and rates'}</strong>
      </article>)}
    </div>
  </details>;
}
