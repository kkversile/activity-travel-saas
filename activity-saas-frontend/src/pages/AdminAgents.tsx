import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import AgentInvitation from './AdminAgentInvitation';
import PartnerSupportButton from '../components/PartnerSupportButton';
import AgentDetails from './AdminAgentDetails';
import AgentApplicationReview from './AdminAgentApplicationReview';
import AdminAgentGroups from './AdminAgentGroups';
import { Badge, ErrorBox, Loading, Panel } from '../components/Ui';
import { agentStatus, agentWalletPaymentMethods, creditAgingTotals, money, salesTotal, type AgentTier, type TravelAgent } from './admin-agent-data';
import { OverdueAgentCredit } from './AgentCreditAging';
import { workQueueHref } from './admin-work-queue-labels';

type AgencyAction = 'credit' | 'wallet' | 'commercial';
type AgencyApprovalType = 'AGENT_WALLET_CREDIT' | 'AGENT_COMMERCIAL' | 'AGENT_TIER_DEFAULTS';
type ApprovalReceipt = { id?: string; publicCode?: string };
type AgencyNotice = { message: string; receipt?: ApprovalReceipt & { type: AgencyApprovalType } };
type AgentTab = 'Active' | 'Application' | 'All';

function agentDirectoryTab(params: URLSearchParams): AgentTab {
  const tab = params.get('tab');
  if (tab === 'applications') return 'Application';
  if (tab === 'all') return 'All';
  if (tab === 'active') return 'Active';
  return params.has('q') ? 'All' : 'Active';
}

