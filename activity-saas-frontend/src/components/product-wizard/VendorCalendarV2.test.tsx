import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, ApiError, type Product } from '../../api';
import ExperienceWizardModal from './ExperienceWizardModal';
import VendorCalendarV2 from './VendorCalendarV2';
import type { Calendar, Session } from './vendorCalendar';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-02T04:00:00Z'));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

const session = (serviceDate: string, status = 'OPEN', sessionKey = 'DATE'): Session => ({
  serviceDate, sessionKey, status, inventoryState: { totalCapacity: 12, heldCapacity: 1, blockedCapacity: 0, confirmedCapacity: 1 },
});
const base = (effectiveFrom: string, amount: string) => ({
  effectiveFrom, pricingUnit: 'PER_PERSON', travellerPrices: [{ travellerType: 'ADULT', amount }],
});
const plan = (id: string) => ({
  variantId: id, name: 'Tour ' + id, ratePlans: [{
    id, editable: true, versions: [{ ...base('2027-01-01', '850'), status: 'ACTIVE', sourcePayload: { visitorPrices: [{ travellerType: 'ADULT' }] } }],
    schedules: [{ id: 'days', effectiveFrom: '2027-01-01', defaultCapacity: 12,
      exceptions: [{ serviceDate: '2027-01-09' }, { serviceDate: '2027-01-10' }],
      sourcePayload: { operatingStart: '08:00', operatingEnd: '17:00' } }],
  }],
});
const calendarPath = '/products/qa/rate-plans/A/calendar/days';
function setup(overrides: Partial<Calendar> = {}, count = 1) {
  const calendar: Calendar = {
    effectiveFrom: '2027-01-01', effectiveTo: '2027-07-01', operatingDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
    scheduleVersion: 3, canEditSellingPeriod: true, versions: [base('2027-01-01', '850')],
    sessions: [session('2027-01-01'), session('2027-01-02'), session('2027-01-03'), session('2027-01-04'), session('2027-01-09', 'BLACKOUT')],
    prices: [], stock: [], ...overrides,
  };
  const product: Product = { id: 'qa', tenantId: 'vendor', productCode: 'QA', status: 'DRAFT', variants: [], revisions: [
    { id: 'r1', versionNumber: 1, status: 'DRAFT', productName: 'QA', type: 'ACTIVITY', subType: 'ATTRACTION',
      description: 'A tour', highlights: [], channels: [], labels: [], cityName: 'Munnar', stateName: 'Kerala', countryName: 'India',
      sourcePayload: { singleProductSpec: true } },
  ] };
  const writes: { path: string; body: unknown }[] = [];
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
    if (init?.method === 'PATCH') {
      writes.push({ path, body: JSON.parse(String(init.body)) });
      return { saved: true } as never;
    }
    if (path === '/products/qa') return product as never;
    if (path.endsWith('/prices-availability')) return { options: [plan('A'), plan('B')].slice(0, count) } as never;
    if (path.includes('/calendar/')) return (path.includes('?from=2027-02') ? { ...calendar, sessions: [session('2027-02-01')] } : calendar) as never;
    if (path.endsWith('/booking-questions') || path.endsWith('/activity-categories')) return [] as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    return {} as never;
  });
  return { writes, request, product };
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const change = (name: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const loaded = () => screen.findByRole('heading', { name: 'January 2027' });
const sat = /^Sat, 2 Jan, 2027/;

it('shows the schedule, range of blackouts, calendar legend, accessible pricing states and capacity after holds', async () => {
  setup({
    sessions: [session('2027-01-01'), session('2027-01-02', 'OPEN', 'AM'), session('2027-01-02', 'OPEN', 'PM'), session('2027-01-03'), session('2027-01-09', 'BLACKOUT')],
    prices: [{ serviceDate: '2027-01-02', slotKey: 'PM', prices: { ADULT: '1200' } }, { serviceDate: '2027-01-03', slotKey: 'DATE', prices: { ADULT: '700' } }],
  });
  const edit = vi.fn();
  render(<VendorCalendarV2 productId="qa" locked={false} onEditPlan={edit} />);
  await loaded();
  expect(screen.queryByRole('group', { name: 'Calendar rate plans' })).toBeNull();
  expect(screen.getByText('Valid on every day')).toBeVisible();
  expect(screen.getByText(/Blackouts · 09-01-27 – 10-01-27/)).toBeVisible();
  expect(button('Previous month')).toBeDisabled();
  expect(button(/Fri, 1 Jan, 2027/)).toBeDisabled();
  expect(button(sat)).toHaveAttribute('data-rate', 'peak');
  expect(button(sat)).toHaveTextContent('₹850+');
  expect(button(sat)).toHaveTextContent('20 spots');
  expect(button(/^Sun, 3 Jan, 2027/)).toHaveAttribute('data-rate', 'low');
  expect(button(/Sat, 9 Jan, 2027/)).toHaveTextContent('Blackout');
  expect(screen.getByText(/Price shown for Adult/)).toBeVisible();
  click('Change in rate plan');
  expect(edit).toHaveBeenCalledWith('A');
});

it('fills from each normal price without compounding, skipping blackouts and respecting dates with different rates', async () => {
  const { writes } = setup({
    versions: [base('2027-01-03', '1000'), base('2027-01-01', '850')],
    prices: [{ serviceDate: '2027-01-02', slotKey: 'DATE', prices: { ADULT: '900' } }],
  });
  render(<VendorCalendarV2 productId="qa" locked={false} />);
  await loaded();
  click('Weekends');
  expect(screen.getByText('2 dates selected')).toBeVisible();
  expect(screen.getByText('08:00–17:00')).toBeVisible();
  expect(screen.getByLabelText('Spots · Day')).toHaveValue(12);
  expect(screen.getByLabelText('Open · Day')).toBeChecked();
  expect(screen.getByText(/Each category keeps its own MRP/)).toBeVisible();
  click('Fill below'); click('Fill below');
  expect(screen.getByText('₹1,020 – ₹1,200')).toBeVisible();
  click('Apply to selected dates');
  await screen.findByText('Calendar changes saved.');
  expect(writes).toEqual([{ path: calendarPath, body: { edits: [
    { date: '2027-01-02', slot: 'DATE', pricePatch: { ADULT: '1020' } },
    { date: '2027-01-03', slot: 'DATE', pricePatch: { ADULT: '1200' } },
  ] } }]);
  expect(screen.queryByText('2 dates selected')).toBeNull();
});

it('keeps individual dates across months, applies only the edited capacity and clears selection on a plan switch', async () => {
  const { writes } = setup({}, 2);
  render(<VendorCalendarV2 productId="qa" locked={false} />);
  await loaded();
  click(sat); click('Next month');
  await screen.findByText('February 2027');
  click(/Mon, 1 Feb, 2027/);
  expect(screen.getByText('02-01-27 – 01-02-27')).toBeInTheDocument();
  change('Spots · Day', '14');
  click('Apply to selected dates');
  await screen.findByText('Calendar changes saved.');
  expect(writes[0].body).toEqual({ edits: [
    { date: '2027-01-02', slot: 'DATE', capacity: 14 },
    { date: '2027-02-01', slot: 'DATE', capacity: 14 },
  ] });
  click('All open days'); click('Tour B');
  await screen.findByText('Changes for Tour B');
  expect(screen.queryByText('1 date selected')).toBeNull();
});

it('resets all changes for one date together and leaves other dates in place', async () => {
  const { writes } = setup({
    stock: [{ serviceDate: '2027-01-02', slotKey: '*', closed: true, capacity: null }],
    prices: ['2027-01-02', '2027-01-03'].map(serviceDate => ({ serviceDate, slotKey: 'DATE', prices: { ADULT: '820' } })),
  });
  render(<VendorCalendarV2 productId="qa" locked={false} />);
  await loaded();
  click('Reset Sat, 2 Jan, 2027');
  await screen.findByText('Selected dates reset to normal.');
  expect(writes[0].body).toEqual({ edits: ['*', 'DATE'].map(slot => ({ date: '2027-01-02', slot, prices: {}, closed: false, capacity: null })) });
});

it('retains input on a server validation error and clears only the price when restored to normal', async () => {
  const { request, writes } = setup({ prices: [{ serviceDate: '2027-01-02', slotKey: 'DATE', prices: { ADULT: '800' } }] });
  render(<VendorCalendarV2 productId="qa" locked={false} />);
  await loaded();
  click(sat);
  change('Adult price · Day', '1500');
  request.mockRejectedValueOnce(new ApiError(400, 'Price above MRP', undefined, { field: 'price', slot: 'DATE', ticket: 'ADULT' }));
  click('Apply to selected dates');
  await screen.findByText('Price above MRP');
  expect(screen.getByLabelText('Adult price · Day')).toHaveValue('1500');
  change('Adult price · Day', '850');
  click('Apply to selected dates');
  await screen.findByText('Calendar changes saved.');
  expect(writes[0].body).toEqual({ edits: [{ date: '2027-01-02', slot: 'DATE', pricePatch: { ADULT: null } }] });
});

it('keeps a pending price if the vendor cancels switching plans and offers a non-destructive reopen action', async () => {
  const { writes } = setup({ sessions: [session('2027-01-02', 'CLOSED')], stock: [
    { serviceDate: '2027-01-02', slotKey: '*', closed: true, capacity: 12 },
  ] }, 2);
  render(<VendorCalendarV2 productId="qa" locked={false} />);
  await loaded();
  click(sat);
  change('Adult price · Day', '812');
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  click('Tour B');
  expect(screen.getByLabelText('Adult price · Day')).toHaveValue('812');
  click('Discard edits'); click(sat);
  click('Reopen closed dates');
  await screen.findByText('Whole-day closures removed.');
  expect(writes[0].body).toEqual({ edits: [{ date: '2027-01-02', closed: false }] });
});

it('previews the selling window, restores the calendar on cancel and ignores out-of-period sessions', async () => {
  const { writes } = setup({ effectiveTo: '2027-01-04', exclusiveEnd: true });
  render(<VendorCalendarV2 productId="qa" locked={false} />);
  await loaded();
  expect(button('Selling until')).toHaveTextContent('03-01-27');
  expect(button(/^Mon, 4 Jan, 2027/)).toBeDisabled();
  expect(button(/^Mon, 4 Jan, 2027/)).toHaveTextContent('Closed');
  click('Selling until');
  const picker = within(screen.getByRole('dialog', { name: 'Selling until calendar' }));
  fireEvent.click(picker.getAllByRole('button', { name: '2' }).find(day => !day.hasAttribute('disabled'))!);
  expect(button(/^Sun, 3 Jan, 2027/)).toHaveTextContent('Closed');
  click('Cancel');
  expect(button(/^Sun, 3 Jan, 2027/)).toHaveTextContent('₹850');
  click('All open days');
  expect(screen.getByText('2 dates selected')).toBeVisible();
  expect(writes).toHaveLength(0);
});

it('shows slot start, end and unit capacity and restores the chosen plan', async () => {
  setup({ capacityUnit: 'BOOKING', sessions: [{ ...session('2027-01-02', 'OPEN', 'slot1'), localStartTime: '09:30', localEndTime: '10:15' }] }, 2);
  const onPlanChange = vi.fn();
  const props = { productId: 'qa', locked: false, onPlanChange };
  const first = render(<VendorCalendarV2 {...props} />);
  await loaded();
  click('Tour B');
  expect(onPlanChange).toHaveBeenCalledWith('B');
  first.unmount();
  render(<VendorCalendarV2 {...props} selectedPlanId="B" />);
  await loaded();
  expect(button('Tour B')).toHaveAttribute('aria-pressed', 'true');
  click(sat);
  expect(screen.getByText('09:30')).toBeVisible();
  expect(screen.getByText('→ 10:15')).toBeVisible();
  expect(screen.getByLabelText('Units · 09:30–10:15')).toHaveValue(12);
});

it('keeps the standalone selector and read-only permissions', async () => {
  const { writes } = setup();
  render(<VendorCalendarV2 productId="qa" standalone locked />);
  await loaded();
  expect(screen.getByLabelText('Calendar rate plan')).toHaveValue('A');
  expect(screen.queryByLabelText('Selling until')).toBeNull();
  click('Weekends');
  expect(button('Block selected dates')).toBeDisabled();
  expect(button('Fill below')).toBeDisabled();
  expect(writes).toHaveLength(0);
});

it('saves the validated selling dates with Save draft and persists a slot edit on Next without touching the revision', async () => {
  const { product, writes } = setup();
  render(<ExperienceWizardModal product={product} fullPage onDone={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /4. Rates & availability/ }));
  await loaded();
  expect(screen.getByText(/No date changes yet/)).toBeVisible();
  expect(button('Selling until')).toHaveTextContent('30-06-27');
  click('Selling until');
  const picker = within(screen.getByRole('dialog', { name: 'Selling until calendar' }));
  expect(within(picker.getByRole('combobox', { name: 'Selling until year' })).queryByRole('option', { name: '2026' })).toBeNull();
  expect(writes).toHaveLength(0);
  fireEvent.change(picker.getByRole('combobox', { name: 'Selling until month' }), { target: { value: '6' } });
  fireEvent.click(picker.getByRole('button', { name: '31' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
  await screen.findByText('Selling dates saved.');
  expect(writes).toEqual([{ path: calendarPath + '/selling-period', body: { from: '2027-01-01', through: '2027-07-31', expectedVersion: 3 } }]);
  click(sat);
  expect(screen.getByLabelText('Adult price · Day')).toHaveValue('850');
  change('Adult price · Day', '-5');
  click('Next →');
  expect(await screen.findByText(/Enter a price with up to two decimal places/)).toBeVisible();
  expect(button(/Skip, use normal/)).toBeDisabled();
  change('Adult price · Day', '715.50');
  click('Next →');
  await waitFor(() => expect(screen.queryByText('January 2027')).toBeNull());
  expect(writes[1]).toEqual({ path: calendarPath, body: { edits: [{ date: '2027-01-02', slot: 'DATE', pricePatch: { ADULT: '715.50' } }] } });
  expect(writes).toHaveLength(2);
});
