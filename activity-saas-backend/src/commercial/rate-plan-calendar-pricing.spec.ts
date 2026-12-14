import { applyDateRateTerms } from './rate-plan-calendar-pricing';

describe('rate plan calendar pricing', () => {
  const version = {
    supplierModel: 'COMMISSIONABLE', supplierCommissionPercent: '10',
    travellerPrices: [{ travellerType: 'ADULT', amount: '1000' }, { travellerType: 'CHILD', amount: '500' }],
    sourcePayload: {
      commissionBoost: { percent: 15, from: '2026-12-12', to: '2026-12-20', weekdays: ['SAT', 'SUN'] },
      visitorPrices: [{ travellerType: 'ADULT', indian: '1000', foreign: '2000', saarc: '1500' }],
    },
  };

  it('uses slot prices over day prices and scales visitor bands proportionally', async () => {
    const db = { ratePlanCalendarPrice: { findMany: jest.fn().mockResolvedValue([
      { slotKey: '*', prices: { ADULT: '1050', CHILD: '600' } },
      { slotKey: '10:00', prices: { ADULT: '1200' } },
    ]) } };
    const result = await applyDateRateTerms(db as any, 'plan-1', version, {
      serviceDate: new Date('2026-12-12'), scheduleTemplateId: 'schedule-1', slotCode: '10:00',
    });
    expect(result.version.travellerPrices).toEqual([{ travellerType: 'ADULT', amount: '1200' }, { travellerType: 'CHILD', amount: '600' }]);
    expect(result.version.sourcePayload.visitorPrices[0]).toEqual({ travellerType: 'ADULT', indian: '1200', foreign: '2400.00', saarc: '1800.00' });
    expect(result.version.supplierCommissionPercent).toBe(15);
    expect(result.trace).toMatchObject({ commissionBoost: { agreementPercent: 10, percent: 15 } });
    expect(version.supplierCommissionPercent).toBe('10');
  });

  it('leaves the agreement in force outside the activity weekdays and dates', async () => {
    for (const date of ['2026-12-13', '2026-12-14', '2026-12-26']) {
      const result = await applyDateRateTerms({} as any, 'plan-1', version, { serviceDate: new Date(date) });
      expect(result.version.supplierCommissionPercent).toBe(date === '2026-12-13' ? 15 : '10');
    }
  });
});
