import { normaliseRefundPolicy, refundAt, refundPresets } from './activity-refund-policy';

describe('Activity refund thresholds', () => {
  it('uses the exact hour boundary and the final refund below the last threshold', () => {
    const policy = normaliseRefundPolicy({ kind:'THRESHOLD_REFUND', rules:[...refundPresets.MODERATE].reverse(), finalRefundPct:0 });
    expect([48,47.999,24,23.999,0].map(hours => refundAt(policy,hours))).toEqual([100,50,50,0,0]);
    expect(refundAt(normaliseRefundPolicy({kind:'THRESHOLD_REFUND',rules:refundPresets.STRICT,finalRefundPct:0}),168)).toBe(50);
  });
  it('rejects equivalent units and rising refunds', () => {
    const flexible = {kind:'THRESHOLD_REFUND', rules:refundPresets.FLEXIBLE, finalRefundPct:0};
    expect(() => normaliseRefundPolicy({...flexible,rules:[...flexible.rules,{value:1,unit:'days',refundPct:50}]})).toThrow('unique');
    expect(() => normaliseRefundPolicy({kind:'THRESHOLD_REFUND',rules:refundPresets.STRICT,finalRefundPct:100})).toThrow('cannot increase');
  });
});
