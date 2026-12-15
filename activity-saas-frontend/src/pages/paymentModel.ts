import type { PayoutAttempt } from '../components/PayoutAttemptHistory';
import { shortDate } from '../components/Ui';

export type Policy = { active: boolean; demo?: boolean; cycleMode: string; weeklyDay?: number | null; settlementDelayDays?: number; eligibilityTrigger?: string };
export type Payout = { releasedAt?: string; reconciledAt?: string; settlementBatchId?: string; mockTransfer?:boolean; heldAmount?: number | string; failureReason?: string | null; attempts?: PayoutAttempt[]; id: string; amount: number | string; status: string; dueDate: string; reference?: string | null; currency?: string; settlementBatch?: { batchCode?: string; periodFrom?: string | null; periodTo?: string | null } | null };
export type SettlementLine = { bookingCode?: string; markup?: string | null; lineType?: string; bookingId?: string | null; grossBookingValue: string; vendorPayableBase: string; adjustmentAmount: string; netVendorPayable: string; taxInformational: string; components?: { adjustmentKind?: string; supplierCommission?: string | number | null }; gstOnCommissionAmount?: string | null; tds194OAmount?: string | null; gstTcsAmount?: string | null };
export type Batch = { held?: number; releasedHolds?: { amount:string; note:string }[]; holdReasons?: string[]; payout?: Payout | null; id: string; batchCode: string; netPayable: string; currency: string; status: string; createdAt: string; periodFrom?: string | null; periodTo?: string | null; lines?: SettlementLine[] };
export type SettlementSummary = { policy?: Policy | null; paidCount?: number; includesTest?: boolean; paidInSelectedMonth: number; onHold: number; nextPayout: { amount: number; heldAmount?: number; dueDate: string; currency: string; periodFrom?: string | null; periodTo?: string | null } | null; payoutAccount: { masked: string | null; holder: string | null; bankName: string | null; currency: string | null; verificationStatus: string } };

export function batchActivityDates(batch: Batch) {
  if (batch.periodFrom && batch.periodTo) return `${shortDate(batch.periodFrom)} – ${shortDate(batch.periodTo)}`;
  return shortDate(batch.periodFrom || batch.periodTo || batch.createdAt);
}

export function uniqueBookingCount(batch: Batch) {
  return new Set((batch.lines || []).map((line) => line.bookingId).filter((id): id is string => Boolean(id))).size;
}


export function cycleText(policy?: Policy | null) {
  if (!policy) return 'No fixed payout schedule. Check each statement for dates.';
  if (!policy.active) return 'Scheduled payouts are paused.';
  const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const day = policy.weeklyDay == null ? '' : days[policy.weeklyDay];
  const cycles: Record<string,string> = {
    MANUAL:'Payouts are scheduled manually', DAILY:'Daily payouts',
    WEEKLY:'Weekly payouts' + (day ? ' every ' + day : ''), FORTNIGHTLY:'Payouts every two weeks',
    POST_SERVICE:'Payouts after the activity',
  };
  const when = policy.eligibilityTrigger?.endsWith('CONFIRMED') ? 'booking confirmation'
    : policy.eligibilityTrigger?.endsWith('REDEEMED') ? 'ticket redemption' : 'activity completion';
  const delay = policy.settlementDelayDays;
  return (policy.demo ? 'Test schedule · ' : '') + (cycles[policy.cycleMode] || 'Payouts by agreement') +
    (policy.eligibilityTrigger ? ' · eligible ' + (delay ? delay + (delay === 1 ? ' day ' : ' days ') : '') + 'after ' + when : '') + '.';
}

