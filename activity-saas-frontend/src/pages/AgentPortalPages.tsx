import { SharedDatePicker } from '../components/SharedDatePicker';
import { useEffect, useRef, useState } from 'react';
import { api, type AgentBooking, type User } from '../api';
import { Badge, ErrorBox, Field, Loading, Panel, bookingVisitLabel, money, shortDate } from '../components/Ui';
import { PaymentHistory } from './BookingPayment';
import { AgentQueue, AgentQueueDetail, AgentQueuePager } from './AgentQueue';
import { useAgentDateRangeValidation } from './agent-date-range';
import { AgentBookingPayment, bookingLeadTraveller, bookingPartySize, useAgentBookingReference } from './agent-booking-records';

type DashboardData = { totalBookings: number; awaitingAction: number; upcomingNext7Days: number; monthToDate: Record<string, { bookings: number; bookingValue: number; commission: number }>; recentBookings: AgentBooking[]; upcomingBookings: AgentBooking[] };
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

type LedgerRow = FinanceData['ledger'][number];
type ReportRow = ReportData['rows'][number];
const emptyQueueFilters = { query: '', status: '', from: '', to: '' };
const labelDate = (value?: string) => value ? shortDate(value) : '—';
const reportProduct = (row: ReportRow) => row.operationalSnapshot?.productSnapshot?.productName || '—';
const reportCurrency = (row: ReportRow) => row.economicsSnapshot?.currency || row.currency;
const reportBookingPageSize = 100;
type ReportTravellerLookup = { bookings: ReadonlyMap<string, AgentBooking>; incomplete: boolean };

function matchingReportText(row: ReportRow, keyword: string) {
  return [row.bookingCode, reportProduct(row), row.customerName]
    .some(value => value?.toLowerCase().includes(keyword));
}

async function lookupReportTravellers(rows: ReportRow[], status: string, signal: AbortSignal): Promise<ReportTravellerLookup> {
  const pendingCodes = new Set(rows.map(row => row.bookingCode));
  const bookings = new Map<string, AgentBooking>();
  if (!pendingCodes.size) return { bookings, incomplete: false };

  // Reports filter by creation date, while the booking list filters by service date.
  const serviceDates = rows.map(row => row.serviceDate?.slice(0, 10)).filter(Boolean).sort();
  const query = new URLSearchParams({ limit: String(reportBookingPageSize) });
  if (status) query.set('status', status);
  if (serviceDates.length === rows.length) {
    query.set('from', serviceDates[0]);
    query.set('to', serviceDates.at(-1)!);
  }

  try {
    for (let page = 1; pendingCodes.size; page += 1) {
      query.set('page', String(page));
      const records = await api.request<AgentBooking[]>('/agent/bookings?' + query, { signal });
      if (signal.aborted) break;
      for (const booking of records) {
        if (pendingCodes.delete(booking.bookingCode)) bookings.set(booking.bookingCode, booking);
      }
      if (records.length < reportBookingPageSize) break;
    }
  } catch (cause) {
    if (signal.aborted) throw cause;
    // Keep directly matching report rows and anything already verified.
  }
  return { bookings, incomplete: pendingCodes.size > 0 };
}

