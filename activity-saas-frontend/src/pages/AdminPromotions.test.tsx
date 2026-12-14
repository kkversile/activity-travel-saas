import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminPromotions from './AdminPromotions';

afterEach(() => vi.restoreAllMocks());

it('submits the early-bird condition, chosen weekdays and inclusive activity dates', async () => {
  let saved = false;
  const row = {
    id: 'promo-1', publicCode: 'PRM-0001', name: 'Early bird weekday offer', productId: 'product-1',
    productName: 'Kayaking', productCode: 'ACT-0001', vendorName: 'Sea Breeze', promotionType: 'EARLY_BIRD',
    discountPercent: 10, conditionValue: 15, validWeekdays: ['MON', 'TUE'], startsAt: '2027-01-04T00:00:00Z',
    endsAt: '2027-01-04T23:59:59.999Z', bookings: 0, active: true,
  };
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path === '/admin/products?limit=100') return { items: [{ id: 'product-1', name: 'Kayaking', vendor: { name: 'Sea Breeze' } }] } as never;
    if (path === '/admin/promotions' && options?.method === 'POST') {
      saved = true;
      return row as never;
    }
    if (path === '/admin/promotions' && saved) return [row] as never;
    return [] as never;
  });
  render(<AdminPromotions />);
  fireEvent.click(screen.getByRole('button', { name: '+ New vendor promotion' }));
  const form = within(screen.getByRole('form', { name: 'New vendor promotion' }));
  await form.findByRole('option', { name: 'Sea Breeze · Kayaking' });
  fireEvent.change(form.getByLabelText('Product'), { target: { value: 'product-1' } });
  fireEvent.change(form.getByLabelText('Name'), { target: { value: row.name } });
  fireEvent.change(form.getByLabelText('Promotion type'), { target: { value: 'EARLY_BIRD' } });
  const condition = form.getByRole('spinbutton', { name: 'Minimum days ahead' });
  expect(condition).toBeRequired();
  fireEvent.change(condition, { target: { value: '15' } });
  fireEvent.change(form.getByLabelText('Discount %'), { target: { value: '10' } });
  for (const label of ['First activity date', 'Last activity date']) {
    fireEvent.click(form.getByRole('button', { name: label }));
    const panel = screen.getByRole('dialog', { name: label + ' calendar' });
    const calendar = within(panel);
    fireEvent.change(calendar.getByLabelText(label + ' year'), { target: { value: '2027' } });
    fireEvent.change(calendar.getByLabelText(label + ' month'), { target: { value: '0' } });
    fireEvent.click(panel.querySelector('[data-day="2027-01-04"]')!);
  }
  fireEvent.click(form.getByRole('checkbox', { name: /^Mon$/ }));
  fireEvent.click(form.getByRole('checkbox', { name: /^Tue$/ }));
  fireEvent.click(form.getByRole('button', { name: 'Create promotion' }));
  expect(await screen.findByText('Early bird weekday offer (PRM-0001) created.')).toBeVisible();
  const post = request.mock.calls.find(([path, options]) => path === '/admin/promotions' && options?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    productId: 'product-1', name: row.name, promotionType: 'EARLY_BIRD', discountPercent: 10, conditionValue: 15,
    startsAt: '2027-01-04', endsAt: '2027-01-04', validWeekdays: ['MON', 'TUE'],
  });
  expect(await screen.findByText('10% off · booked 15+ days ahead · Mon, Tue')).toBeVisible();
});
