import { ConflictException } from '@nestjs/common';
import { PaymentOrder, UserRole } from '@prisma/client';
import { AuthUser } from '../common/auth.types';
import { hasPermission, Permission } from '../common/permissions';

export const methods = ['UPI', 'CARD', 'NET_BANKING', 'AGENT_WALLET'];
export const demoHost = 'https://demo.dhisoft.in/voya';
export function simulationAvailable(env = process.env) {
  return env.VOYA_NEW_PUBLIC_URL === demoHost && env.VENDOR_PORTAL_URL?.replace(/\/$/, '') === demoHost;
}

type Rule = ['agent' | 'vendor' | 'admin', Permission];
const rules: Record<string, Rule> = {
  CAPTURE: ['agent', 'booking.create'],
  FAIL: ['agent', 'booking.create'],
  PEND: ['agent', 'booking.create'],
  APPROVE: ['vendor', 'booking.confirm.vendor'],
  REJECT: ['vendor', 'booking.reject.vendor'],
  CANCEL_WEATHER: ['vendor', 'booking.cancel.vendor'],
  REDEEM: ['vendor', 'fulfilment.edit.vendor'],
  COMPLETE: ['vendor', 'fulfilment.edit.vendor'],
  EXPIRE: ['admin', 'settlement.manage'],
  APPROVE_REFUND: ['admin', 'refund.manage'],
  REFUND: ['admin', 'refund.manage'],
  FAIL_REFUND: ['admin', 'refund.manage'],
  PREPARE: ['admin', 'settlement.manage'],
  ADVANCE_WEEK: ['admin', 'settlement.manage'],
  APPROVE_PAYOUT: ['admin', 'payout.release.approve'],
  PAY: ['admin', 'payout.release.request'],
  FAIL_PAYOUT: ['admin', 'payout.release.request'],
  RECONCILE: ['admin', 'reconciliation.view'],
};
export function audience(u: AuthUser) {
  if (u.role === UserRole.TRAVEL_AGENT) return 'agent';
  if (u.role === UserRole.VENDOR) return 'vendor';
  if (u.role === UserRole.ADMIN || u.role === UserRole.SUPER_ADMIN) return 'admin';
  return null;
}

export function choices(o: PaymentOrder, now: Date) {
  if (o.state === 'OPEN' || o.state === 'FAILED') return ['CAPTURE', 'PEND', 'FAIL'];
  if (o.state === 'PENDING') return ['CAPTURE', 'FAIL'];
  if (o.booking === 'AWAITING_VENDOR')
    return o.deadline && o.deadline <= now ? ['EXPIRE'] : ['APPROVE', 'REJECT', 'EXPIRE'];
  const next: Record<string, string[]> = {
    REFUND_REQUESTED: ['APPROVE_REFUND'],
    REFUND_APPROVED: ['REFUND', 'FAIL_REFUND'],
    REFUND_FAILED: ['REFUND', 'FAIL_REFUND'],
    BATCH_READY: ['APPROVE_PAYOUT'],
    PAYOUT_APPROVED: ['PAY', 'FAIL_PAYOUT'],
    PAYOUT_FAILED: ['PAY', 'FAIL_PAYOUT'],
    PAID: ['RECONCILE'],
  };
  const actions = [...(next[o.state] || [])];
  if (o.booking === 'CONFIRMED') {
    actions.push('REDEEM');
    if (['CAPTURED', 'ELIGIBLE', 'BATCH_READY', 'PAYOUT_APPROVED', 'PAYOUT_FAILED'].includes(o.state))
      actions.push('CANCEL_WEATHER');
  }
  if (o.booking === 'REDEEMED') actions.push('COMPLETE');
  if (o.state === 'ELIGIBLE') actions.push(o.dueAt && o.dueAt > now ? 'ADVANCE_WEEK' : 'PREPARE');
  return actions;
}
export function allowed(o: PaymentOrder, user: AuthUser, now: Date) {
  return choices(o, now).filter((a) => audience(user) === rules[a][0] && hasPermission(user, rules[a][1]));
}

export function settlementDue(now: Date, weekday: number, cycle: string) {
  if (cycle === 'IMMEDIATE') return now;
  // Midnight in India on the next configured weekday, or immediately if today.
  const ist = new Date(+now + 330 * 60000);
  const delta = (weekday - ist.getUTCDay() + 7) % 7;
  return delta ? new Date(ist.setUTCHours(0, 0, 0, 0) + delta * 86400000 - 330 * 60000) : now;
}

export interface PaymentProvider {
  result(order: PaymentOrder, action: string): { eventId: string; outcome: string } | null;
}
// Only the isolated demo controller accepts simulated provider outcomes.
export class MockGateway implements PaymentProvider {
  result(o: PaymentOrder, action: string) {
    const outcomes: Record<string, string> = {
      CAPTURE: 'CAPTURED',
      FAIL: 'FAILED',
      PEND: 'PENDING',
      REFUND: 'REFUNDED',
      FAIL_REFUND: 'REFUND_FAILED',
      PAY: 'PAID',
      FAIL_PAYOUT: 'PAYOUT_FAILED',
    };
    return outcomes[action]
      ? { eventId: 'mock_' + o.id + '_' + (o.version + 1), outcome: outcomes[action] }
      : null;
  }
}

export function advance(o: PaymentOrder, action: string, now: Date, provider: PaymentProvider) {
  if (!choices(o, now).includes(action))
    throw new ConflictException('This action is no longer available. Refresh the payment.');
  const receipt = provider.result(o, action);
  let { booking, state, deadline, dueAt } = o;
  if (receipt) state = receipt.outcome;
  switch (action) {
    case 'CAPTURE':
      booking = o.mode === 'INSTANT' ? 'CONFIRMED' : 'AWAITING_VENDOR';
      if (booking === 'AWAITING_VENDOR') deadline = new Date(+now + o.slaMinutes * 60000);
      break;
    case 'APPROVE':
      booking = 'CONFIRMED';
      deadline = null;
      break;
    case 'REJECT':
    case 'CANCEL_WEATHER':
    case 'EXPIRE':
      booking = action === 'EXPIRE' ? 'EXPIRED' : action === 'REJECT' ? 'REJECTED' : 'CANCELLED';
      deadline = dueAt = null;
      state = 'REFUND_REQUESTED';
      break;
    case 'REDEEM':
      booking = 'REDEEMED';
      break;
    case 'COMPLETE':
      booking = 'COMPLETED';
      break;
    case 'APPROVE_REFUND':
      state = 'REFUND_APPROVED';
      break;
    case 'ADVANCE_WEEK':
    case 'PREPARE':
      state = 'BATCH_READY';
      break;
    case 'APPROVE_PAYOUT':
      state = 'PAYOUT_APPROVED';
      break;
    case 'RECONCILE':
      state = 'RECONCILED';
      break;
  }
  if (state === 'CAPTURED' && booking === o.trigger) {
    state = o.vendorNet.gt(0) ? 'ELIGIBLE' : 'NO_PAYOUT';
    if (state === 'ELIGIBLE') dueAt = settlementDue(now, o.weekday, o.cycle);
  }
  return { receipt, update: { booking, state, deadline, dueAt } };
}
