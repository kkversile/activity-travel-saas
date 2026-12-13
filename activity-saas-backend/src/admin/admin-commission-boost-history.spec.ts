import type { CommercialService } from '../commercial/commercial.service';
import type { PrismaService } from '../prisma/prisma.service';
import { readCommissionBoostHistory } from './admin-commission-boost-history';

describe('commission boost booking history', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  const boost = { id: 'boost', ratePlanId: 'plan', vendorId: 'vendor', from: '2026-12-24', to: '2027-01-01',
    weekdays: ['SAT', 'SUN'], effectiveTo: null };
  const fixture = () => {
    const query = jest.fn();
    const evaluate = jest.fn();
    return { query, evaluate, db: { $queryRaw: query } as unknown as PrismaService,
      commercial: { evaluateInternal: evaluate } as unknown as CommercialService };
  };

  it('uses the same weekday 52 weeks earlier and reports only the revenue from groups it could price', async () => {
    const { query, evaluate, db, commercial } = fixture();
    const scenario = { day: '2025-12-27', startsAt: '2025-12-27T09:00:00+00:00', agentId: 'agency',
      channel: 'VOYA_AGENT', units: 1, travellers: { ADULT: 2 }, pickup: 'STANDARD',
      visitorCategory: 'FOREIGN', visitorVerified: true, slotCode: 'morning', scheduleId: 'schedule' };
    query.mockResolvedValue([
      { scenario, bookingCount: 3, totalBookings: 7 },
      { scenario: { ...scenario, agentId: 'inactive-agency' }, bookingCount: 4, totalBookings: 7 },
    ]);
    evaluate.mockResolvedValueOnce({ commissionBoostEstimate: { status: 'READY', currency: 'INR', total: '99.00' } });
    evaluate.mockResolvedValueOnce({ commissionBoostEstimate: { status: 'QUOTE_UNAVAILABLE' } });
    const result = await readCommissionBoostHistory(db, commercial, boost, true, now);
    expect(evaluate).toHaveBeenNthCalledWith(1, expect.objectContaining({
      ratePlanId: 'plan', agentTenantId: 'agency', channel: 'VOYA_AGENT', scheduleTemplateId: 'schedule', slotCode: 'morning',
      serviceDate: new Date('2026-12-26T00:00:00Z'), activityStartsAt: new Date('2026-12-26T09:00:00Z'),
      travellers: [{ travellerType: 'ADULT', quantity: 2 }], visitorCategory: 'FOREIGN', visitorEligibilityVerified: true,
    }), db, expect.any(Function), { commissionBoost: { versionId: 'boost', expectedBookings: 3 } });
    expect(result).toEqual({ period: { from: '2025-12-25', to: '2026-01-02' }, bookingCount: 7,
      estimate: { pricedBookings: 3, totals: [{ currency: 'INR', amount: '99.00' }] } });
  });

  it('returns only volume when pricing is restricted and respects the exclusive end of an ongoing version', async () => {
    const { query, evaluate, db, commercial } = fixture();
    query.mockResolvedValue([{ bookingCount: 3 }]);
    expect(await readCommissionBoostHistory(db, commercial, { ...boost, from: '2026-12-01', to: undefined,
      effectiveTo: new Date('2026-12-31T00:00:00Z') }, false, now)).toEqual({
      period: { from: '2025-12-15', to: '2025-12-31' }, bookingCount: 3, estimate: null,
    });
    expect(evaluate).not.toHaveBeenCalled();
  });
});
