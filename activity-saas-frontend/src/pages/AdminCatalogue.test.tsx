import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminCatalogue from './AdminCatalogue';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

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
  history.replaceState({}, '', '/admin/catalogue?mapCategory=heritage-id');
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
    fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    expect(await screen.findByRole('status')).toHaveTextContent('Refreshed 2 MakeMyTrip listings.');
    expect(request).toHaveBeenCalledWith('/admin/catalogue/categories/heritage-id/mmt-mapping', {
      method: 'PATCH', body: JSON.stringify({ code: 'HERITAGE_WALK', previousCode: null }),
    });
    expect(screen.getByRole('link', { name: 'Back to feed errors' })).toHaveAttribute('href', import.meta.env.BASE_URL + 'admin/distribution?section=sync-errors');
  } finally {
    history.replaceState({}, '', previousUrl);
  }
});
