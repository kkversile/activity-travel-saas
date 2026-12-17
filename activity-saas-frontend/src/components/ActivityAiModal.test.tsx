import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import ActivityAiModal from './ActivityAiModal';

const generated = { generationId: 'AI-TEST-1', model: 'mock', draft: { Basic_Info: [{ product_name: 'Dream Land Fun and Adventure', type: 'ACTIVITY', sub_type: 'Adventure park', city: 'Munnar', state: 'Kerala', country: 'India', short_description: 'Draft' }], Experience: [{ full_description: 'Supplier-confirmed description', highlights: ['Family activity', 'Garden walk', 'Located in Munnar'] }], Options: [{ option_code: 'STANDARD', option_name: 'Standard entry', description: 'Supplier-confirmed option' }], Media: [{ kind: 'IMAGE', url: 'https://images.example.com/park.jpg', source_url: 'https://example.com/park', description: 'Park entrance', requires_review: true }], Rate_Plans: [{ rate_plan_name: 'Do not import this' }], Availability: [{ schedule_name: 'Do not import this' }] }, missingSupplierData: ['Supplier pricing and rate-plan rules'], warnings: [], requiresVerification: ['Meeting point'] };
afterEach(() => vi.restoreAllMocks());

describe('ActivityAiModal', () => {
  it('requires explicit acceptance before saving and saves reviewed content through the AI draft endpoint', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => { if (path === '/activity-ai/generate') return generated as never; if (path === '/activity-ai/save-draft') return { productId: 'p1' } as never; return {} as never; });
    const onSaved = vi.fn(); render(<ActivityAiModal onClose={vi.fn()} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText('Activity name'), { target: { value: 'Dream Land Fun and Adventure' } }); fireEvent.click(screen.getByRole('button', { name: 'Generate draft' }));
    await screen.findByText(/Review and accept the suggestions/);
    expect(screen.getByText(/Add the supplier’s meeting point in the product wizard/)).toBeInTheDocument();
    expect(screen.getByText('Suggested images')).toBeInTheDocument(); expect(screen.getByText('Park entrance')).toBeInTheDocument(); expect(screen.getByAltText('Park entrance')).toBeInTheDocument(); expect(screen.getByRole('link', { name: 'Open source' })).toHaveAttribute('href', 'https://example.com/park');
    expect(screen.getByRole('button', { name: 'Save draft & open product wizard' })).toBeDisabled();
    expect(screen.queryByText('Complete supplier information')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Adult price 1')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Availability capacity 1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Preview draft structure' }));
    expect(await screen.findByText('Existing import preview')).toBeInTheDocument();
    expect(screen.getByText('Rate_Plans: Add at least one rate plan.')).toBeInTheDocument();
    expect(screen.getByText('Availability: Add at least one availability schedule.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Accept Description')); fireEvent.click(screen.getByRole('button', { name: 'Save draft & open product wizard' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('p1'));
    expect(request.mock.calls.some(([path]) => path === '/products/drafts')).toBe(false);
    const save = request.mock.calls.find(([path]) => path === '/activity-ai/save-draft'); expect(save?.[1]?.body).toContain('AI-TEST-1'); expect(save?.[1]?.body).not.toContain('Do not import this'); expect(save?.[1]?.body).not.toContain('Rate_Plans'); expect(save?.[1]?.body).not.toContain('Availability');
  });

  it('accepts every content field and option when Accept all is clicked', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => path === '/activity-ai/generate' ? generated as never : {} as never);
    render(<ActivityAiModal onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Activity name'), { target: { value: 'Dream Land Fun and Adventure' } }); fireEvent.click(screen.getByRole('button', { name: 'Generate draft' }));
    await screen.findByText(/Review and accept the suggestions/);
    fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));
    for (const label of ['Accept Short description', 'Accept Description', 'Accept Highlights', 'Accept Important information', 'Accept Things to carry', 'Accept Safety measures', 'Accept Terms', 'Accept How to redeem', 'Accept Additional information']) expect(screen.getByLabelText(label)).toBeChecked();
    const checkboxes = screen.getAllByRole('checkbox'); expect(checkboxes[checkboxes.length - 1]).toBeChecked();
    const save = screen.getByRole('button', { name: 'Save draft & open product wizard' });
    expect(save).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Highlights'), { target: { value: 'One\nTwo' } });
    expect(screen.getByText(/Use 3 to 6 lines/)).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Highlights'), { target: { value: 'One\nTwo\nThree' } });
    expect(save).toBeEnabled();
  });

  it('keeps reviewed text on a failed refresh and applies only a changed selected field after retry', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce(generated as never)
      .mockRejectedValueOnce(new ApiError(502, 'Provider temporarily unavailable'))
      .mockResolvedValueOnce({ draft: { Experience: [{ full_description: 'A refreshed description', highlights: ['Ignore this'] }] } } as never);
    render(<ActivityAiModal onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Activity name'), { target: { value: 'Cruise' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate draft' }));
    await screen.findByLabelText('Description');
    fireEvent.change(screen.getByLabelText('Highlights'), { target: { value: 'Manual highlights' } });
    fireEvent.click(screen.getByLabelText('Accept Highlights'));
    fireEvent.click(screen.getByLabelText('Accept Description'));
    fireEvent.click(screen.getByLabelText('Regenerate Description'));
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate selected' }));
    await screen.findByText(/Could not regenerate/);
    expect(screen.getByLabelText('Description')).toHaveValue('Supplier-confirmed description');
    expect(screen.getByLabelText('Accept Description')).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate selected' }));
    await screen.findByText('Updated 1 of 1 selected fields.');
    expect(screen.getByLabelText('Description')).toHaveValue('A refreshed description');
    expect(screen.getByLabelText('Accept Description')).not.toBeChecked();
    expect(screen.getByLabelText('Highlights')).toHaveValue('Manual highlights');
    expect(screen.getByLabelText('Accept Highlights')).toBeChecked();
    expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toMatchObject({
      mode: 'REFRESH_DESCRIPTION', selectedFields: ['description'], currentFields: { description: 'Supplier-confirmed description' },
    });
  });

  it('requires a city correction and saves the vendor’s product-type override', async () => {
    const corrected = { city: 'Alappuzha', state: 'Kerala', country: 'India' };
    const request = vi.spyOn(api, 'request').mockRejectedValueOnce(new ApiError(400, 'Confirm the destination', 'AI_DESTINATION_NEEDS_REVIEW', [corrected]))
      .mockResolvedValueOnce({ ...generated, destination: { ...corrected, suppliedCity: corrected.city }, productTypeSuggestion: { type: 'ACTIVITY', subType: 'GUIDED_TOUR', reason: 'Guided cruise' } } as never)
      .mockResolvedValueOnce({ productId: 'p1' } as never);
    render(<ActivityAiModal onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Activity name'), { target: { value: 'Cruise' } });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Alapuzha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Generate draft' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use Alappuzha, Kerala, India' }));
    expect(screen.getByLabelText('City')).toHaveValue('Alappuzha');
    fireEvent.click(screen.getByRole('button', { name: 'Generate draft' }));
    const type = await screen.findByLabelText('Suggested product type');
    expect(type).toHaveValue('ACTIVITY/GUIDED_TOUR');
    fireEvent.change(type, { target: { value: 'TRANSFER/POINT_TO_POINT' } });
    fireEvent.click(screen.getByLabelText('Accept Description'));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft & open product wizard' }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toMatchObject({
      draft: { Basic_Info: [{ type: 'TRANSFER', sub_type: 'POINT_TO_POINT' }] },
      modifiedFields: ['product_type'],
    });
  });
});