export function AgentFinancePage({ active = true }: { active?: boolean } = {}) {
  const [data, setData] = useState<FinanceData | null>(null);
  const [error, setError] = useState('');
  const [walletPage, setWalletPage] = useState(1);
  const [walletSize, setWalletSize] = useState(10);
  const [draft, setDraft] = useState(emptyQueueFilters);
  const [filters, setFilters] = useState(emptyQueueFilters);
  const [selection, setSelection] = useState<LedgerRow | null>(null);
  const [financeView, setFinanceView] = useState<'payments' | 'wallet'>('payments');
  const walletDateRange = useAgentDateRangeValidation(draft);
  const walletHeading = useRef<HTMLHeadingElement>(null);
  const walletSearch = useRef<HTMLInputElement>(null);
  const [commission, setCommission] = useState<DashboardData['monthToDate'] | null>(null);
  const ledgerBookingCode = selection?.reference?.trim();
  const ledgerBooking = useAgentBookingReference(ledgerBookingCode && /^(AG|VY|WB)-[A-Z0-9-]+$/i.test(ledgerBookingCode)
    ? ledgerBookingCode : undefined);
  useEffect(() => { if (!active || financeView !== 'wallet') setSelection(null); }, [active, financeView]);
  useEffect(() => {
    const controller = new AbortController();
    void api.request<FinanceData>('/agent/finance', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    });
    void api.request<DashboardData>('/agent/dashboard', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setCommission(result.monthToDate);
    }).catch(() => { /* The balance and transaction history remain available. */ });
    return () => controller.abort();
  }, []);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading text="Loading your account balances…" />;

  const profile = data.profile;
  const entryTypes = [...new Set(data.ledger.map(row => row.entryType))];
  const term = filters.query.trim().toLowerCase();
  const wallet = data.ledger.filter(row => {
    const date = row.createdAt.slice(0, 10);
    return (!filters.status || row.entryType === filters.status)
      && (!filters.from || date >= filters.from) && (!filters.to || date <= filters.to)
      && (!term || [row.entryType, row.paymentMethod, row.reference, row.reason]
        .some(value => value?.replaceAll('_', ' ').toLowerCase().includes(term)));
  });
  const walletStart = (walletPage - 1) * walletSize;
  const commissionAmounts = Object.entries(commission ?? {});
  const walletDate = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

  return <div className="agent-page-stack">
    <div className="agent-section-heading"><div><h2>Payments &amp; commission</h2><p>Wallet and credit figures reflect the latest recorded account entries.</p></div></div>
    <div className="agent-kpis">
      <article><small>Wallet balance</small><strong>{money(profile?.walletBalance || 0, 'INR')}</strong><span>Available account balance</span></article>
      <article><small>Credit outstanding</small><strong>{money(profile?.creditOutstanding || 0, 'INR')}</strong><span>Credit limit {money(profile?.creditLimit || 0, 'INR')}</span></article>
      <article><small>Commission rate</small><strong>{Number(profile?.commissionPercent || 0).toFixed(2)}%</strong><span>{profile?.tier || 'Tier not assigned'} · {profile?.creditDays || 0} credit days</span></article>
      <article><small>Booked commission · this month</small><strong>{commissionAmounts.length
        ? commissionAmounts.map(([currency, amount]) => money(amount.commission, currency)).join(' · ') : '—'}</strong>
        <span>Recorded booking commission, before settlement</span></article>
    </div>
    <div className="agent-result-tools" role="group" aria-label="Payments views">
      <button type="button" className="btn" aria-pressed={financeView === 'payments'} onClick={() => setFinanceView('payments')}>Payment history</button>
      <button type="button" className="btn" aria-pressed={financeView === 'wallet'} onClick={() => setFinanceView('wallet')}>Wallet activity</button>
    </div>
    <div hidden={financeView !== 'payments'}>
      <PaymentHistory active={active && financeView === 'payments'} />
    </div>
    {financeView === 'wallet' && <Panel title="Wallet activity">
      <p className="agent-history-scope">Shows up to 100 recent wallet entries. Date filters use UTC.</p>
      <form ref={walletDateRange.formRef} className="agent-queue-filters" onSubmit={event => {
        event.preventDefault();
        if (!walletDateRange.validate()) return;
        setFilters(draft);
        setWalletPage(1);
      }}>
        <Field label="Search wallet"><input ref={walletSearch} type="search" value={draft.query}
          onChange={event => setDraft({ ...draft, query: event.target.value })} placeholder="Reference or keyword" /></Field>
        <Field label="Entry type"><select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value })}>
          <option value="">All entries</option>{entryTypes.map(type => <option key={type} value={type}>{roleName(type)}</option>)}
        </select></Field>
        <Field label="Transaction date from"><input type="date" value={draft.from}
          onChange={event => setDraft({ ...draft, from: event.target.value })} /></Field>
        <Field label="Transaction date to" error={walletDateRange.endDateError}><input type="date" value={draft.to}
          onChange={event => setDraft({ ...draft, to: event.target.value })} /></Field>
        <div className="agent-queue-actions">
          <button type="submit" className="btn primary">Apply filters</button>
          <button type="button" className="btn" onClick={() => {
            walletDateRange.reset();
            setDraft(emptyQueueFilters); setFilters(emptyQueueFilters); setWalletPage(1);
            walletSearch.current?.focus();
          }}>Clear</button>
        </div>
      </form>
      <h3 ref={walletHeading} tabIndex={-1}>Wallet entries</h3>
      <AgentQueue name="Wallet entries" rows={wallet.slice(walletStart, walletStart + walletSize)} rowKey={row => row.id} columns={[
        { label: 'Reference', render: row => <span className="agent-mono">{row.reference || '—'}</span> },
        { label: 'Date', render: row => walletDate.format(new Date(row.createdAt)) },
        { label: 'Entry', render: row => <>{roleName(row.entryType)}{row.reason && <small>{row.reason}</small>}</> },
        { label: 'Method', render: row => row.paymentMethod ? roleName(row.paymentMethod) : '—' },
        { label: 'Amount', render: row => money(row.amount, 'INR') },
        { label: 'Balance after', render: row => money(row.balanceAfter, 'INR') },
        { label: 'Actions', render: row => <button type="button" className="btn small" onClick={() => setSelection(row)}>View details</button> },
      ]} />
      {!wallet.length && <p className="agent-empty">No wallet entries match these filters.</p>}
      <AgentQueuePager page={walletPage} size={walletSize} count={wallet.length} onPage={setWalletPage} resultsHeading={walletHeading}
        onSize={size => { setWalletSize(size); setWalletPage(1); }} />
      {active && selection && <AgentQueueDetail title={selection.reference || 'Wallet entry'} onClose={() => setSelection(null)} fields={[
        ['Entry type', roleName(selection.entryType)], ['Date', walletDate.format(new Date(selection.createdAt)) + ' UTC'],
        ['Method', selection.paymentMethod ? roleName(selection.paymentMethod) : '—'],
        ['Amount', money(selection.amount, 'INR')], ['Balance after', money(selection.balanceAfter, 'INR')],
        ['Reason', selection.reason || '—'],
        ...(ledgerBooking?.booking ? [
          ['Booking', ledgerBooking.booking.publicCode || ledgerBooking.booking.bookingCode],
          ['Activity', productName(ledgerBooking.booking)],
        ] as [string, string][] : []),
      ]} />}
    </Panel>}
  </div>;
}

