import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import AdminExperienceMatching from './AdminExperienceMatching';

afterEach(() => vi.restoreAllMocks());

it('shows live weights and lets QC link a suggestion without access to agent accounts', async () => {
  const source = { id: 'source', name: 'Sunset kayak trip', destination: 'Panjim', vendor: { name: 'Vendor A' } };
  const candidate = { id: 'candidate', name: 'Kayak at sunset', destination: 'Panjim', vendor: { name: 'Vendor B' } };
  const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (path.endsWith('/suggestions')) return [{ id: 'suggestion', confidence: 92, source, candidate, existingMasterName: 'Sunset kayak experience' }] as never;
    if (path.includes('/selection-rules')) return { scope: 'GLOBAL', status: 'LIVE', objective: 'MARGIN', priceWeight: 40, ratingWeight: 25,
      reliabilityWeight: 20, inventoryWeight: 10, contractWeight: 5, lockMinutes: 15, allocation: 'WINNER_TAKES_ALL' } as never;
    if (path.endsWith('/decide')) return { canonicalName: 'Sunset kayak experience' } as never;
    if (path === '/admin/agents') throw new Error('Agent permission required');
    if (path.includes('/products?')) return { items: [], pagination: { page: 1, total: 0, totalPages: 1 } } as never;
    return [] as never;
  });
  render(<AdminExperienceMatching canApprove />);
  expect(await screen.findByText('92%')).toBeVisible();
  expect(screen.getByRole('meter', { name: 'Weight for Net margin' })).toHaveAttribute('value', '40');
  fireEvent.click(screen.getByRole('button', { name: 'Link', exact: true }));
  expect(await screen.findByText('Linked Sunset kayak trip to Sunset kayak experience.')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/admin/mapping-suggestions/suggestion/decide', expect.objectContaining({ method: 'POST' }));
  expect(request).not.toHaveBeenCalledWith('/admin/agents');
});
