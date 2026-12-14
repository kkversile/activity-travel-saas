import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../api';
import ExperienceWizardModal from './ExperienceWizardModal';
import { durationCorrection } from './productEntryErrors';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('shows the duration correction inline, focuses its input and preserves the rejected value', async () => {
  const draft: any = { id: 'r1', productId: 'p1', status: 'DRAFT', productName: 'Harbour walk', type: 'ACTIVITY', subType: 'EXPERIENCE', durationUnit: 'HOURS', durationValue: '2' };
  const product: any = { id: 'p1', tenantId: 't1', productCode: 'PRD-1', currency: 'INR', status: 'DRAFT', revisions: [draft], variants: [] };
  vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
    if (options?.method === 'PATCH') throw new ApiError(400, '“0” is not a valid duration_value.', 'PRODUCT_ENTRY_INVALID', [{ field: 'durationValue', correction: 'Enter a number greater than 0.' }]);
    if (path === '/products/p1') return product as never;
    if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    return [] as never;
  });
  render(<ExperienceWizardModal product={product} fullPage adminContext onDone={vi.fn()} onChanged={vi.fn()} />);
  const input = await screen.findByRole('spinbutton', { name: 'Duration value' });
  await waitFor(() => expect(input).toHaveValue(2));
  fireEvent.change(input, { target: { value: '0' } }); fireEvent.click(screen.getAllByRole('button', { name: 'Save draft' })[0]);
  await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
  expect(input).toHaveAccessibleDescription(durationCorrection); expect(input).toHaveValue(0);
  await waitFor(() => expect(input).toHaveFocus());
  expect(screen.queryByText(/duration_value/)).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: '2.5' } });
  expect(input).not.toHaveAttribute('aria-invalid', 'true');
});
