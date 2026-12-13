import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminVendorNotes from './AdminVendorNotes';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('keeps the same vendor note request when a save is retried', async () => {
  const path = '/admin/vendors/vendor-1/notes';
  let writes = 0;
  const request = vi.spyOn(api, 'request').mockImplementation(async (url, init) => {
    expect(url).toBe(path);
    if (init?.method !== 'POST') return { items: [], nextBefore: null } as never;
    if (++writes === 1) throw new Error('Connection closed. Try again.');
    return { id: 'note-1', note: 'Follow up on the updated opening hours.', authorName: 'Priya Nair', createdAt: '2026-12-13T08:00:00Z' } as never;
  });
  render(<AdminVendorNotes vendorId="vendor-1" />);
  await screen.findByText('No staff notes recorded.');
  fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Staff note' }), { target: { value: 'Follow up on the updated opening hours.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection closed. Try again.');
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Vendor note saved.');
  expect(screen.getByText('Follow up on the updated opening hours.')).toBeVisible();
  expect(screen.getByText(/Priya Nair/)).toBeVisible();
  const bodies = request.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => init?.body);
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toBe(bodies[0]);
});
