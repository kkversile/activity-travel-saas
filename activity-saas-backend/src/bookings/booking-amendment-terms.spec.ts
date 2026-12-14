import { BookingRescheduleService } from './booking-reschedule.service';
import { amendmentIssue, type AmendmentTerms } from '../common/amendment-terms';

const policy: AmendmentTerms = { mode: 'CUSTOM', freeHours: 48, lateFee: 250, maxChanges: 2 };
const service = Object.create(BookingRescheduleService.prototype);

function check(hours: number, used = 0, staff = false, terms = policy) {
  const now = new Date('2026-12-14T06:00:00Z');
  return service.assertAmendable({
    status: 'CONFIRMED', session: {}, ratePlanId: 'rp', bookingMode: 'INSTANT', currency: 'INR',
    variantId: 'v', productRevisionId: 'p', agentTenantId: 'agent', capacityConsumption: 1,
    economicsSnapshot: {}, fulfilment: {}, _count: { rescheduleRequests: used },
    operationalSnapshot: { productSnapshot: { amendmentPolicy: terms.mode, amendmentTerms: terms },
      sessionSnapshot: { startsAt: new Date(+now + hours * 3600000).toISOString() }, ratePlanSnapshot: {} },
  }, now, staff);
}
describe('booked amendment terms', () => {
  it('counts only approved changes and accepts the exact free cutoff', () => {
    expect(check(48, 1)).toBe(0);
    expect(() => check(50, 2)).toThrow(/maximum/);
    expect(() => check(0, 1, true)).toThrow(/future/);
  });
  it('keeps late payments out of self service and requires staff settlement', () => {
    expect(() => check(47)).toThrow(/₹250/);
    expect(check(47, 0, true)).toBe(250);
    expect(() => check(47, 0, true, { ...policy, lateFee: 0 })).toThrow(/48 hours/);
  });
  it('preserves legacy policies and rejects incomplete terms', () => {
    expect(check(24, 5, false, { mode: 'DATE_CHANGE_24H' })).toBe(0);
    expect(() => check(23, 0, true, { mode: 'DATE_CHANGE_24H' })).toThrow(/24 hours/);
    expect(() => check(60, 0, true, { mode: 'NO_AMENDMENTS' })).toThrow(/does not allow/);
    expect(amendmentIssue({ ...policy, maxChanges: 0 })).toBeTruthy();
    expect(amendmentIssue({ ...policy, lateFee: -1 })).toBeTruthy();
    expect(amendmentIssue({ ...policy, notes: 'x'.repeat(1001) })).toBeTruthy();
  });
});
