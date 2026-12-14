import { creditStatementDate, money, type CreditAging } from './admin-agent-data';

export function OverdueAgentCredit({ aging, outstanding, empty = '—', includeStatement = false }: {
  aging?: CreditAging; outstanding?: string | number | null; empty?: string | null; includeStatement?: boolean;
}) {
  const overdue = Number(aging?.overdue ?? 0);
  const undated = Number(aging?.undatedBalance ?? outstanding ?? 0);
  const days = aging?.oldestDaysOverdue;
  return <>
    {overdue > 0 && <small className="agent-credit-overdue">
      {money(aging?.overdue)} overdue{days != null ? ` · ${days} ${days === 1 ? 'day' : 'days'}` : ''}
    </small>}
    {undated > 0 && <small>{money(undated)} without due dates</small>}
    {overdue === 0 && undated === 0 && empty}
    {includeStatement && aging?.statementDate && <small>Statement dated {creditStatementDate.format(new Date(aging.statementDate))}</small>}
  </>;
}
