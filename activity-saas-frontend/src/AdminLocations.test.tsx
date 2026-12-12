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

it('combines all five filters with search and resets to page one without losing the page size', async () => {
  const queries: URLSearchParams[] = [];
  vi.mocked(api.request).mockImplementation(async (path) => {
    const url = new URL(path, 'https://example.org');
    if (url.pathname.endsWith('/filters')) {
      return {
        states: [{ state: 'Kerala', stateCode: 'IN-KL' }],
        category: ['Museum'],
        source: ['OpenStreetMap'],
        addressPrecision: ['Nearby mapped locality'],
        pinType: ['OSM mapped point'],
        count: 21000,
      };
    }
    const query = url.searchParams;
    queries.push(query);
    const size = Number(query.get('size'));
    const page = Number(query.get('page'));
    const empty = query.has('q');
    const items = empty
      ? []
      : Array.from({ length: size }, (_, i) => ({
          id: String((page - 1) * size + i + 1),
          name: 'Venue ' + ((page - 1) * size + i + 1),
          lat: 9.9,
          lon: 76.2,
          sourceUrl: 'https://example.org',
        }));
    return { total: empty ? 0 : 21000, items, size, page };
  });
  render(<AdminLocations />);
  const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  await screen.findByText('1–25 of 21,000');
  change('Rows', '10');
  await screen.findByText('1–10 of 21,000');
  change('Page number', '2100');
  fireEvent.click(screen.getByRole('button', { name: 'Go' }));
  await screen.findByText('20,991–21,000 of 21,000');
  expect(screen.getByText('Venue 21000')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Next page' }).hasAttribute('disabled')).toBe(true);

  change('State / UT', 'Kerala');
  await screen.findByText('1–10 of 21,000');
  change('Category', 'Museum');
  change('Source', 'OpenStreetMap');
  change('Address precision', 'Nearby mapped locality');
  change('Pin type', 'OSM mapped point');
  change('Search locations', '  Kochi & coast  ');
  await screen.findByText(/No locations found/);
  expect(Object.fromEntries(queries[queries.length - 1])).toEqual({
    state: 'Kerala',
    category: 'Museum',
    source: 'OpenStreetMap',
    addressPrecision: 'Nearby mapped locality',
    pinType: 'OSM mapped point',
    q: 'Kochi & coast',
    page: '1',
    size: '10',
  });

  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  await screen.findByText('1–10 of 21,000');
  expect(Object.fromEntries(queries[queries.length - 1])).toEqual({ page: '1', size: '10' });
});
