import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminCatalogue from './AdminCatalogue';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('opens the Catalogue sign-up guide and changes eligibility from the category row', async () => {
  const category = { id: 'adventure', code: 'ADVENTURE', name: 'Adventure', subcategories: [] };
  const option = { id: category.id, categoryId: category.id, status: true };
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/vendor/activity-categories') return [category] as never;
    if (path === '/admin/registration-offer-types') return { items: [option] } as never;
    if (path === '/admin/registration-offer-types/adventure') return { items: [{ ...option, status: false }] } as never;
    return { categories: {}, destinations: [] } as never;
  });

  render(<AdminCatalogue initialSignup canManageSignup canManageDestinations={false} canEditMapping={false} />);
  expect(screen.getByText('Vendor sign-up and owner invitations use the Categories list.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Choose categories for sign-up' }));
  const name = 'Show Adventure at sign-up';
  const toggle = await screen.findByRole('switch', { name, checked: true });
  fireEvent.click(toggle);
  await waitFor(() => expect(screen.getByRole('switch', { name, checked: false })).toBeEnabled());
  expect(request).toHaveBeenCalledWith('/admin/registration-offer-types/adventure', {
    method: 'PATCH', body: JSON.stringify({ status: false }),
  });
});

it('shows a retired guide language in the review and restores the shared choice', async () => {
  let active = false;
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path === '/vendor/activity-categories' || path === '/admin/catalogue/taxonomy') return [] as never;
    if (path === '/product-entry/reference') return { destinations: [], guideLanguages: active ? ['Spanish'] : [] } as never;
    if (path === '/product-entry/availability/language') return [{ key: 'spanish', name: 'Spanish', active }] as never;
    if (path.endsWith('/usage?key=spanish')) return { name: 'Spanish', active, used: false,
      counts: { drafts: 0, published: 0, historical: 0, vendors: 0 } } as never;
    if (path.endsWith('/language/status') && options?.method === 'PATCH') {
      active = true;
      return { active } as never;
    }
    return { categories: {}, destinations: [] } as never;
  });
  render(<AdminCatalogue canManageDestinations canManageSignup={false} canEditMapping={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Languages' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add language' })).toBeEnabled());
  expect(screen.queryByText('Spanish')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Include retired entries' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Check usage of Spanish' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Spanish usage' }));
  expect(await dialog.findByText('This entry is retired.')).toBeVisible();
  expect(dialog.queryByText('Vendor profiles')).not.toBeInTheDocument();
  fireEvent.change(dialog.getByLabelText('Reason for restoration'), { target: { value: 'Tour guides requested it' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Restore entry' }));
  expect(await screen.findByText('Spanish restored.')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Include retired entries' }));
  expect(await screen.findByRole('button', { name: 'Check usage of Spanish' })).toBeVisible();
  expect(request).toHaveBeenCalledWith('/product-entry/availability/language/status', {
    method: 'PATCH', body: JSON.stringify({ active: true, key: 'spanish', reason: 'Tour guides requested it' }),
  });
});

it('shows historical blockers and retires an unused sub-category through the review', async () => {
  const unused = { id: 'unused', code: 'CAMPING', name: 'Camping', active: true };
  const used = { id: 'used', code: 'TREKKING', name: 'Trekking', active: true };
  const category = { id: 'outdoors', code: 'ADVENTURE', name: 'Adventure', active: true,
    subcategories: [used, unused], mmtCategoryCode: 'ADVENTURE' };
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path === '/vendor/activity-categories' || path === '/admin/catalogue/taxonomy') return [category] as never;
    if (path.includes('/usage?subcategoryId=')) {
      const item = path.endsWith('subcategoryId=used') ? used : unused;
      return { ...item, parentActive: true, used: item === used, revisions: item === used ? [
        { productId: 'p-1', revisionId: 'r-2', productName: 'Forest trail', productCode: 'VY-P-1', version: 2, status: 'SUPERSEDED', canOpen: true },
        { productId: 'p-2', revisionId: 'r-3', productName: 'Old mountain hike', productCode: 'VY-P-2', version: 1, status: 'REJECTED', canOpen: false },
      ] : [],
        counts: { drafts: 0, published: 0, historical: item === used ? 2 : 0, vendors: 0 } } as never;
    }
    if (path.endsWith('/status') && options?.method === 'PATCH') {
      unused.active = false;
      return { id: unused.id, active: false } as never;
    }
    return { categories: {}, destinations: [] } as never;
  });
  render(<AdminCatalogue canManageDestinations canManageSignup={false} canEditMapping={false} canOpenProducts />);
  fireEvent.click(await screen.findByText('2 sub-categories'));
  fireEvent.click(screen.getByRole('button', { name: 'Check usage of Trekking' }));
  const historical = within(await screen.findByRole('dialog', { name: 'Trekking usage' }));
  expect(await historical.findByText('This entry is in use. Retirement is unavailable.')).toBeVisible();
  expect(historical.getByRole('link', { name: 'Forest trail · Revision 2' }))
    .toHaveAttribute('href', import.meta.env.BASE_URL + 'admin/products?productId=p-1&revisionId=r-2');
  expect(historical.getByText('Old mountain hike · Revision 1')).toBeVisible();
  expect(historical.queryByRole('link', { name: /Old mountain hike/ })).not.toBeInTheDocument();
  expect(historical.queryByRole('button', { name: 'Retire entry' })).not.toBeInTheDocument();
  fireEvent.click(historical.getByRole('button', { name: 'Close review' }));
  fireEvent.click(screen.getByRole('button', { name: 'Check usage of Camping' }));
  const available = within(await screen.findByRole('dialog', { name: 'Camping usage' }));
  const retire = await available.findByRole('button', { name: 'Retire entry' });
  expect(retire).toBeDisabled();
  fireEvent.change(available.getByLabelText('Reason for retirement'), { target: { value: 'Seasonal tag cleanup' } });
  fireEvent.click(retire);
  expect(await screen.findByText('Camping retired.')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/admin/catalogue/taxonomy/outdoors/status', {
    method: 'PATCH', body: JSON.stringify({ active: false, subcategoryId: 'unused', reason: 'Seasonal tag cleanup' }),
  });
});