export function statusText(batch: Batch) {
  const p = batch.payout;
  if (batch.held && batch.held >= Number(batch.netPayable)) return 'On hold';
  const date = p?.releasedAt || p?.reconciledAt;
  const state = p?.status || batch.status;
  const names: Record<string,string> = {
    CLOSED_NO_PAYOUT:'No payout due', RECONCILIATION_REQUIRED:'Under review',
    READY_TO_RELEASE:'Ready for payout', PAYOUT_BLOCKED:'On hold', RELEASE_FAILED:'Payout failed',
    READY_FOR_PAYOUT:'Ready for payout', RECONCILED:'Reconciled', PAID:'Paid', RELEASED:'Released',
  };
  const label = names[state] || state.slice(0,1) + state.slice(1).toLowerCase().replaceAll('_',' ');
  return (p?.mockTransfer ? 'Test · ' : '') + label +
    (date && ['PAID','RELEASED','RECONCILED'].includes(state) ? ' · ' + shortDate(date) : '');
}

// Settlement amounts are stored to four decimal places. Keep signed adjustments
// separate from deductions and use the recorded total as the source of truth.
export function statement(batch: Batch) {
  const lines = batch.lines || [];
  const units = (value?: number|string|null) => Math.round(Number(value ?? 0)*10000);
  const sum = (pick: (l:SettlementLine)=>number|string|null|undefined) => {
    const values = lines.map(pick).filter(v=>v!=null);
    return values.length ? values.reduce<number>((n,v)=>n+units(v),0) : null;
  };
  const gross = sum(l=>l.grossBookingValue) ?? 0;
  const net = units(batch.netPayable);
  const held = units(batch.held);
  const transferred = batch.payout && ['PAID','RELEASED','RECONCILED','RECONCILIATION_REQUIRED'].includes(batch.payout.status);
  const payable = transferred ? units(batch.payout!.amount) : held > 0 ? Math.max(0,net-held) : net;
  const rows: {label:string; note:string; amount:number|null}[] = [];
  const add = (label:string,note:string,amount:number|null) => rows.push({label,note,amount:amount==null?null:amount/10000});
  const deduct = (label:string,note:string,value:number|null) => add(label,note,value==null?null:-value || 0);
  add('Guest sales','What guests paid for these bookings',gross);
  const markup = sum(l=>l.markup);
  if (markup) deduct('Voya markup','Difference above the agreed net rate',markup);
  deduct('Voya commission','As recorded for these bookings',sum(l=>l.components?.supplierCommission));
  deduct('GST on commission','Tax on the commission amount',sum(l=>l.gstOnCommissionAmount));
  deduct('TDS 194-O','Income tax withheld',sum(l=>l.tds194OAmount));
  deduct('GST TCS','GST collected at source',sum(l=>l.gstTcsAmount));
  const recovery = sum(l=>l.components?.adjustmentKind==='VENDOR_RECOVERY'?l.adjustmentAmount:null);
  const adjustments = sum(l=>l.components?.adjustmentKind!=='VENDOR_RECOVERY'?l.adjustmentAmount:null);
  if (recovery) add('Recoveries','Applied to an outstanding balance',recovery);
  if (adjustments) add('Refunds & adjustments','Credits and debits recorded in this settlement',adjustments);
  const difference = net - rows.reduce((n,r)=>n+units(r.amount),0);
  if (difference) add('Other settlement differences','Balance not itemised in the recorded breakdown',difference);
  if (held) {
    add('On hold',batch.holdReasons?.join(' · ') || 'Awaiting release',-held);
  }
  let balance = payable - (net - held);
  for (const item of batch.releasedHolds || []) {
    const released = units(item.amount);
    add('Held then released', [item.note,'Carried into a later settlement'].filter(Boolean).join(' · '), -released);
    balance += released;
  }
  if (balance) add('Payout difference','Recorded payout compared with the settlement balance',balance);
  add('You receive',held?'After holds':'Net amount for this settlement',payable);
  return { rows, gross:gross/10000, deductions:(gross-payable)/10000, payable:payable/10000 };
}

export function paymentDetails(batch: Batch) {
  const p = batch.payout;
  const count = uniqueBookingCount(batch);
  return [batch.batchCode, count + (count===1?' booking':' bookings'),statusText(batch),
    p?.dueDate && !p.releasedAt && !p.reconciledAt ? 'Due '+shortDate(p.dueDate) : '',
    p?.reference ? 'Reference '+p.reference : '',p?.mockTransfer ? 'Simulated payment only' : ''].filter(Boolean).join(' · ');
}
