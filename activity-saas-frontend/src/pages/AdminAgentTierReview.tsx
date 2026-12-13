import { money, type AgentTier } from './admin-agent-data';

export type AgentTierReview = { current: AgentTier[]; proposed: AgentTier[] };

const termFields = [
  ['threshold', 'Yearly GMV'], ['commissionPercent', 'Commission'],
  ['creditLimit', 'Credit limit'], ['creditDays', 'Credit days'],
] as const;
type Term = typeof termFields[number][0];

function displayTerm(tier: AgentTier | undefined, term: Term) {
  if (!tier) return '—';
  if (term === 'creditLimit') return money(tier.creditLimit);
  if (term === 'commissionPercent') return `${tier.commissionPercent}%`;
  return tier[term] || (term === 'creditDays' ? 0 : '—');
}

export default function AdminAgentTierReview({ review }: { review: AgentTierReview }) {
  const current = new Map(review.current.map(tier => [tier.name, tier]));
  const proposed = new Map(review.proposed.map(tier => [tier.name, tier]));
  const changes = [...new Set([...current.keys(), ...proposed.keys()])].flatMap(name => {
    const before = current.get(name);
    const after = proposed.get(name);
    return termFields.filter(([term]) => before?.[term] !== after?.[term]).map(([term, label]) => ({
      name, term, label, before: displayTerm(before, term), after: displayTerm(after, term),
    }));
  });

  return <>
    <p className="muted">New agency applications use the approved tier defaults.</p>
    {changes.length ? <table className="agent-tier-review" aria-label="Proposed tier changes">
      <thead><tr><th scope="col">Tier and term</th><th scope="col">Current</th><th scope="col">Proposed</th></tr></thead>
      <tbody>{changes.map(change => <tr key={JSON.stringify([change.name, change.term])}>
        <th scope="row">{change.name}<small>{change.label}</small></th><td>{change.before}</td><td><strong>{change.after}</strong></td>
      </tr>)}</tbody>
    </table> : <p className="muted">The proposal matches the approved defaults.</p>}
  </>;
}
