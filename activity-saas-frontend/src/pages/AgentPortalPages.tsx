import { SharedDatePicker } from '../components/SharedDatePicker';
import { useEffect, useState } from 'react';
import { api, type User } from '../api';
import { Badge, ErrorBox, Field, Loading, Panel, money, shortDate } from '../components/Ui';
import type { AgentBooking } from '../api';

type DashboardData = { totalBookings: number; awaitingAction: number; upcomingNext7Days: number; monthToDate: Record<string, { bookings: number; bookingValue: number; commission: number }>; recentBookings: AgentBooking[]; upcomingBookings: AgentBooking[] };
import { PaymentHistory } from './BookingPayment';
type FinanceData = { profile: { tier: string; commissionPercent: string | number; creditLimit: string | number; creditDays: number; walletBalance: string | number; creditOutstanding: string | number; markupAllowedPercent: string | number } | null; ledger: Array<{ id: string; entryType: string; paymentMethod: string; amount: string | number; balanceAfter: string | number; reference?: string | null; reason?: string | null; createdAt: string }> };
type ReportData = { totalBookings: number; byCurrency: Record<string, { bookings: number; bookingValue: number; commission: number; cancelled: number }>; byStatus: Record<string, number>; rows: Array<{ bookingCode: string; status: string; serviceDate: string; createdAt: string; customerName: string; currency: string; amount: string | number; economicsSnapshot?: { currency?: string; agentCommission?: string | number } | null; operationalSnapshot?: { productSnapshot?: any } | null }> };
type AgentProfile = { id: string; name: string; slug: string; agentProfile: {
  legalBusinessName: string; verificationStatus: string; reviewReason?: string | null; updatedAt: string; legalNameLocked?: boolean;
} | null };
type TeamMember = { id: string; email: string; fullName: string; organizationRole: string; active: boolean; lastLoginAt?: string | null };
type TeamInvitation = { id: string; email: string; role: string; status: string; expiresAt: string };
type TeamData = { members: TeamMember[]; invitations: TeamInvitation[] };
const roleOptions = ['CATALOGUE', 'OPERATIONS', 'FINANCE', 'VIEWER'];
const roleName = (value?: string | null) => (value || 'Member').replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
function productName(booking: AgentBooking) { return (booking.snapshot?.productSnapshot as any)?.productName || (booking as any).productName || 'Experience'; }
function localDateValue(date: Date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
function downloadCsv(filename: string, rows: unknown[][]) {
  const csv = rows.map((row) => row.map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
}

export function AgentDashboardPage({ user, onNavigate }: { user: User; onNavigate: (page: 'marketplace' | 'bookings') => void }) {
  const [data, setData] = useState<DashboardData | null>(null); const [error, setError] = useState('');
  useEffect(() => { api.request<DashboardData>('/agent/dashboard').then(setData).catch((e) => setError(e.message)); }, []);
  if (!data && !error) return <Loading text="Loading your Agent overview…" />;
  if (error) return <ErrorBox error={error} />;
  const month = Object.entries(data!.monthToDate);
  return <div className="agent-page-stack">
    <div className="agent-welcome"><div><span className="agent-eyebrow">Agent overview</span><h2>Welcome, {user.fullName || user.email}</h2><p>Your bookings, service dates, and account activity in one place.</p></div><button className="btn primary" onClick={() => onNavigate('marketplace')}>Find an experience</button></div>
    <div className="agent-kpis"><article><small>All bookings</small><strong>{data!.totalBookings}</strong><span>Across your workspace</span></article><article><small>Awaiting an update</small><strong>{data!.awaitingAction}</strong><span>Bookings needing follow-up</span></article><article><small>Upcoming · 7 days</small><strong>{data!.upcomingNext7Days}</strong><span>Confirmed or in progress</span></article><article><small>Booked value · this month</small><strong>{month.length ? month.map(([currency, amount]) => money(amount.bookingValue, currency)).join(' · ') : '—'}</strong><span>{month.map(([currency, amount]) => `${money(amount.commission, currency)} commission`).join(' · ') || 'No bookings this month'}</span></article></div>
    <div className="agent-dashboard-columns"><Panel title="Upcoming service dates"><AgentBookingTable rows={data!.upcomingBookings} empty="No upcoming bookings in the next seven days." onViewAll={() => onNavigate('bookings')} /></Panel><Panel title="Recently created"><AgentBookingTable rows={data!.recentBookings} empty="Bookings you create will appear here." onViewAll={() => onNavigate('bookings')} /></Panel></div>
  </div>;
}

function AgentBookingTable({ rows, empty, onViewAll }: { rows: AgentBooking[]; empty: string; onViewAll: () => void }) {
  return <><div className="agent-compact-list">{rows.map((row) => <div className="agent-compact-row" key={row.id}><div><b>{productName(row)}</b><small>{row.bookingCode} · {shortDate(row.serviceDate)}</small></div><Badge value={row.status} /></div>)}{!rows.length && <div className="agent-empty">{empty}</div>}</div><button className="link-button" onClick={onViewAll}>View all bookings →</button></>;
}

function AgentListPager({ page, size, count, onPage, onSize }: {
  page: number; size: number; count: number; onPage: (page: number) => void; onSize: (size: number) => void;
}) {
  const lastPage = Math.max(1, Math.ceil(count / size));
  return <div className="agent-pagination">
    <label>Rows per page <select value={size} onChange={(event) => onSize(Number(event.target.value))}>
      {[10, 25, 50].map((value) => <option key={value}>{value}</option>)}
    </select></label>
    <button className="btn small" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
    <span role="status">Page {page} of {lastPage} · {count} records</span>
    <button className="btn small" disabled={page >= lastPage} onClick={() => onPage(page + 1)}>Next</button>
  </div>;
}

export function AgentFinancePage() {
  const [data, setData] = useState<FinanceData | null>(null); const [error, setError] = useState('');
  const [walletPage, setWalletPage] = useState(1);
  const [walletSize, setWalletSize] = useState(10);
  const [walletQuery, setWalletQuery] = useState('');
  const [financeView, setFinanceView] = useState<'payments' | 'wallet'>('payments');
  useEffect(() => { api.request<FinanceData>('/agent/finance').then(setData).catch((e) => setError(e.message)); }, []);
  if (!data && !error) return <Loading text="Loading your account balances…" />;
  if (error) return <ErrorBox error={error} />;
  const profile = data!.profile;
  const wallet = data!.ledger.filter((row) => [row.entryType, row.paymentMethod, row.reference, row.reason]
    .some((value) => value?.toLowerCase().includes(walletQuery.trim().toLowerCase())));
  const walletStart = (walletPage - 1) * walletSize;
  return <div className="agent-page-stack"><div className="agent-section-heading"><div><h2>Payments &amp; commission</h2><p>Wallet and credit figures reflect the latest recorded account entries.</p></div></div><div className="agent-kpis agent-kpis-three"><article><small>Wallet balance</small><strong>{money(profile?.walletBalance || 0, 'INR')}</strong><span>Available account balance</span></article><article><small>Credit outstanding</small><strong>{money(profile?.creditOutstanding || 0, 'INR')}</strong><span>Credit limit {money(profile?.creditLimit || 0, 'INR')}</span></article><article><small>Commission rate</small><strong>{Number(profile?.commissionPercent || 0).toFixed(2)}%</strong><span>{profile?.tier || 'Tier not assigned'} · {profile?.creditDays || 0} credit days</span></article></div><div className="agent-result-tools" role="group" aria-label="Payments views">
    <button type="button" className="btn" aria-pressed={financeView === 'payments'} onClick={() => setFinanceView('payments')}>Payment history</button>
    <button type="button" className="btn" aria-pressed={financeView === 'wallet'} onClick={() => setFinanceView('wallet')}>Wallet activity</button>
  </div>{financeView === 'payments' ? <PaymentHistory /> : <Panel title="Wallet activity">
    <Field label="Search wallet"><input type="search" value={walletQuery} onChange={(event) => { setWalletQuery(event.target.value); setWalletPage(1); }} placeholder="Entry, method or reference" /></Field>
    <div className="agent-table-wrap"><table className="agent-table"><thead><tr><th>Date</th><th>Entry</th><th>Method</th><th>Reference</th><th>Amount</th><th>Balance after</th></tr></thead><tbody>{wallet.slice(walletStart, walletStart + walletSize).map((row) => <tr key={row.id}><td>{shortDate(row.createdAt)}</td><td>{roleName(row.entryType)}{row.reason ? <small>{row.reason}</small> : null}</td><td>{row.paymentMethod}</td><td>{row.reference || '—'}</td><td>{money(row.amount, 'INR')}</td><td>{money(row.balanceAfter, 'INR')}</td></tr>)}</tbody></table></div>{!wallet.length && <div className="agent-empty">No wallet entries match this search.</div>}
    <AgentListPager page={walletPage} size={walletSize} count={wallet.length} onPage={setWalletPage}
      onSize={(size) => { setWalletSize(size); setWalletPage(1); }} />
  </Panel>}</div>;
}

export function AgentReportsPage() {
  const now = new Date(); const [from, setFrom] = useState(localDateValue(new Date(now.getFullYear(), now.getMonth(), 1))); const [to, setTo] = useState(localDateValue(now));
  const [data, setData] = useState<ReportData | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  async function load() { setBusy(true); setError(''); setPage(1); try { const query = new URLSearchParams({ from, to }); setData(await api.request<ReportData>(`/agent/reports?${query}`)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  useEffect(() => { void load(); }, []);
  return <div className="agent-page-stack"><div className="agent-section-heading"><div><h2>Booking reports</h2><p>Workspace-scoped booking and commission totals for the selected creation period.</p></div></div><Panel><div className="agent-report-filters"><Field label="Created from"><SharedDatePicker ariaLabel="Created from" placeholder="Created from" clearable value={from} onChange={nextDate => setFrom(nextDate)} /></Field><Field label="Created to"><SharedDatePicker ariaLabel="Created to" placeholder="Created to" clearable value={to} onChange={nextDate => setTo(nextDate)} /></Field><button className="btn primary" disabled={busy} onClick={() => void load()}>{busy ? 'Loading…' : 'Apply dates'}</button>{data && <button className="btn" onClick={() => downloadCsv('agent-booking-report.csv', [['Booking', 'Customer', 'Product', 'Service date', 'Created at', 'Currency', 'Amount', 'Commission', 'Status'], ...data.rows.map((row) => [row.bookingCode, row.customerName, row.operationalSnapshot?.productSnapshot?.productName || '', row.serviceDate, row.createdAt, row.economicsSnapshot?.currency || row.currency, row.amount, row.economicsSnapshot?.agentCommission || 0, row.status])])}>Export CSV</button>}</div></Panel>{error && <ErrorBox error={error} />}{data && <><div className="agent-kpis"><article><small>Total bookings</small><strong>{data.totalBookings}</strong><span>Created in selected period</span></article>{Object.entries(data.byCurrency).map(([currency, summary]) => <article key={currency}><small>Booked value · {currency}</small><strong>{money(summary.bookingValue, currency)}</strong><span>{money(summary.commission, currency)} commission · {summary.cancelled} cancelled</span></article>)}</div><Panel title="Booking status"><div className="agent-status-breakdown">{Object.entries(data.byStatus).map(([status, count]) => <div key={status}><Badge value={status} /><strong>{count}</strong></div>)}{!Object.keys(data.byStatus).length && <div className="agent-empty">No bookings in this period.</div>}</div></Panel><Panel title="Bookings in selected period"><div className="agent-table-wrap"><table className="agent-table"><thead><tr><th>Booking</th><th>Customer</th><th>Product</th><th>Service date</th><th>Value</th><th>Status</th></tr></thead><tbody>{data.rows.slice((page - 1) * pageSize, page * pageSize).map((row) => <tr key={row.bookingCode}><td>{row.bookingCode}</td><td>{row.customerName}</td><td>{row.operationalSnapshot?.productSnapshot?.productName || '—'}</td><td>{shortDate(row.serviceDate)}</td><td>{money(row.amount, row.economicsSnapshot?.currency || row.currency)}</td><td><Badge value={row.status} /></td></tr>)}</tbody></table></div><AgentListPager page={page} size={pageSize} count={data.rows.length} onPage={setPage}
      onSize={(size) => { setPageSize(size); setPage(1); }} /></Panel></>}</div>;
}

export function AgentSettingsPage({ user, canManage }: { user: User; canManage: boolean }) {
  const [documentResponse, setDocumentResponse] = useState('');
  const [profile, setProfile] = useState<AgentProfile | null>(null); const [team, setTeam] = useState<TeamData | null>(null); const [displayName, setDisplayName] = useState(''); const [legalName, setLegalName] = useState('');
  const [inviteEmail, setInviteEmail] = useState(''); const [inviteRole, setInviteRole] = useState('VIEWER'); const [inviteLink, setInviteLink] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  async function load() { setError(''); try { const [nextProfile, nextTeam] = await Promise.all([api.request<AgentProfile>('/agent/profile'), api.request<TeamData>('/agent/team')]); setProfile(nextProfile); setDisplayName(nextProfile.name); setLegalName(nextProfile.agentProfile?.legalBusinessName || nextProfile.name); setTeam(nextTeam); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } }
  useEffect(() => { void load(); }, []);
  async function saveProfile() { setBusy(true); setError(''); setNotice(''); try { const updated = await api.request<AgentProfile>('/agent/profile', { method: 'PATCH', body: JSON.stringify({ displayName, legalBusinessName: legalName }) }); setProfile(updated); setNotice('Agent business profile saved.'); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function invite() { setBusy(true); setError(''); setNotice(''); setInviteLink(''); try { const result = await api.request<{ inviteToken: string }>('/agent/team/invitations', { method: 'POST', body: JSON.stringify({ email: inviteEmail, role: inviteRole }) }); setInviteLink(`${window.location.origin}/register?teamInvite=${encodeURIComponent(result.inviteToken)}`); setInviteEmail(''); setNotice('Invitation created. Copy the invite link and share it with the teammate.'); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function updateMember(id: string, body: Record<string, unknown>) { setBusy(true); setError(''); try { await api.request(`/agent/team/members/${id}`, { method: 'PATCH', body: JSON.stringify(body) }); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function updateInvitation(id: string, status: string) { setBusy(true); setError(''); try { await api.request(`/agent/team/invitations/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function sendDocumentResponse() {
    if (busy || profile?.agentProfile?.verificationStatus !== 'CHANGES_REQUESTED') return;
    setBusy(true); setError(''); setNotice('');
    try {
      const updated = await api.request<AgentProfile>('/agent/profile/application-response', { method: 'POST',
        body: JSON.stringify({ expectedUpdatedAt: profile.agentProfile.updatedAt, response: documentResponse.trim() }) });
      setProfile(updated);
      setDocumentResponse('');
      setNotice('Response sent to Voya for review.');
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!profile && !error) return <Loading text="Loading Agent workspace…" />;
  return <div className="agent-page-stack"><div className="agent-section-heading"><div><h2>Business profile &amp; team</h2><p>Workspace access and verification details for your travel agency.</p></div></div>{error && <ErrorBox error={error} />}{notice && <div className="alert success">{notice}</div>}{profile && <><Panel title="Agent workspace"><div className="agent-profile-grid"><Field label="Display name"><input disabled={!canManage} value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></Field><Field label="Legal business name"><input disabled={!canManage || profile.agentProfile?.legalNameLocked} value={legalName} onChange={(e) => setLegalName(e.target.value)} /></Field><div><small>Verification status</small><p><Badge value={profile.agentProfile?.verificationStatus || 'PROFILE INCOMPLETE'} /></p>{profile.agentProfile?.verificationStatus !== 'CHANGES_REQUESTED' && profile.agentProfile?.reviewReason && <p className="muted">{profile.agentProfile.reviewReason}</p>}</div><div><small>Signed-in account</small><p>{user.fullName || user.email}<br /><span className="muted">{user.email} · {roleName(user.organizationRole)}</span></p></div></div>{canManage && <button className="btn primary" disabled={busy || !displayName.trim() || !legalName.trim()} onClick={() => void saveProfile()}>Save profile</button>}</Panel>
    {profile.agentProfile?.verificationStatus === 'CHANGES_REQUESTED' && <Panel title="Documents requested">
      <p>{profile.agentProfile.reviewReason}</p>
      {canManage && <form onSubmit={event => { event.preventDefault(); void sendDocumentResponse(); }}>
        <Field label="Document response"><textarea value={documentResponse} maxLength={500} rows={3}
          onChange={event => setDocumentResponse(event.target.value)} /></Field>
        <p className="muted">Send files through the secure channel arranged with Voya. Use this field for a case reference or a brief update.</p>
        <button className="btn primary" disabled={busy || documentResponse.trim().length < 5}>Send for review</button>
      </form>}
    </Panel>}
    <Panel title="Team access"><p className="muted">Only the workspace owner can invite teammates or change their access.</p>{team && <><div className="agent-table-wrap"><table className="agent-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last sign-in</th></tr></thead><tbody>{team.members.map((member) => <tr key={member.id}><td>{member.fullName}</td><td>{member.email}</td><td>{canManage && member.id !== (user.id || user.sub) ? <select value={member.organizationRole || 'VIEWER'} disabled={busy} onChange={(e) => void updateMember(member.id, { organizationRole: e.target.value })}><option>OWNER</option>{roleOptions.map((role) => <option key={role}>{role}</option>)}</select> : roleName(member.organizationRole)}</td><td>{canManage && member.id !== (user.id || user.sub) ? <button className="btn small" disabled={busy} onClick={() => void updateMember(member.id, { active: !member.active })}>{member.active ? 'Disable' : 'Enable'}</button> : member.active ? 'Active' : 'Disabled'}</td><td>{member.lastLoginAt ? shortDate(member.lastLoginAt) : 'Never'}</td></tr>)}</tbody></table></div><div className="agent-invitations">{team.invitations.map((item) => <div key={item.id}><span><b>{item.email}</b><small>{roleName(item.role)} · {item.status} · expires {shortDate(item.expiresAt)}</small></span>{canManage && item.status === 'INVITED' && <button className="btn small" disabled={busy} onClick={() => void updateInvitation(item.id, 'DISABLED')}>Revoke</button>}</div>)}</div></>}{canManage && <div className="agent-invite-form"><Field label="Teammate email"><input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="name@agency.com" /></Field><Field label="Workspace role"><select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>{roleOptions.map((role) => <option key={role}>{role}</option>)}</select></Field><button className="btn primary" disabled={busy || !inviteEmail.includes('@')} onClick={() => void invite()}>Create invitation</button></div>}{inviteLink && <div className="agent-invite-link"><span>Invite link</span><code>{inviteLink}</code><button className="btn small" onClick={() => void navigator.clipboard?.writeText(inviteLink)}>Copy link</button></div>}</Panel></>}</div>;
}
