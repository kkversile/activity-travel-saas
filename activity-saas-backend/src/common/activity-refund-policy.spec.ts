import { normaliseRefundPolicy, refundAt, refundPresets, validateRefundPolicy } from './activity-refund-policy';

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
  it('reports the original fields behind duplicate cutoffs and increasing refunds', () => {
    const base = {kind:'THRESHOLD_REFUND', finalRefundPct:0};
    expect(validateRefundPolicy({...base, rules:[{value:1,unit:'days',refundPct:50}, ...refundPresets.FLEXIBLE]})).toMatchObject({
      valid: false, fields: {'rule-1-cutoff': 'Use a different cutoff from rule 1.'},
    });
    expect(validateRefundPolicy({...base, finalRefundPct:90, rules:[
      {value:12,unit:'hours',refundPct:70},
      {value:1,unit:'days',refundPct:50},
    ]})).toMatchObject({
      valid: false, fields: {'rule-0-refund': expect.any(String), finalRefundPct: expect.any(String)},
    });
  });
});
