import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading } from '../components/Ui';
import { agentKycChecks, agentStatus, money, type TravelAgent } from './admin-agent-data';
import { OverdueAgentCredit } from './AgentCreditAging';
import { bookingStatus } from './admin-booking-presentation';

type Activity = {
  ledger: { id: string; createdAt: string; entryType: string; amount: string; balanceAfter: string; paymentMethod: string;
    publicCode?: string | null; reference?: string | null }[];
  bookings: { id: string; publicCode: string | null; bookingCode: string; serviceDate: string; currency: string; amount: string; status: string }[] | null;
  canOpenWalletLedger?: boolean;
  verification?: { reviewerName: string | null;
    checks: (Record<typeof agentKycChecks[number][0], boolean | null> & { reference: string | null }) | null } | null;
};
const date = (value: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(value));
const words = (value: string) => value.toLowerCase().replaceAll('_', ' ');
const ledgerAmount = new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2, signDisplay: 'exceptZero',
});

export default function AgentDetails({ agent, busy, onClose, children }: {
  agent: TravelAgent; busy: boolean; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [activity, setActivity] = useState<Activity>();
  const [error, setError] = useState('');
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    const request = new AbortController();
    api.request<Activity>(`/admin/agents/${agent.id}/activity`, { signal: request.signal })
      .then(data => { if (!request.signal.aborted) setActivity(data); })
      .catch(err => { if (!request.signal.aborted) setError(err instanceof Error ? err.message : String(err)); });
    return () => { request.abort(); dialog?.close(); };
  }, [agent.id]);
  const profile = agent.agentCommercialProfile;
  const verification = activity?.verification;
  const checks = verification?.checks;
  return <dialog ref={ref} className="agent-detail" aria-labelledby="agent-detail-name" onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }} onClick={event => {
    if (!busy && event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) onClose();
  }}>
    <header><div><h3 id="agent-detail-name">{agent.agentProfile?.legalBusinessName || agent.name}</h3>
      <small>{[agent.publicCode, agent.agentProfile?.operatingCity, profile?.tier].filter(Boolean).join(' · ')}</small></div>
      <button type="button" className="admin-drawer-close" aria-label="Close" disabled={busy} onClick={onClose}>×</button></header>
    <Badge value={agentStatus(agent)} />
    <h4>Money</h4><dl className="booking-facts agent-money"><dt>Wallet balance</dt><dd>{money(profile?.walletBalance)}</dd>
      <dt>Credit limit / used</dt><dd>{Number(profile?.creditLimit) || Number(profile?.creditOutstanding) ? `${money(profile?.creditLimit)} / ${money(profile?.creditOutstanding)}` : 'Wallet only'}</dd>
      <dt>Credit overdue</dt><dd><OverdueAgentCredit aging={agent.creditAging} outstanding={profile?.creditOutstanding}
        includeStatement evidence={agent.creditStatementEvidence} /></dd>
      <dt>Commission</dt><dd>{profile ? `${Number(profile.commissionPercent)}%` : 'No agency terms recorded'}</dd></dl>
    {error ? <ErrorBox error={error} /> : !activity ? <Loading /> : <>
      <h4>Last wallet entries</h4>{activity.ledger.length ? activity.ledger.map(row => <div className="agent-entry" key={row.id}>
        <span>{date(row.createdAt)} · {words(row.entryType)}
          <small>{row.paymentMethod} · Balance {money(row.balanceAfter)}</small>
          {row.reference && <small>Payment reference {row.reference}</small>}
          {activity.canOpenWalletLedger ? <a className="agent-wallet-entry-link"
            href={import.meta.env.BASE_URL + 'admin/settlements?' + new URLSearchParams({ tab: 'wallets', walletAgency: agent.id, walletEntry: row.id })}>
            {row.publicCode || 'Open wallet entry'}</a> : row.publicCode && <small>{row.publicCode}</small>}
        </span><b>{ledgerAmount.format(Number(row.amount))}</b></div>) : <p>No wallet entries recorded.</p>}
      {activity.bookings && <><h4>Recent bookings</h4>{activity.bookings.length ? activity.bookings.map(row => <div className="agent-entry" key={row.id}>
        <span><a href={import.meta.env.BASE_URL + 'admin/bookings?' + new URLSearchParams({ bookingId: row.id })}>{row.publicCode || row.bookingCode}</a>
          <small>{date(row.serviceDate)} · {bookingStatus(row.status).label}</small></span><b>{money(row.amount, row.currency)}</b></div>) : <p>No bookings recorded.</p>}</>}
    </>}
    <h4>Users</h4>{agent.userSummary ? <p>{agent.userSummary.active} active of {agent.userSummary.total} · {agent.userSummary.lastLoginAt
      ? 'Last login ' + date(agent.userSummary.lastLoginAt) : 'No login recorded'}</p> : agent.users?.length ? agent.users.map(user => <div className="agent-entry" key={user.id}><span>{user.fullName || user.email}
      <small>{user.organizationRole && words(user.organizationRole)} · {user.active ? 'Active' : 'Inactive'}</small></span>
      {user.lastLoginAt && <small>Last login {date(user.lastLoginAt)}</small>}</div>) : <p>No users recorded.</p>}
    <h4>Verification</h4>
    <p>{agentStatus(agent)}{agent.agentProfile?.reviewedAt && ` · ${date(agent.agentProfile.reviewedAt)}`}
      {verification?.reviewerName && ` · ${verification.reviewerName}`}</p>
    {agent.agentProfile?.reviewReason && <p>{agent.agentProfile.reviewReason}</p>}
    {checks && <dl className="booking-facts agent-money">
      {agentKycChecks.map(([key, label]) => {
        const value = checks[key];
        return <Fragment key={key}><dt>{label}</dt><dd>{value == null ? 'Not recorded' : value ? 'Verified' : 'Unverified'}</dd></Fragment>;
      })}
      {checks.reference && <><dt>Evidence reference</dt><dd>{checks.reference}</dd></>}
    </dl>}
    {verification && !checks && <p className="muted">No KYC checks recorded.</p>}
    {children}
  </dialog>;
}
