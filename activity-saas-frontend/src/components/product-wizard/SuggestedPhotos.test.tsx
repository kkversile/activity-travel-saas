import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../api';
import SuggestedPhotos from './SuggestedPhotos';

const photos = ['Garden', 'Plantation', 'Hills'].map(title => ({ id: title, title, license: 'CC0',
  previewUrl: 'https://thumb.wikimedia.org/' + title, sourceUrl: 'https://commons.wikimedia.org/' + title,
  width: 1800, height: 1200 }));
const results = { photos, matched: 'Munnar tea' };
afterEach(() => vi.restoreAllMocks());

it('keeps photo confirmation separate and sends only the chosen IDs with the selected cover', async () => {
  vi.spyOn(api, 'request').mockResolvedValue(results);
  const onChange = vi.fn();
  render(<SuggestedPhotos title="Walk" city="Munnar" disabled={false} initialQuery="Tea" onChange={onChange} />);
  fireEvent.click(await screen.findByLabelText('Select photo Garden'));
  expect(onChange).toHaveBeenLastCalledWith({ ids: ['Garden'], coverId: 'Garden', confirmed: false });
  fireEvent.click(screen.getByLabelText('Select photo Hills'));
  fireEvent.click(screen.getByLabelText('Set cover Hills'));
  fireEvent.click(screen.getByRole('checkbox'));
  expect(onChange).toHaveBeenLastCalledWith({ ids: ['Garden', 'Hills'], coverId: 'Hills', confirmed: true });
  fireEvent.click(screen.getByLabelText('Select photo Hills'));
  expect(onChange).toHaveBeenLastCalledWith({ ids: ['Garden'], coverId: 'Garden', confirmed: false });
  fireEvent.click(screen.getByText('Clear selection'));
  expect(onChange).toHaveBeenLastCalledWith(undefined);
});

it('preserves the prior manual cover by default and refreshes after import', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce(results).mockResolvedValueOnce({ added: 1 });
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(<SuggestedPhotos title="Tea" city="Munnar" disabled={false}
    manual={{ revisionId: 'r', hasCover: true, sources: [photos[1].sourceUrl], onBusy: vi.fn(), refresh }} />);
  fireEvent.click(screen.getByText('Find photos online'));
  expect(await screen.findByLabelText('Select photo Plantation')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Select photo Garden'));
  const add = screen.getByText('Add selected photos');
  expect(add).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(add);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({ ids: ['Garden'], revisionId: 'r', confirmed: true });
});
