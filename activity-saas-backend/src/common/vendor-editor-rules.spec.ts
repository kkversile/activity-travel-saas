import { ageAssignedTicketBands, sellingAnniversary, ticketForAge } from './vendor-editor-rules';

describe('five-step rate plan rules', () => {
  it('uses the same calendar date next year and clamps a leap-day start to February', () => {
    expect(sellingAnniversary('2026-12-12')).toBe('2027-12-12');
    expect(sellingAnniversary('2027-03-01')).toBe('2028-03-01');
    expect(sellingAnniversary('2028-02-29')).toBe('2029-02-28');
  });

  it('uses only sold tickets, prefers the tighter match, and treats 99 as open-ended', () => {
    const plan = {
      unitType: 'per_person', sourcePayload: { vendorEditorV2: true },
      travellerRules: [{ type: 'ADULT' }, { type: 'CHILD' }, { type: 'SENIOR', maxAge: 99 }],
      variant: { ticketTypes: [
        { name: 'Adult', ageFrom: 13 }, { name: 'Child', ageFrom: 3, ageTo: 12, needsAdult: true },
        { name: 'Infant', ageFrom: 0, ageTo: 2 }, { name: 'Senior', ageFrom: 60 },
      ] },
    };
    const bands = ageAssignedTicketBands(plan);
    expect([2, 3, 12, 13, 59, 60, 101].map(age => ticketForAge(bands, age)?.travellerType))
      .toEqual([undefined, 'CHILD', 'CHILD', 'ADULT', 'ADULT', 'SENIOR', 'SENIOR']);
    expect(ageAssignedTicketBands({ ...plan, unitType: 'group' })).toEqual([]);
    expect(ageAssignedTicketBands({ ...plan, sourcePayload: {} })).toEqual([]);
  });
});
