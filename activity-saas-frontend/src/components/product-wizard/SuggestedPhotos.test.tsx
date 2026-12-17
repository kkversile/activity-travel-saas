import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../api';
import { photoLookup } from './photo-search-request';
import SuggestedPhotos from './SuggestedPhotos';

const photos = ['Garden', 'Plantation', 'Hills'].map(title => ({ id: title, title, license: 'CC0',
  previewUrl: 'https://thumb.wikimedia.org/' + title, sourceUrl: 'https://commons.wikimedia.org/' + title,
  width: 1800, height: 1200 }));
const results = { photos, matched: 'Munnar tea' };
const web = { photos: [photos[2]], references: [{ title: 'Studio photo', sourceUrl: 'https://example.org/tea' }], matched: 'Munnar tea' };
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('keeps photo confirmation separate and sends only the chosen IDs with the selected cover', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValueOnce(results)
    .mockResolvedValueOnce({ ...web, photos:[{ ...photos[2], description:'Tea in Munnar' }] });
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

it.each(['manual', 'ai'])('prioritizes open licences in %s even if unverified results arrived first', async flow => {
  let finish!: (value: typeof results) => void;
  const pending = new Promise<typeof results>(resolve => { finish = resolve; });
  const manual = { revisionId:'r', hasCover:false, sources:[], onBusy:vi.fn(), refresh:vi.fn() };
  vi.spyOn(api, 'request').mockReturnValueOnce(pending).mockResolvedValueOnce(licensedResults);
  render(<SuggestedPhotos title="Munnar Tea Estate Walk" city="Munnar" disabled={false}
    {...(flow === 'manual' ? { manual } : { initialQuery:'Munnar Tea Estate Walk' })} />);
  if (flow === 'manual') fireEvent.click(screen.getByText('Find photos online'));
  expect(await screen.findByText('Commercial rights unverified')).toBeVisible();
  expect(screen.queryByText(/Suggested cover/)).toBeNull();
  fireEvent.click(screen.getByLabelText('Select photo Estate'));
  finish({ ...results, photos: [{ ...photos[0], title:'Tea garden in Munnar' }] });
  expect(await screen.findByText('Commercial reuse · CC0')).toBeVisible();
  expect(screen.getAllByLabelText(/^Select photo /)[0]).toHaveAttribute('aria-label','Select photo Tea garden in Munnar');
  expect(screen.getByText('Suggested cover')).toBeVisible();
  expect(screen.getByLabelText('Set cover Estate')).toBeDisabled();
  expect(screen.getByRole('checkbox')).not.toBeChecked();
});

it('retries a restart and a gateway interruption with the original search only', async () => {
  vi.useFakeTimers();
  const call = vi.spyOn(api, 'request')
    .mockRejectedValueOnce(new ApiError(503, 'Restarting', 'PHOTO_SEARCH_RESTARTING'))
    .mockRejectedValueOnce(new ApiError(502, 'Bad Gateway')).mockResolvedValueOnce(web);
  const lookup = photoLookup('web-search', { query: 'Tea' }, new AbortController().signal);
  await vi.runAllTimersAsync();
  expect(await lookup).toEqual(web);
  expect(call).toHaveBeenCalledTimes(3);
  expect(call.mock.calls[0]).toEqual(call.mock.calls[2]);
});

it('cancels pending retries and does not retry provider, quota or permission errors', async () => {
  vi.useFakeTimers();
  const call = vi.spyOn(api, 'request').mockRejectedValueOnce(new ApiError(502, 'Bad Gateway'));
  const controller = new AbortController();
  const pending = photoLookup('search', {}, controller.signal);
  await vi.advanceTimersByTimeAsync(10);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name:'AbortError' });
  for (const status of [403, 429, 503]) {
    call.mockRejectedValueOnce(new ApiError(status, 'Unavailable'));
    await expect(photoLookup('web-search', {}, new AbortController().signal)).rejects.toMatchObject({status});
  }
  expect(call).toHaveBeenCalledTimes(4);
});

it('bounds gateway retries and replaces raw proxy errors with a useful message', async () => {
  vi.useFakeTimers();
  const call = vi.spyOn(api, 'request').mockRejectedValue(new ApiError(502, 'Bad Gateway'));
  const assertion = expect(photoLookup('web-search', {}, new AbortController().signal)).rejects.toThrow('interrupted');
  await vi.runAllTimersAsync();
  await assertion;
  expect(call).toHaveBeenCalledTimes(3);
});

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

it.each(['manual', 'ai'])('suggests the local houseboat over canal scenery and unverified hits in %s', async flow => {
  const title = 'Alleppey Houseboat Cruise';
  const manual = { revisionId:'r', hasCover:false, sources:[], onBusy:vi.fn(), refresh:vi.fn() };
  const canal = { ...photos[0], title:'Alleppey canals' };
  const close = { ...photos[1], title:'House boat 1', description:'Houseboat near Alleppey, Kerala, India' };
  const wide = { ...close, id:'wide', title:'House boat 2', width:3008, height:1339 };
  let finish!: (value: unknown) => void;
  vi.spyOn(api, 'request').mockResolvedValueOnce({ photos:[canal], matched:title })
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(<SuggestedPhotos title={title} city="Alappuzha" disabled={false}
    {...(flow === 'manual' ? { manual } : { initialQuery:'Alleppey houseboat backwaters' })} />);
  if (flow === 'manual') fireEvent.click(screen.getByText('Find photos online'));
  await screen.findByText('Alleppey canals');
  expect(screen.queryByText(/Suggested cover/)).toBeNull();
  finish({ ...web, photos:[{ ...licensed, title }, wide, close] });
  const badge = await screen.findByText('AI match · Suggested cover');
  expect(badge.closest('article')).toHaveTextContent('House boat 1');
  expect(screen.getAllByLabelText(/^Select photo /).slice(0,2).map(el => el.getAttribute('aria-label')))
    .toEqual(['Select photo House boat 1', 'Select photo House boat 2']);
});