export default function AdminAgents({ canImpersonate = false, canResetPassword = false, canManage = false, canManageGroups = false }: {
  canImpersonate?: boolean; canResetPassword?: boolean; canManage?: boolean; canManageGroups?: boolean;
}) {
  const [tab, setTab] = useState(() => agentDirectoryTab(new URLSearchParams(location.search)));
  const [inviting, setInviting] = useState(false);
  const [editingTiers, setEditingTiers] = useState(false);
  const [savedTiers, setSavedTiers] = useState<AgentTier[]>([]);
  const [tierRevision, setTierRevision] = useState<string | null>(null);
  const [tierProposal, setTierProposal] = useState<ApprovalReceipt>();
  const [agents, setAgents] = useState<TravelAgent[]>([]);
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get('q') || '');
  const [tiers, setTiers] = useState<AgentTier[]>([]);
  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(location.search).get('agentId'));
  const [applicationTenantId, setApplicationTenantId] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [agencyAction, setAgencyAction] = useState<AgencyAction | null>(null);
  const [notice, setNotice] = useState<AgencyNotice>();
  const [tierReason, setTierReason] = useState('');

  async function load() {
    setLoading(true); setError('');
    try {
      const [agentRows, tierResponse] = await Promise.all([
        api.request<TravelAgent[]>('/admin/agents'), api.request<{ tiers: AgentTier[]; updatedAt: string | null }>('/admin/agents/tiers'),
      ]);
      setAgents(agentRows); setTiers(tierResponse.tiers); setSavedTiers(tierResponse.tiers);
      setTierRevision(tierResponse.updatedAt);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    function followLink() {
      const params = new URLSearchParams(location.search);
      setQ(params.get('q') || '');
      setTab(agentDirectoryTab(params));
      setSelectedId(params.get('agentId'));
    }
    window.addEventListener('popstate', followLink);
    return () => window.removeEventListener('popstate', followLink);
  }, []);

  async function saveTiers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError('');
    try {
      const request = await api.request<ApprovalReceipt>('/admin/agents/tiers', {
        method: 'PATCH', body: JSON.stringify({ tiers, reason: tierReason, baseUpdatedAt: tierRevision }),
      });
      setTiers(savedTiers);
      setEditingTiers(false);
      setTierReason('');
      setTierProposal(request);
      window.dispatchEvent(new Event('voya:approvals-changed'));
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  }

  function changeTier(index: number, changes: Partial<AgentTier>) {
    setTiers(rows => rows.map((tier, rowIndex) => index === rowIndex ? { ...tier, ...changes } : tier));
  }

  async function suspendAgent(tenantId: string) {
    const reason = window.prompt('Reason for suspending this agent?');
    if (!reason?.trim()) return;
    setActionBusy(tenantId); setError('');
    try { await api.request(`/admin/agents/${tenantId}/suspend`, { method: 'POST', body: JSON.stringify({ reason }) }); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setActionBusy(null); }
  }

  async function saveCommercial(event: FormEvent<HTMLFormElement>, agent: TravelAgent) {
    event.preventDefault();
    if (saving || resetBusy || actionBusy) return;
    const form = new FormData(event.currentTarget);
    const creditOnly = agencyAction === 'credit';
    const body = {
      creditLimit: Number(form.get('creditLimit')), creditDays: Number(form.get('creditDays')),
      reason: String(form.get('reason')).trim(),
      ...(!creditOnly && {
        tier: String(form.get('tier')), commissionPercent: Number(form.get('commissionPercent')),
        markupAllowedPercent: Number(form.get('markupAllowedPercent')),
      }),
    };
    setSaving(true); setError(''); setNotice(undefined);
    try {
      const request = await api.request<ApprovalReceipt>(`/admin/agents/${agent.id}/commercials`, { method: 'PATCH', body: JSON.stringify(body) });
      const label = creditOnly ? 'Credit limit change' : 'Commercial change';
      setNotice({
        message: `${[label, request.publicCode].filter(Boolean).join(' ')} submitted. Current terms remain active until a different Admin approves it.`,
        receipt: { ...request, type: 'AGENT_COMMERCIAL' },
      });
      setAgencyAction(null);
      window.dispatchEvent(new Event('voya:approvals-changed'));
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  }

  async function creditWallet(event: FormEvent<HTMLFormElement>, agent: TravelAgent) {
    event.preventDefault();
    if (saving || resetBusy || actionBusy) return;
    const form = new FormData(event.currentTarget);
    const body = {
      amount: Number(form.get('amount')), reason: String(form.get('reason')).trim(),
      reference: String(form.get('reference')).trim() || undefined,
      paymentMethod: String(form.get('paymentMethod')),
    };
    setSaving(true); setError(''); setNotice(undefined);
    try {
      const request = await api.request<ApprovalReceipt>(`/admin/agents/${agent.id}/wallet/credit`, { method: 'POST', body: JSON.stringify(body) });
      setNotice({
        message: `${['Wallet credit request', request.publicCode].filter(Boolean).join(' ')} submitted. A different Admin must approve it before the balance changes.`,
        receipt: { ...request, type: 'AGENT_WALLET_CREDIT' },
      });
      setAgencyAction(null);
      window.dispatchEvent(new Event('voya:approvals-changed'));
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  }

  async function resetPasswordForAgent(event: FormEvent, userId: string) {
    event.preventDefault(); setResetBusy(true); setError('');
    try { await api.request(`/admin/users/${userId}/password`, { method: 'PATCH', body: JSON.stringify({ password: resetPassword }) }); setResettingId(null); setResetPassword(''); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setResetBusy(false); }
  }

  if (loading) return <Loading />;
  const selected = agents.find((agent) => agent.id === selectedId) || null;
  const updateStatus = notice && <p role="status" className={selected ? undefined : 'alert success'}>{notice.message}
    {notice.receipt && <> <a href={workQueueHref(notice.receipt.type, notice.receipt.id)} target="_blank" rel="noopener">
      {notice.receipt.id ? 'Open approval request' : 'Open Work queue'}
    </a></>}
  </p>;
  const drawerBusy = saving || resetBusy || Boolean(actionBusy);
  const activeCount = agents.filter(agent => agentStatus(agent) === 'Active').length;
  const month = new Intl.DateTimeFormat('en-IN', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Kolkata' });
  const currentMonth = month.format(new Date());
  const hasUndatedApproval = agents.some(agent => agentStatus(agent) === 'Active' && !agent.agentProfile?.reviewedAt);
  const approvedThisMonth = agents.filter(agent => agentStatus(agent) === 'Active' && agent.agentProfile?.reviewedAt
    && month.format(new Date(agent.agentProfile.reviewedAt)) === currentMonth).length;
  const wallet = agents.reduce((sum, agent) => sum + Number(agent.agentCommercialProfile?.walletBalance ?? 0), 0);
  const credit = creditAgingTotals(agents);
  const filteredAgents = agents.filter(agent => (tab === 'All' || agentStatus(agent) === tab
    || tab === 'Application' && ['Invited', 'Documents requested'].includes(agentStatus(agent)))
    && [agent.name, agent.agentProfile?.legalBusinessName, agent.agentProfile?.operatingCity, agent.publicCode,
      ...(agent.users ?? []).map(user => user.email)].some(value => value?.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase())));
  function selectTab(next: AgentTab) {
    const url = new URL(window.location.href);
    if (next === 'Active' && !url.searchParams.has('q')) url.searchParams.delete('tab');
    else url.searchParams.set('tab', next === 'Application' ? 'applications' : next.toLowerCase());
    window.history.replaceState(window.history.state, '', url);
    setTab(next);
  }

  function selectAgent(id: string | null) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('agentId', id);
    else url.searchParams.delete('agentId');
    window.history.replaceState(window.history.state, '', url);
    setSelectedId(id);
  }
  function openAgent(agent: TravelAgent) {
    setAgencyAction(null); setResetPassword(''); setResettingId(null);
    setError(''); setNotice(undefined); selectAgent(agent.id);
  }
  return <div className="admin-travel-agents">
    {!selected && error && <ErrorBox error={error} />}
    <div className="admin-hero"><div><h2>Travel agents</h2><p className="muted">B2B partners who book on the agent portal, paying from wallet or credit.</p></div>
      <div>{canManage && <button className="btn primary" onClick={() => setInviting(true)}>+ Invite agent</button>}</div></div>
    {!selected && updateStatus}
    {inviting && <AgentInvitation onClose={tenantId => {
      setInviting(false);
      if (tenantId) {
        selectTab('Application');
        selectAgent(tenantId);
        void load();
      }
    }} />}
    <div className="agent-metrics">
      <div className="kpi-card"><span>Active agents</span><strong>{activeCount}</strong>{(!hasUndatedApproval || approvedThisMonth > 0) && <small>{hasUndatedApproval ? 'At least ' : ''}{approvedThisMonth} approved this month</small>}</div>
      <div className="kpi-card"><span>Agent GMV · 30 d</span><strong>{salesTotal(agents)}</strong></div>
      <div className="kpi-card"><span>Wallet balances</span><strong>{money(wallet)}</strong></div>
      <div className="kpi-card"><span>Credit overdue</span><strong>{credit.undatedAccounts && !credit.overdue ? 'Unknown' : money(credit.overdue)}</strong>
        {credit.overdueAccounts > 0 && <small>{credit.overdueAccounts} {credit.overdueAccounts === 1 ? 'agency' : 'agencies'}</small>}
        {credit.undatedAccounts > 0 && <small>Due dates unavailable for balances at {credit.undatedAccounts} {credit.undatedAccounts === 1 ? 'agency' : 'agencies'}.</small>}</div>
    </div>
    <div className="agent-list-tools"><div className="admin-underlined-tabs" role="group" aria-label="Agency status">{(['Active', 'Application', 'All'] as const).map(key =>
      <button type="button" key={key} aria-pressed={key === tab} onClick={() => selectTab(key)}>{key === 'Application' ? 'Applications' : key}</button>)}</div>
    <label className="agent-search"><input aria-label="Search travel agents" placeholder="Search by agency, city, public code or email" value={q} onChange={event => setQ(event.target.value)} /></label></div>
    <Panel className="agent-directory"><div className="table-wrap"><table><thead><tr>
      <th scope="col">Agency</th><th scope="col">Tier</th><th scope="col" className="num">Commission</th><th scope="col" className="num">Wallet</th>
      <th scope="col" className="num">Credit used</th><th scope="col" className="num">GMV 30 d</th><th scope="col">Status</th>
    </tr></thead>
      <tbody>{filteredAgents.map(agent => {
        const profile = agent.agentCommercialProfile;
        return <tr key={agent.id} onClick={event => {
          if (!(event.target as HTMLElement).closest('button, a') && !window.getSelection()?.toString()) openAgent(agent);
        }}><td><button type="button" className="agent-link" onClick={() => openAgent(agent)}>{agent.agentProfile?.legalBusinessName || agent.name}</button>
          <small>{[agent.publicCode, agent.agentProfile?.operatingCity].filter(Boolean).join(' · ')}</small></td>
          <td>{profile?.tier || 'Unassigned'}</td><td className="num">{profile ? `${Number(profile.commissionPercent)}%` : '—'}</td><td className="num">{money(profile?.walletBalance)}</td>
          <td className="num">{Number(profile?.creditLimit) || Number(profile?.creditOutstanding) ? `${money(profile?.creditOutstanding)} / ${money(profile?.creditLimit)}` : '—'}
            <OverdueAgentCredit aging={agent.creditAging} outstanding={profile?.creditOutstanding} empty={null} />
          </td>
          <td className="num">{salesTotal([agent])}</td><td><Badge value={agentStatus(agent)} /></td></tr>;
      })}</tbody></table>{!filteredAgents.length && <div className="empty">No travel agents match these filters.</div>}</div></Panel>
    <Panel title="Tiers" action={canManage && <button className="btn small" disabled={saving} onClick={() => { setEditingTiers(!editingTiers); setTiers(savedTiers); setTierReason(''); }}>
      {editingTiers ? 'Cancel edit' : 'Edit (needs approval)'}</button>}>
      {tierProposal && <p role="status">{['Tier defaults', tierProposal.publicCode].filter(Boolean).join(' ')} submitted for independent approval.{' '}
        <a href={workQueueHref('AGENT_TIER_DEFAULTS', tierProposal.id)} target="_blank" rel="noopener">
          {tierProposal.id ? 'Open tier approval request' : 'Open Work queue'}
        </a></p>}
      {editingTiers ? <form onSubmit={event => void saveTiers(event)}>
        <div className="table-wrap"><table><thead><tr><th>Tier</th><th>Yearly GMV</th><th className="right">Commission %</th><th className="right">Credit limit</th><th className="right">Credit days</th></tr></thead>
          <tbody>{tiers.map((tier, index) => <tr key={tier.name}>
            <td><strong>{tier.name}</strong></td>
            <td><input aria-label={`${tier.name} yearly GMV band`} maxLength={100} disabled={saving}
              value={tier.threshold} onChange={event => changeTier(index, { threshold: event.target.value })} /></td>
            <td className="right"><input className="admin-inline-input" aria-label={`${tier.name} commission percent`} type="number" min="0" max="100" step="0.01" disabled={saving}
              value={tier.commissionPercent} onChange={event => changeTier(index, { commissionPercent: Number(event.target.value) })} /></td>
            <td className="right"><input className="admin-inline-input" aria-label={`${tier.name} credit limit`} type="number" min="0" step="0.01" disabled={saving}
              value={tier.creditLimit} onChange={event => changeTier(index, { creditLimit: Number(event.target.value) })} /></td>
            <td className="right"><input className="admin-inline-input" aria-label={`${tier.name} credit days`} type="number" min="0" disabled={saving}
              value={tier.creditDays} onChange={event => changeTier(index, { creditDays: Number(event.target.value) })} /></td>
          </tr>)}</tbody>
        </table></div>
        <label className="field"><span>Reason for changing the tier defaults</span><input required minLength={5} maxLength={500} disabled={saving} value={tierReason} onChange={event => setTierReason(event.target.value)} /></label>
        <button className="btn primary" disabled={saving || tierReason.trim().length < 5}>{saving ? 'Submitting…' : 'Submit for approval'}</button>
      </form> : <div className="table-wrap"><table><thead><tr><th>Tier</th><th>Yearly GMV</th><th>Commission</th><th>Credit limit</th><th>Credit days</th></tr></thead>
        <tbody>{savedTiers.map(tier => <tr key={tier.name}><td><b>{tier.name}</b></td><td>{tier.threshold}</td><td>{tier.commissionPercent}%</td><td>{money(tier.creditLimit)}</td><td>{tier.creditDays}</td></tr>)}</tbody></table></div>}
      {canManageGroups && <AdminAgentGroups agents={agents} />}
    </Panel>
    {selected && <AgentDetails key={selected.id} agent={selected} busy={drawerBusy} onClose={() => selectAgent(null)}>
      {error && <ErrorBox error={error} />}{updateStatus}
      {selected.awaitingOwner && <p>The application enters Work queue when the agency owner accepts the invitation.</p>}
      {canManage && !selected.awaitingOwner && selected.agentProfile?.verificationStatus && <button type="button" className="btn small"
        onClick={() => setApplicationTenantId(selected.id)}>
        {['PENDING', 'CHANGES_REQUESTED'].includes(selected.agentProfile.verificationStatus) ? 'Review application' : 'View application review'}
      </button>}
      <div className="status-actions agency-drawer-actions">
        {canImpersonate && Boolean(selected.userSummary?.active || selected.users?.some(user => user.active)) &&
          <PartnerSupportButton tenantId={selected.id} name={selected.agentProfile?.legalBusinessName || selected.name} kind="agent" />}
        {canManage && <>{([
          ['wallet', 'Add wallet credit'], ['credit', 'Change credit limit'], ['commercial', 'Edit commercial terms'],
        ] as const).map(([action, label]) => <button key={action} type="button" className="btn" disabled={drawerBusy}
          aria-expanded={agencyAction === action} onClick={() => {
            setError(''); setNotice(undefined); setAgencyAction(current => current === action ? null : action);
          }}>{label}</button>)}</>}
      </div>
      {canManage && agencyAction === 'wallet' && <form className="agency-action-form" aria-label="Add wallet credit" onSubmit={event => void creditWallet(event, selected)}>
        <p>A different Admin must approve the request before the wallet balance changes.</p>
        <fieldset disabled={drawerBusy}>
          <label className="field"><span>Manual wallet credit (₹)</span><input required name="amount" min="0.01" step="0.01" type="number" /></label>
          <div className="field"><label htmlFor="agent-wallet-payment-method">Payment method</label>
            <select id="agent-wallet-payment-method" name="paymentMethod" defaultValue="MANUAL">
              {agentWalletPaymentMethods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <label className="field"><span>Reason</span><input required name="reason" /></label>
          <label className="field"><span>Reference</span><input name="reference" placeholder="UTR / approval" /></label>
          <button className="btn primary">{saving ? 'Submitting…' : 'Request credit approval'}</button>
        </fieldset>
      </form>}
      {canManage && (agencyAction === 'commercial' || agencyAction === 'credit') &&
        <form key={agencyAction} className="agency-action-form" aria-label={agencyAction === 'credit' ? 'Change credit limit' : 'Edit commercial terms'}
          onSubmit={event => void saveCommercial(event, selected)}>
          <p>Current terms stay in force until a different Admin approves the change in the Work queue.</p>
          <fieldset className="form-grid two" disabled={drawerBusy}>
            {agencyAction === 'commercial' && <>
              <label className="field"><span>Tier</span><select name="tier" defaultValue={selected.agentCommercialProfile?.tier || 'Silver'}>
                {tiers.map(tier => <option key={tier.name}>{tier.name}</option>)}
              </select></label>
              <label className="field"><span>Commission %</span><input required name="commissionPercent" type="number" min="0" max="100" step="0.01"
                defaultValue={Number(selected.agentCommercialProfile?.commissionPercent ?? 0)} /></label>
              <label className="field"><span>Markup allowed %</span><input required name="markupAllowedPercent" type="number" min="0" max="100" step="0.01"
                defaultValue={Number(selected.agentCommercialProfile?.markupAllowedPercent ?? 0)} /></label>
            </>}
            <label className="field"><span>Credit limit (₹)</span><input required name="creditLimit" type="number" min="0" step="0.01"
              defaultValue={Number(selected.agentCommercialProfile?.creditLimit ?? 0)} /></label>
            <label className="field"><span>Credit days</span><input required name="creditDays" type="number" min="0" step="1"
              defaultValue={selected.agentCommercialProfile?.creditDays ?? 0} /></label>
            <label className="field"><span>Reason for change</span><input name="reason" required minLength={5} maxLength={500} /></label>
            <div className="status-actions">
              <button className="btn primary">{saving ? 'Submitting…' : 'Submit for approval'}</button>
              {agencyAction === 'commercial' && selected.agentProfile?.verificationStatus === 'APPROVED' &&
                <button type="button" className="btn" disabled={actionBusy === selected.id} onClick={() => void suspendAgent(selected.id)}>Suspend</button>}
            </div>
          </fieldset>
        </form>}
      <div className="status-actions">
        {canResetPassword && selected.users?.some(user => user.active && user.id) && <button type="button" className="btn small" disabled={drawerBusy} onClick={() => {
          const id = selected.users?.find(user => user.active && user.id)?.id || null;
          setResettingId(resettingId === id ? null : id); setResetPassword('');
        }}>Reset password</button>}</div>{canResetPassword && resettingId && selected.users?.find(user => user.active && user.id)?.id === resettingId && <form className="form-grid three" onSubmit={(event) => void resetPasswordForAgent(event, resettingId)}><label className="field"><span>New password</span><input required minLength={8} type="password" value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} /></label><button className="btn primary" disabled={resetBusy}>{resetBusy ? 'Saving…' : 'Set new password'}</button></form>}</AgentDetails>}
    {applicationTenantId && <AgentApplicationReview key={applicationTenantId} tenantId={applicationTenantId}
      onClose={() => setApplicationTenantId(undefined)} onDecided={message => {
        setApplicationTenantId(undefined);
        selectAgent(null);
        setNotice({ message });
        window.dispatchEvent(new Event('voya:approvals-changed'));
        void load();
      }} />}
  </div>;
}
