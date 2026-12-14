import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../api';
import SuggestedPhotos from './SuggestedPhotos';

const photos = ['Garden', 'Plantation', 'Hills'].map(title => ({ id: title, title, license: 'CC0',
  previewUrl: 'https://thumb.wikimedia.org/' + title, sourceUrl: 'https://commons.wikimedia.org/' + title,
  width: 1800, height: 1200 }));
const results = { photos, matched: 'Munnar tea' };
const web = { photos: [photos[2]], references: [{ title: 'Studio photo', sourceUrl: 'https://example.org/tea' }], matched: 'Munnar tea' };
afterEach(() => vi.restoreAllMocks());

it('keeps photo confirmation separate and sends only the chosen IDs with the selected cover', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce(results).mockResolvedValueOnce(web);
  const onChange = vi.fn();
  render(<SuggestedPhotos title="Walk" city="Munnar" disabled={false} initialQuery="Tea" onChange={onChange} />);
  fireEvent.click(await screen.findByLabelText('Select photo Garden'));
  expect(request.mock.calls[1][0]).toBe('/activity-ai/photos/web-search');
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({ activity: 'Walk', query: 'Tea', city: 'Munnar' });
  expect(screen.getByText('AI match · Suggested cover')).toBeVisible();
  expect(screen.getAllByLabelText('Select photo Hills')).toHaveLength(1);
  expect(screen.queryByLabelText('Select photo Studio photo')).toBeNull();
  fireEvent.click(screen.getByText('Reference only (1)'));
  expect(screen.getByRole('link', { name: /Studio photo/ })).toHaveAttribute('href', 'https://example.org/tea');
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

const licensed = { ...photos[1], id: 'web:licensed', title: 'Estate', license: 'Vendor permission',
  web: { proof: 'signed', imageUrl: 'https://photo.example/estate.jpg' } };
const licensedResults = { ...web, photos: [licensed] };

it('requires a fresh confirmation after credit or selection changes for a mixed AI gallery', async () => {
  vi.spyOn(api, 'request').mockResolvedValueOnce(results).mockResolvedValueOnce(licensedResults);
  const onChange = vi.fn();
  render(<SuggestedPhotos title="Walk" city="Munnar" initialQuery="Tea" disabled={false} onChange={onChange} />);
  fireEvent.click(await screen.findByLabelText('Select photo Estate'));
  const confirmation = screen.getByRole('checkbox', { name: /commercially/ });
  expect(confirmation).not.toBeChecked();
  fireEvent.click(confirmation);
  fireEvent.change(screen.getByLabelText('Photo credit 1'), {target:{value:'Studio'}});
  expect(confirmation).not.toBeChecked();
  fireEvent.click(confirmation);
  fireEvent.click(screen.getByLabelText('Select photo Garden'));
  expect(confirmation).not.toBeChecked();
  fireEvent.click(confirmation);
  expect(onChange).toHaveBeenLastCalledWith({ids:['web:licensed','Garden'], coverId:'web:licensed', confirmed:true,
    web:[{id:'web:licensed', proof:'signed', credit:'Studio'}]});
});

it('enforces web photo confirmation for manual imports and sends proof with the selected cover', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce(results).mockResolvedValueOnce(licensedResults)
    .mockResolvedValueOnce({ added: 2 });
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(<SuggestedPhotos title="Tea" city="Munnar" disabled={false}
    manual={{revisionId:'r',hasCover:false,sources:[],onBusy:vi.fn(),refresh}} />);
  fireEvent.click(screen.getByText('Find photos online'));
  fireEvent.click(await screen.findByLabelText('Select photo Garden'));
  fireEvent.click(screen.getByLabelText('Select photo Estate'));
  fireEvent.click(screen.getByLabelText('Set cover Estate'));
  const add = screen.getByText('Add selected photos');
  expect(add).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name:/commercially/ }));
  fireEvent.click(add);
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toEqual({revisionId:'r', ids:['Garden','web:licensed'],
    confirmed:true, coverId:'web:licensed', web:[{id:'web:licensed',proof:'signed'}]});
});

it('keeps a selection and its file order when AI results arrive late', async () => {
  let finish!: (value: typeof web) => void;
  const pending = new Promise<typeof web>(resolve => { finish = resolve; });
  vi.spyOn(api, 'request').mockResolvedValueOnce({ ...results, photos: photos.slice(0, 2) }).mockReturnValueOnce(pending);
  const onChange = vi.fn();
  render(<SuggestedPhotos title="Walk" city="Munnar" disabled={false} initialQuery="Tea" onChange={onChange} />);
  fireEvent.click(await screen.findByLabelText('Select photo Garden'));
  finish({ ...web, photos: [photos[2], photos[0]] });
  await screen.findByLabelText('Select photo Hills');
  expect(screen.getAllByLabelText(/^Select photo /).map(el => el.getAttribute('aria-label')))
    .toEqual(['Select photo Garden', 'Select photo Plantation', 'Select photo Hills']);
  expect(screen.getByLabelText('Select photo Garden')).toHaveAttribute('aria-pressed', 'true');
  expect(onChange).toHaveBeenLastCalledWith({ ids: ['Garden'], coverId: 'Garden', confirmed: false });
});

it('keeps the gallery usable when OpenAI is unavailable', async () => {
  vi.spyOn(api, 'request').mockResolvedValueOnce(results).mockRejectedValueOnce(new Error('Search unavailable.'));
  render(<SuggestedPhotos title="Walk" city="Munnar" disabled={false} initialQuery="Tea" />);
  expect(await screen.findByText(/Search unavailable/)).toBeVisible();
  expect(screen.getByLabelText('Select photo Garden')).toBeEnabled();
});

it('preserves the prior manual cover by default and refreshes after import', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce({ ...results, photos: photos.slice(0, 2) })
    .mockResolvedValueOnce(web).mockResolvedValueOnce({ added: 1 });
  const refresh = vi.fn().mockResolvedValue(undefined);
  render(<SuggestedPhotos title="Tea" city="Munnar" disabled={false}
    manual={{ revisionId: 'r', hasCover: true, sources: [photos[1].sourceUrl], onBusy: vi.fn(), refresh }} />);
  fireEvent.click(screen.getByText('Find photos online'));
  expect(await screen.findByLabelText('Select photo Plantation')).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Select photo Hills'));
  const add = screen.getByText('Add selected photos');
  expect(add).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(add);
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(request.mock.calls[1][0]).toBe('/activity-ai/photos/web-search');
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toEqual({ ids: ['Hills'], revisionId: 'r', confirmed: true });
});
