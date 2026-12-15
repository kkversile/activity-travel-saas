import { CollectionBanner } from './Collections';
import Recoveries, { demoGateway } from './Recoveries';
import { useEffect, useState } from 'react';
import { api } from '../api';
import './booking-payment.css';
import PayoutAttemptHistory, { type PayoutAttempt } from '../components/PayoutAttemptHistory';
import { Badge, ErrorBox, Loading, Panel, money, shortDate } from '../components/Ui';

type Payout = { mockTransfer?:boolean; heldAmount?: number | string; failureReason?: string | null; attempts?: PayoutAttempt[]; id: string; amount: number | string; status: string; dueDate: string; reference?: string | null; currency?: string; settlementBatch?: { batchCode?: string; periodFrom?: string | null; periodTo?: string | null } | null };
type SettlementLine = { bookingId?: string | null; grossBookingValue: string; vendorPayableBase: string; adjustmentAmount: string; netVendorPayable: string; taxInformational: string; components?: { adjustmentKind?: string; supplierCommission?: string | number | null }; gstOnCommissionAmount?: string | null; tds194OAmount?: string | null; gstTcsAmount?: string | null };
type Batch = { id: string; batchCode: string; netPayable: string; currency: string; status: string; createdAt: string; periodFrom?: string | null; periodTo?: string | null; lines?: SettlementLine[] };
type SettlementSummary = { paidInSelectedMonth: number; onHold: number; nextPayout: { amount: number; heldAmount?: number; dueDate: string; currency: string; periodFrom?: string | null; periodTo?: string | null } | null; payoutAccount: { masked: string | null; holder: string | null; bankName: string | null; currency: string | null; verificationStatus: string } };
type Tab = 'recoveries' | 'settlements' | 'releases' | 'legacy';
const VENDOR_BASE = import.meta.env.BASE_URL === '/' ? '' : import.meta.env.BASE_URL.replace(/\/$/, '');

function batchActivityDates(batch: Batch) {
  if (batch.periodFrom && batch.periodTo) return `${shortDate(batch.periodFrom)} – ${shortDate(batch.periodTo)}`;
  return shortDate(batch.periodFrom || batch.periodTo || batch.createdAt);
}

function uniqueBookingCount(batch: Batch) {
  return new Set((batch.lines || []).map((line) => line.bookingId).filter((id): id is string => Boolean(id))).size;
}

function lineTax(batch: Batch, key: 'gstOnCommissionAmount' | 'tds194OAmount' | 'gstTcsAmount') {
  const values = (batch.lines || []).map((line) => line[key]).filter((value): value is string => value !== null && value !== undefined);
  return values.length ? money(values.reduce((sum, value) => sum + Number(value), 0), batch.currency) : '—';
}