export function AgentReportsPage({ active = true }: { active?: boolean } = {}) {
  const [draft, setDraft] = useState(emptyQueueFilters);
  const [filters, setFilters] = useState(emptyQueueFilters);
  const [data, setData] = useState<ReportData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [replayAnimation, setReplayAnimation] = useState(false);
  const [selection, setSelection] = useState<ReportRow | null>(null);
  const [travellerLookup, setTravellerLookup] = useState<ReportTravellerLookup>();
  const [recordLookup, setRecordLookup] = useState<{ range: string; bookings: ReadonlyMap<string, AgentBooking> }>();
  const selectedBooking = useAgentBookingReference(selection?.bookingCode);
  const request = useRef<AbortController>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const dateRange = useAgentDateRangeValidation(draft);
  useEffect(() => { if (!active) setSelection(null); }, [active]);

  async function load(next = draft, replayRows = false) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const query = new URLSearchParams();
      if (next.from) query.set('from', next.from);
      if (next.to) query.set('to', next.to);
      const result = await api.request<ReportData>(query.size ? '/agent/reports?' + query : '/agent/reports',
        { signal: controller.signal });
      if (controller.signal.aborted) return;
      const term = next.query.trim().toLowerCase();
      const travellers = term ? await lookupReportTravellers(result.rows.filter(row =>
        (!next.status || row.status === next.status) && !matchingReportText(row, term)), next.status, controller.signal) : undefined;
      if (controller.signal.aborted) return;
      setData(result);
      setFilters(next);
      setTravellerLookup(travellers);
      setPage(1);
      if (replayRows) setReplayAnimation(previous => !previous);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, []);

  const keyword = filters.query.trim().toLowerCase();
  const statusOptions = [...new Set([...Object.keys(data?.byStatus ?? {}), draft.status])].filter(Boolean);
  const rows = (data?.rows || []).filter(row => {
    if (filters.status && row.status !== filters.status) return false;
    if (!keyword || matchingReportText(row, keyword)) return true;
    const booking = travellerLookup?.bookings.get(row.bookingCode);
    return [booking?.publicCode, ...(booking?.travellers ?? []).map(guest => guest.fullName)]
      .some(value => typeof value === 'string' && value.toLowerCase().includes(keyword));
  });
  const visibleRows = rows.slice((page - 1) * pageSize, page * pageSize);
  const visibleDates = visibleRows.filter(row => !travellerLookup?.bookings.has(row.bookingCode))
    .map(row => row.serviceDate?.slice(0, 10)).filter(Boolean).sort();
  const visibleRange = visibleDates.length
    ? new URLSearchParams({ from: visibleDates[0], to: visibleDates.at(-1)!, limit: '100' }).toString()
    : '';
  const recordDetails = recordLookup?.range === visibleRange ? recordLookup.bookings : undefined;
  const reportBooking = (bookingCode: string) => travellerLookup?.bookings.get(bookingCode) ?? recordDetails?.get(bookingCode);
  useEffect(() => {
    if (!visibleRange) return;
    const controller = new AbortController();
    // The report is compact. Enrich the visible page with one scoped request,
    // and fetch the exact reference when opening a record outside the result.
    void api.request<AgentBooking[]>('/agent/bookings?' + visibleRange, { signal: controller.signal })
      .then(bookings => {
        if (!controller.signal.aborted) {
          setRecordLookup({ range: visibleRange, bookings: new Map(bookings.map(booking => [booking.bookingCode, booking])) });
        }
      })
      .catch(() => { /* Keep the report available without optional record fields. */ });
    return () => controller.abort();
  }, [visibleRange]);
  const selectionRecord = selectedBooking?.booking ?? (selection ? reportBooking(selection.bookingCode) : undefined);
  const filtered = Boolean(filters.status || keyword);
  const summary = filtered ? rows.reduce<Pick<ReportData, 'byCurrency' | 'byStatus'>>((totals, row) => {
    const currency = reportCurrency(row);
    const bucket = totals.byCurrency[currency] ??= { bookings: 0, bookingValue: 0, commission: 0, cancelled: 0 };
    bucket.bookings += 1;
    bucket.bookingValue += Number(row.amount);
    bucket.commission += Number(row.economicsSnapshot?.agentCommission ?? 0);
    if (row.status === 'CANCELLED') bucket.cancelled += 1;
    totals.byStatus[row.status] = (totals.byStatus[row.status] ?? 0) + 1;
    return totals;
  }, { byCurrency: {}, byStatus: {} }) : data;
  const { byCurrency, byStatus } = summary ?? { byCurrency: {}, byStatus: {} };

  return <div className="agent-page-stack">
    <div className="agent-section-heading"><div><h2>Booking reports</h2><p>Workspace booking and commission totals for the selected creation period.</p></div></div>
    <Panel><form ref={dateRange.formRef} className="agent-queue-filters" onSubmit={event => {
      event.preventDefault();
      if (dateRange.validate()) void load(draft, true);
    }}>
      <Field label="Search booking, activity or traveller"><input ref={searchInput} type="search" value={draft.query}
        onChange={event => setDraft({ ...draft, query: event.target.value })} placeholder="Reference or keyword" /></Field>
      <Field label="Status"><select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value })}>
        <option value="">All statuses</option>{statusOptions.map(status => <option key={status} value={status}>{roleName(status)}</option>)}
      </select></Field>
      <Field label="Created from"><SharedDatePicker ariaLabel="Created from" placeholder="Created from" clearable
        value={draft.from} onChange={from => setDraft({ ...draft, from })} /></Field>
      <Field label="Created to" error={dateRange.endDateError}><SharedDatePicker ariaLabel="Created to" placeholder="Created to" clearable
        value={draft.to} onChange={to => setDraft({ ...draft, to })} /></Field>
      <div className="agent-queue-actions">
        <button type="submit" className="btn primary" disabled={busy}>Apply filters</button>
        <button type="button" className="btn" onClick={() => {
          dateRange.reset();
          setDraft(emptyQueueFilters);
          void load(emptyQueueFilters);
          searchInput.current?.focus();
        }}>Clear</button>
        <button type="button" className="btn" disabled={busy || !rows.length} onClick={() => downloadCsv('agent-booking-report.csv',
          [['Booking', 'Customer', 'Product', 'Service date', 'Created at', 'Currency', 'Amount', 'Commission', 'Status'],
            ...rows.map(row => [row.bookingCode, row.customerName, reportProduct(row), row.serviceDate, row.createdAt,
              reportCurrency(row), row.amount, row.economicsSnapshot?.agentCommission || 0, row.status])])}>Export CSV</button>
      </div>
    </form></Panel>
    {error && <ErrorBox error={error} />}
    {busy && <Loading text="Updating booking reports…" />}
    {data && <>
      <div className="agent-kpis">
        <article><small>Total bookings</small><strong>{rows.length}</strong><span>Created in selected period</span></article>
        {Object.entries(byCurrency).map(([currency, total]) => <article key={currency}>
          <small>Booked value · {currency}</small><strong>{money(total.bookingValue, currency)}</strong>
          <span>{money(total.commission, currency)} commission · {total.cancelled} cancelled</span>
        </article>)}
      </div>
      <Panel title="Booking status">
        <div className="agent-status-breakdown">{Object.entries(byStatus).map(([status, count]) =>
          <div key={status}><Badge value={status} /><strong>{count}</strong></div>)}
          {!Object.keys(byStatus).length && <div className="agent-empty">No bookings match these filters.</div>}
        </div>
      </Panel>
      <Panel>
        <h3 ref={resultsHeading} tabIndex={-1}>Bookings in selected period</h3>
        {data.rows.length >= 10000 && <p>Shows the latest 10,000 bookings in this period. Narrow the date range for a complete report.</p>}
        {travellerLookup?.incomplete && <p role="status">Some booking records were unavailable. Traveller search may omit matches.</p>}
        <AgentQueue name="Report bookings" rows={visibleRows} rowKey={row => row.bookingCode}
          replayAnimation={replayAnimation}
          columns={[
            { label: 'Booking', render: row => <span className="agent-mono">{row.bookingCode}</span> },
            { label: 'Customer', render: row => row.customerName },
            { label: 'Lead traveller', render: row => bookingLeadTraveller(reportBooking(row.bookingCode)) || '—' },
            { label: 'Party size', render: row => bookingPartySize(reportBooking(row.bookingCode)) ?? '—' },
            { label: 'Product', render: reportProduct },
            { label: 'Service date', render: row => labelDate(row.serviceDate) },
            { label: 'Value', render: row => money(row.amount, reportCurrency(row)) },
            { label: 'Status', render: row => <Badge value={row.status} /> },
            { label: 'Payment', render: row => <AgentBookingPayment booking={reportBooking(row.bookingCode)} /> },
            { label: 'Actions', render: row => <button className="btn small" type="button" onClick={() => setSelection(row)}>View details</button> },
          ]} />
        <AgentQueuePager page={page} size={pageSize} count={rows.length} busy={busy} onPage={setPage} resultsHeading={resultsHeading}
          onSize={size => { setPageSize(size); setPage(1); }} />
      </Panel>
    </>}
    {active && selection && <AgentQueueDetail title={selection.bookingCode} onClose={() => setSelection(null)} fields={[
      ['Activity', reportProduct(selection)], ['Option', selectionRecord?.snapshot?.variantSnapshot?.name || '—'],
      ['Customer', selection.customerName], ['Lead traveller', bookingLeadTraveller(selectionRecord) || '—'],
      ['Party size', bookingPartySize(selectionRecord) ?? '—'], ['Created', labelDate(selection.createdAt)],
      ['Service date', selectionRecord ? bookingVisitLabel(selectionRecord) : labelDate(selection.serviceDate)],
      ['Booking status', <Badge value={selectionRecord?.status || selection.status} />],
      ['Payment', selectionRecord ? <AgentBookingPayment booking={selectionRecord} /> : selectedBooking ? 'Not recorded' : 'Loading…'],
      ['Booking value', money(selection.amount, reportCurrency(selection))],
      ['Commission', money(selection.economicsSnapshot?.agentCommission ?? 0, reportCurrency(selection))],
    ]} />}
  </div>;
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
