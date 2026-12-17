export const visitorBands = ['indian', 'foreign', 'saarc'] as const;
export type VisitorBand = typeof visitorBands[number];
export type VisitorRow = {
  travellerType: string;
  indian: string;
  foreign: string;
  saarc?: string;
  categoryMrp?: Partial<Record<VisitorBand, string>>;
};

export function selectedBands(row?: VisitorRow): VisitorBand[] {
  return visitorBands.filter(key => row?.categoryMrp && Object.hasOwn(row.categoryMrp, key));
}

export type VisitorIssue = {
  variantId: string; code: string; name: string; planId: string; from: string;
  band?: VisitorBand; ticket?: string; field: 'amount' | 'mrp' | 'bands';
  message: string;
};

export function visitorCorrections(rows: VisitorRow[] | undefined, tickets: Array<{ travellerType: string; amount: unknown }>, caps?: Record<string, string>) {
  const selected = selectedBands(rows?.[0]);
  const issues: Pick<VisitorIssue,'band' | 'ticket' | 'field' | 'message'>[] = [];
  if (!selected.length || !tickets.length) return [{ field: 'bands' as const, message: 'Review visitor categories and complete all ticket prices.' }];
  for (const { travellerType: ticket, amount } of tickets) {
    const row = rows?.find(item => item.travellerType === ticket);
    for (const band of selected) {
      const price = row?.[band], cap = row?.categoryMrp?.[band];
      const base = band === selected[0];
      if (typeof price !== 'string' || !/^\d{1,9}(?:\.0{1,2})?$/.test(price) || Number(price) < (ticket === 'INFANT' ? 0 : 1)
        || (base && Number(amount) !== Number(price)))
        issues.push({ band, ticket, field: 'amount', message: 'Check the ticket rate.' });
      if (typeof cap !== 'string' || !/^\d{1,9}(?:\.\d{1,2})?$/.test(cap) || Number(cap) < Number(price)
        || (base && Number(caps?.[ticket]) !== Number(cap)))
        issues.push({ band, ticket, field: 'mrp', message: 'Enter an MRP at least as high as the ticket rate.' });
    }
  }
  if (!issues.length && visitorRateIssue(rows, tickets, caps))
    issues.push({ field: 'bands', message: 'Use the same visitor categories for every ticket.' });
  return issues;
}

// The first enabled category supplies the ordinary quote and calendar base.
// Legacy versions have no categoryMrp and continue to use their shared ceiling.
export function visitorRateIssue(rows: VisitorRow[] | undefined, tickets: Array<{ travellerType: string; amount: unknown }>, caps?: Record<string, string>) {
  const selected = selectedBands(rows?.[0]);
  if (!rows?.length || !selected.length || rows.length !== tickets.length || !tickets.length)
    return 'Complete the selected visitor prices and MRPs for every ticket.';
  for (const ticket of tickets) {
    const row = rows.find(r => r.travellerType === ticket.travellerType);
    if (!row?.categoryMrp || Object.keys(row.categoryMrp).length !== selected.length)
      return 'Use the same visitor categories for every enabled ticket.';
    for (const key of selected) {
      const price = row[key], cap = row.categoryMrp[key];
      if (typeof price !== 'string' || !/^\d{1,9}(?:\.0{1,2})?$/.test(price) ||
          Number(price) < (ticket.travellerType === 'INFANT' ? 0 : 1) ||
          typeof cap !== 'string' || !/^\d{1,9}(?:\.\d{1,2})?$/.test(cap) || Number(cap) < Number(price))
        return 'Check the ' + key.toUpperCase() + ' rate and MRP for ' + ticket.travellerType + '.';
    }
    if (Number(ticket.amount) !== Number(row[selected[0]]) || Number(caps?.[ticket.travellerType]) !== Number(row.categoryMrp[selected[0]]))
      return 'The standard price and MRP must match the first selected visitor category.';
  }
}
