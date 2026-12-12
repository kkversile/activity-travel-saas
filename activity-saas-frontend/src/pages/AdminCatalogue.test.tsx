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
