import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import AdminLocations from './AdminLocations';
import { api } from './api';

vi.mock('./api', () => ({ api: { request: vi.fn() } }));
afterEach(cleanup);

it('pages, filters and manages shared locations', async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const options = {
    states: [{ state: 'Kerala', stateCode: 'IN-KL' }],
    category: ['Museum'],
    source: ['Admin'],
    addressPrecision: ['Admin supplied address'],
    pinType: ['Admin supplied point'],
    count: 21000,
  };
  const record = {
    id: 'test-1',
    name: 'Museum A',
    category: 'Museum',
    address: 'Kochi, Kerala',
    state: 'Kerala',
    stateCode: 'IN-KL',
    locality: 'Kochi',
    source: 'Admin',
    aliases: [],
    sourceUrl: 'https://example.org',
    lat: 10,
    lon: 76,
    addressPrecision: 'Admin supplied address',
    version: 'abc',
  };
  const calls: string[] = [];
  vi.mocked(api.request).mockImplementation(async (path, init) => {
    const url = new URL(path, 'https://example.org');
    if (url.pathname.endsWith('/filters')) return options;
    if (init?.method) {
      calls.push(init.method);
      if (init.method !== 'POST') expect(init.headers).toEqual({ 'If-Match': 'abc' });
      return record;
    }
    const page = Number(url.searchParams.get('page'));
    return {
      total: 21000,
      items: [{ ...record, name: page === 1 ? 'Museum A' : 'Museum B' }],
      page,
      size: 25,
    };
  });
  render(<AdminLocations />);
  const button = (name: string) => screen.getByRole('button', { name });
  const click = (name: string) => fireEvent.click(button(name));
  await screen.findByText('Museum A');
  click('Next page');
  await screen.findByText('Museum B');
  fireEvent.change(screen.getByLabelText('State / UT'), { target: { value: 'Kerala' } });
  await screen.findByText('Museum A');
  fireEvent.change(screen.getByLabelText('Search locations'), { target: { value: 'Kochi' } });
  await waitFor(() =>
    expect(api.request).toHaveBeenCalledWith(
      expect.stringContaining('q=Kochi&state=Kerala'),
      expect.anything(),
    ),
  );
  click('Museum A');
  expect(screen.getByText('test-1')).toBeTruthy();
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Edit' }));
  fireEvent.change(screen.getByLabelText('Location name'), { target: { value: 'Updated Museum' } });
  click('Save location');
  await screen.findByText(/Location updated/);
  click('Delete');
  click('Delete location');
  await screen.findByText(/Location deleted/);
  click('+ Add location');
  const dialog = within(screen.getByRole('dialog'));
  for (const [label, value] of Object.entries({
    'Location name': 'New Museum',
    Category: 'Museum',
    'State / UT': 'IN-KL',
    Locality: 'Kochi',
    Address: 'Kochi, Kerala',
    Latitude: '10',
    Longitude: '76',
    'Source URL': 'https://example.org',
  })) {
    fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  }
  click('Save location');
  await screen.findByText(/Location added/);
  expect(calls).toEqual(['PUT', 'DELETE', 'POST']);
});