export default function Payouts() {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [legacy, setLegacy] = useState<Payout[]>([]);
  const [summary, setSummary] = useState<SettlementSummary | null>(null);
  const [tab, setTab] = useState<Tab>(demoGateway&&new URLSearchParams(location.search).get('tab')==='recoveries'?'recoveries':'settlements');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  async function downloadStatement(batch: Batch) {
    try {
      const blob = await api.blob(`/settlements/${batch.id}/statement.csv`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${batch.batchCode}-statement.csv`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (e) { setError((e as Error).message); }
  }

  useEffect(() => {
    api.request<{ batches: Batch[]; payouts: Payout[]; legacyPayouts: Payout[]; summary?: SettlementSummary }>('/settlements')
      .then((result) => { setBatches(result.batches || []); setPayouts(result.payouts || []); setLegacy(result.legacyPayouts || []); setSummary(result.summary || null); })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;

  const settlementRows = batches.map((batch) => {
    const gross = batch.lines?.reduce((sum, line) => sum + Number(line.grossBookingValue), 0) ?? 0;
    const commission = batch.lines?.reduce((sum, line) => sum + Number(line.components?.supplierCommission ?? Number(line.grossBookingValue) - Number(line.vendorPayableBase)), 0) ?? 0;
    return <tr key={batch.id}>
      <td>{batchActivityDates(batch)}<br /><small className="muted">{batch.batchCode}</small></td>
      <td className="r">{uniqueBookingCount(batch)}</td>
      <td className="r">{money(gross, batch.currency)}</td>
      <td className="r">{money(commission, batch.currency)}</td>
      <td className="r">{lineTax(batch, 'gstOnCommissionAmount')}</td>
      <td className="r">{lineTax(batch, 'tds194OAmount')}</td>
      <td className="r">{lineTax(batch, 'gstTcsAmount')}</td>
      <td className="r">{money(batch.netPayable, batch.currency)}
        {batch.lines?.filter(l=>l.components?.adjustmentKind==='VENDOR_RECOVERY').map(l=><small key="offset" style={{display:"block"}}>Recovery {money(l.adjustmentAmount,batch.currency)}</small>)}</td>
      <td><Badge value={batch.status} /></td>
      <td><button className="btn small" onClick={() => void downloadStatement(batch)}>Statement</button></td>
    </tr>;
  });
  const payoutAccountDetail = summary?.payoutAccount.masked
    ? [summary.payoutAccount.bankName, 'change needs re-verification'].filter(Boolean).join(' · ')
    : summary?.payoutAccount.verificationStatus === 'OUTLET_SPECIFIC' ? 'Select an outlet to view its verified payout account' : 'Add a verified payout account in Team & settings';
  const nextPayoutDetail = summary?.nextPayout
    ? [summary.nextPayout.heldAmount ? `${money(summary.nextPayout.heldAmount, summary.nextPayout.currency)} on hold` : null, `Due ${shortDate(summary.nextPayout.dueDate)}`, summary.nextPayout.periodFrom && summary.nextPayout.periodTo ? `activities ${shortDate(summary.nextPayout.periodFrom)}–${shortDate(summary.nextPayout.periodTo)}` : null].filter(Boolean).join(' · ')
    : 'No pending release';

  return <>
    <header className="partner-page-header">
      <div><h1>Payments</h1><p>Track settlement statements, payout approvals and recorded payment evidence.</p></div>
      <div className="partner-page-actions"><a className="btn" href={VENDOR_BASE + "/vendor/reports#tax-certificates"}>TDS / TCS certificates</a><a className="btn" href={VENDOR_BASE + "/vendor/reports#commission-invoices"}>Commission invoices</a></div>
    </header>
    {tab!=='recoveries'&&<CollectionBanner/>}

    <div className="kpi-row four">
      <div className="kpi-card"><span>Next payout</span><strong>{summary?.nextPayout ? money(summary.nextPayout.amount, summary.nextPayout.currency) : '—'}</strong><small>{nextPayoutDetail}</small></div>
      <div className="kpi-card"><span>Paid this month</span><strong>{money(summary?.paidInSelectedMonth || 0, 'INR')}</strong><small>Released, reconciled or paid evidence</small></div>
      <div className="kpi-card"><span>On hold</span><strong>{money(summary?.onHold || 0, 'INR')}</strong><small>Active holds and blocked settlements</small></div>
      <div className="kpi-card"><span>Payout account</span><strong>{summary?.payoutAccount.masked || 'Not configured'}</strong><small>{summary?.payoutAccount.masked ? summary.payoutAccount.verificationStatus || 'PENDING' : 'Not configured'} · {payoutAccountDetail}</small></div>
    </div>
    <div className="toolbar"><div className="chips">
      <button className={`chip ${tab === 'settlements' ? 'active' : ''}`} onClick={() => setTab('settlements')}>Settlement history</button>
      <button className={`chip ${tab === 'releases' ? 'active' : ''}`} onClick={() => setTab('releases')}>Payout release history</button>
      <button className={`chip ${tab === 'legacy' ? 'active' : ''}`} onClick={() => setTab('legacy')}>Legacy payout history</button>
      {demoGateway&&<button className={'chip '+(tab==='recoveries'?'active':'')} onClick={()=>setTab('recoveries')}>Recoveries</button>}
    </div></div>
    {tab==='recoveries'&&demoGateway&&<Recoveries/>}
    {tab === 'settlements' && <Panel title="Settlement history">
      <p className="muted">Gross, commission and tax values come from canonical settlement evidence. Tax fields show “—” when they were not captured separately.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Activity dates</th><th className="r">Bookings</th><th className="r">Gross sales</th><th className="r">Commission</th><th className="r">GST on commission</th><th className="r">TDS 194-O</th><th className="r">GST TCS</th><th className="r">Net payout</th><th>Status</th><th aria-label="Statement" /></tr></thead>
        <tbody>{settlementRows}</tbody>
      </table></div>
      {!batches.length && <div className="empty">No canonical settlements yet.</div>}
      <p className="muted">Commission invoices, when recorded, are available in Reports. <a href={VENDOR_BASE + "/vendor/reports"}>All statements</a>. Adjustment-only settlements do not generate commission invoices. Statements show tax amounts only when captured in the settlement evidence.</p>
    </Panel>}
    {tab === 'releases' && <Panel title="Payout release history">
      <p className="muted">These rows record payout state and evidence in Voya. They do not represent a connected bank transfer.</p>
      <div className="table-wrap"><table><thead><tr><th>Batch</th><th>Due date</th><th>Amount</th><th>Reference</th><th>Status</th></tr></thead>
        <tbody>{payouts.map((payout) => <tr className="payout-release-row" key={payout.id}><td className="mono">{payout.mockTransfer && <small className="booking-test">Test transfer</small>}{payout.settlementBatch?.batchCode || '—'}</td><td>{shortDate(payout.dueDate)}</td><td>{money(payout.amount, payout.currency)}{Number(payout.heldAmount || 0) > 0 && <div className="muted">Held {money(payout.heldAmount!, payout.currency)}</div>}</td><td className="mono">{payout.reference || '—'}</td><td><Badge value={payout.status === 'READY_TO_RELEASE' && Number(payout.amount) <= 0 && Number(payout.heldAmount || 0) > 0 ? 'ON HOLD' : payout.status} />{payout.status === 'RELEASE_FAILED' && <p className="payout-failure-note">{payout.failureReason || 'Release failed. Our finance team will review the payout.'}</p>}<PayoutAttemptHistory attempts={payout.attempts} /></td></tr>)}</tbody>
      </table></div>
      {!payouts.length && <div className="empty">No canonical payout release records yet.</div>}
    </Panel>}
    {tab === 'legacy' && <Panel title="Legacy payout history">
      <p className="muted">Historical and legacy payout records, retained separately from current settlement evidence.</p>
      <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Due date</th><th>Amount</th><th>Historical status</th></tr></thead>
        <tbody>{legacy.map((payout) => <tr key={payout.id}><td className="mono">{payout.reference || payout.id}</td><td>{shortDate(payout.dueDate)}</td><td>{money(payout.amount, payout.currency)}</td><td><Badge value={payout.status} /></td></tr>)}</tbody>
      </table></div>
      {!legacy.length && <div className="empty">No legacy payout records.</div>}
    </Panel>}
  </>;
}
