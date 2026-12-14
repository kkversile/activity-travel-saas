import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { api } from '../api';
import { daySummary, details, editFor, monthDays, type Entry } from './availabilityModel';
import { PartnerAvailabilityPage } from './Availability';

const date = '2036-02-12';
const plan = { id:'p', name:'Standard', option:'Morning', code:'p1', schedule:{ id:'s', effectiveFrom:date,
  scheduleCode:'s1', defaultCapacity:10, timezone:'Asia/Kolkata', slotTemplates:[] } };
const row = { serviceDate:date, sessionKey:'S', localStartTime:'09:00', status:'OPEN',
  inventoryState:{ totalCapacity:10, heldCapacity:1, confirmedCapacity:3, blockedCapacity:1 } };
const rate = { status:'ACTIVE', effectiveFrom:date, pricingUnit:'PER_PERSON',
  travellerPrices:[{ travellerType:'ADULT', amount:'800' }, { travellerType:'CHILD', amount:'400' }] };
const entry: Entry = { plan, row, calendar:{ capacityUnit:'PERSON', sessions:[row], stock:[], prices:[],
  versions:[{ ...rate, status:'DRAFT', travellerPrices:[] }, rate] } };

describe('Availability', () => {
  it('counts inventory once per schedule and separates full from closed and blackout days', () => {
    expect(daySummary([entry, { ...entry, plan:{ ...plan, id:'other' } }])).toEqual({ status:'5 left', count:1 });
    expect(daySummary([{ ...entry, row:{ ...row, inventoryState:{ ...row.inventoryState, totalCapacity:5 } } }]).status).toBe('Full');
    for (const status of ['Closed', 'Blackout']) expect(daySummary([{ ...entry, row:{ ...row, status:status.toUpperCase() } }]).status).toBe(status);
    expect(monthDays('2036-02')).toHaveLength(29);
    expect(monthDays('2036-12', 1)[0]).toBe('2037-01-01');
  });
  it('reads active terms, follows adult changes, preserves explicit tickets and clears normal capacity', () => {
    expect(details(entry).actual.ADULT).toBe('800');
    expect(editFor(entry, { prices:{ ADULT:'900' }, capacity:'10' })).toEqual({ date, slot:'S', capacity:null, pricePatch:{ ADULT:'900', CHILD:'450' } });
    expect(editFor(entry, { prices:{ ADULT:'900', CHILD:'420' } })?.pricePatch?.CHILD).toBe('420');
    expect(editFor(entry, { percent:-10 })?.pricePatch).toEqual({ ADULT:'720', CHILD:'360' });
  });
  it('loads live calendar slots by default and exposes no mutations in read-only mode', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce([{ id:'abc', name:'Test walk', plans:[plan] }]).mockResolvedValue(entry.calendar);
    const view = render(<PartnerAvailabilityPage readOnly canEditInventory={false} />);
    try {
      await screen.findByText('09:00');
      expect(screen.queryByText('Block dates')).toBeNull();
      expect(screen.queryByText('Edit price & spots')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name:'Next month' }));
      await waitFor(() => expect(request).toHaveBeenCalledWith('/products/abc/rate-plans/p/calendar/s?from=2036-03-01&to=2036-03-31'));
    } finally { view.unmount(); request.mockRestore(); }
  });
});