it('shows live usage and searches a canonical destination using its legacy spelling', async () => {
  vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/vendor/activity-categories') return [{
      id: 'water', code: 'WATER_SPORTS_BEACH', name: 'Water sports', mmtCategoryCode: 'WATER_SPORTS',
      subcategories: [{ id: 'kayak', code: 'KAYAKING', name: 'Kayaking' }],
    }] as never;
    const kochi = { country: 'India', state: 'Kerala', city: 'Kochi' };
    if (path === '/product-entry/reference') return {
      destinations: [{ ...kochi, city: 'Cochin' }, kochi, { ...kochi, city: 'Munnar' }],
      guideLanguages: ['English', 'Spanish'],
    } as never;
    return { categories: { WATER_SPORTS_BEACH: 2 }, subcategories: { kayak: 1 }, languages: { english: 2 },
      destinations: [{ ...kochi, products: 2, vendors: 1 }, { ...kochi, city: 'Munnar', products: 0, vendors: 1 }] } as never;
  });
  render(<AdminCatalogue canManageDestinations={false} canManageSignup={false} canEditMapping={false} />);
  const category = await screen.findByRole('row', { name: /Water sports/ });
  expect(await within(category).findByText('1 live product')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Destinations' }));
  const munnar = await screen.findByRole('row', { name: /Munnar.*Kerala India 0 1/ });
  expect(munnar).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search city' }), { target: { value: 'Cochin' } });
  expect(screen.getAllByRole('row', { name: /Kochi.*Kerala India 2 1/ })).toHaveLength(1);
  expect(munnar).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Languages' }));
  expect(await screen.findByText('2 live products')).toBeVisible();
  expect(screen.getByText('0 live products')).toBeVisible();
});

it('adds a guide language and displays it after reading back the shared catalogue', async () => {
  const languages = ['English', 'Russian'];
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, init) => {
    if (path === '/product-entry/reference') return { destinations: [], guideLanguages: [...languages] } as never;
    if (path === '/product-entry/guide-languages') {
      const { name } = JSON.parse(String(init?.body));
      languages.push(name);
      return { languages, added: true } as never;
    }
    if (path === '/vendor/activity-categories') return [] as never;
    return { categories: {}, destinations: [] } as never;
  });

  render(<AdminCatalogue canManageDestinations canManageSignup={false} canEditMapping={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Languages' }));
  await screen.findByText('Russian');
  await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Add language' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Add language' }));
  fireEvent.change(screen.getByLabelText('Language name'), { target: { value: 'Swahili' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save language' }));
  expect(await screen.findByText('Swahili')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/product-entry/guide-languages', { method: 'POST', body: JSON.stringify({ name: 'Swahili' }) });
});

it('opens the category named by the feed issue and saves its mapping', async () => {
  const previousUrl = window.location.href;
  history.replaceState({}, '', '/admin/catalogue?mapCategory=heritage-id&returnProduct=product-1&returnChannel=channel-1');
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/vendor/activity-categories') return [
      { id: 'heritage-id', code: 'LEGACY_HERITAGE', name: 'Heritage walks', mmtCategoryCode: null, subcategories: [] },
      { id: 'other-id', code: 'WATER_SPORTS', name: 'Water sports', mmtCategoryCode: null, subcategories: [] },
    ] as never;
    if (path === '/admin/catalogue/categories/heritage-id/mmt-mapping') {
      return { mmtCategoryCode: 'HERITAGE_WALK', refreshedListings: 2 } as never;
    }
    return { categories: {}, destinations: [] } as never;
  });
  try {
    render(<AdminCatalogue canManageDestinations={false} canManageSignup={false} canEditMapping />);
    const input = await screen.findByRole('textbox', { name: 'MMT code for Heritage walks' });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'heritage_walk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Refreshed 2 MakeMyTrip listings.');
    expect(request).toHaveBeenCalledWith('/admin/catalogue/categories/heritage-id/mmt-mapping', {
      method: 'PATCH', body: JSON.stringify({ code: 'HERITAGE_WALK', previousCode: null }),
    });
    expect(screen.getByRole('link', { name: 'Back to feed errors' })).toHaveAttribute('href', import.meta.env.BASE_URL + 'admin/distribution?section=sync-errors&productId=product-1&channelId=channel-1');
  } finally {
    history.replaceState({}, '', previousUrl);
  }
});
