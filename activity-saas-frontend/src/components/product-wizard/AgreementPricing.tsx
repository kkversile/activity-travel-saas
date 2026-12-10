import type { VendorAgreement } from './types';

export function showAgreement(agreement: VendorAgreement | null | undefined) {
  return agreement?.model === 'COMMISSIONABLE' && agreement.commissionPercent != null
    ? `Commission ${agreement.commissionPercent}%`
    : agreement?.model === 'NET_RATE' ? 'Net rate' : 'Agreement needs configuration';
}

const rupees = (value: number) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(value);

export function AgreementPricing({ agreement, rows, displaySummary = true }: {
  agreement?: VendorAgreement | null;
  displaySummary?: boolean;
  rows?: Array<{ name: string; amount: string; currency: string }>;
}) {
  const commission = agreement?.model === 'COMMISSIONABLE' && agreement.commissionPercent != null;
  return <section className="experience-subcard">
    {displaySummary && <><h4>Your agreement</h4>
    <p><b>{showAgreement(agreement)}</b>{commission ? ' · Enter the price the guest pays, including GST.' :
      agreement?.model === 'NET_RATE' ? ' · Enter your net rate. Voya sets what the guest pays.' : ' · Contact your account manager to configure pricing.'}</p></>}
    {!!rows?.length && !!agreement && <table className="activity-agreement-prices">
      <thead><tr><th>Ticket or unit</th><th>Guest pays</th>{commission && <th>Commission</th>}<th>You receive</th></tr></thead>
      <tbody>{rows.map(({name, amount, currency}, index) => {
        const value = Number(amount);
        const fee = commission ? Math.round(value * Number(agreement.commissionPercent) / 100) : 0;
        const format = (number: number) => (currency === 'INR' ? '₹' : currency + ' ') + rupees(number);
        return <tr key={index}><th scope="row">{name}</th><td>{commission ? format(value) : 'Set by Voya'}</td>{commission && <td>{format(fee)}</td>}<td>{format(value-fee)}</td></tr>;
      })}</tbody>
    </table>}
  </section>;
}
