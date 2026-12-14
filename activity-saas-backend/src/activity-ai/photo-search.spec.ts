import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { photoMatches } from '../common/suggested-photos';
import { prepareSelection, searchPhotos, webPhotoResults } from './photo-search';

const page = (sha1: string, license = 'CC0') => ({
  pageid: 12, title: 'File:Tea garden.jpg',
  imageinfo: [{
    url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Garden.jpg',
    thumburl: 'https://thumb.wikimedia.org/wikipedia/commons/a/ab/thumb.jpg',
    descriptionurl: 'https://commons.wikimedia.org/wiki/File:Garden.jpg',
    sha1, width: 1800, height: 1200, mime: 'image/jpeg', size: 123456,
    extmetadata: { LicenseShortName: { value: license }, AttributionRequired: { value: 'false' } },
  }],
});
const reply = (...pages: unknown[]) => Response.json({ query: { pages } });

describe('suggested photos', () => {
  afterEach(() => jest.restoreAllMocks());
  it('offers only distinct, eligible, high resolution files', async () => {
    const small = page('b'.repeat(40));
    small.imageinfo[0].width = 400;
    const valid = page('a'.repeat(40));
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply(valid, valid, small, page('c'.repeat(40), 'CC BY-SA')));
    const result = await searchPhotos('Tea walk', 'Munnar');
    expect(result.matched).toBe('munnar tea');
    expect(result.photos).toEqual([expect.objectContaining({ title: 'Tea garden', license: 'CC0' })]);
    expect(result.photos[0]).not.toHaveProperty('original');
  });
  it('retrieves the local subject and ranks before the eight-photo cutoff', async () => {
    const canals = Array.from({ length: 9 }, (_, i) => ({ ...page(String(i).repeat(40)), title:'File:Alleppey canals.jpg' }));
    const boat = { ...page('a'.repeat(40), 'Public domain'), title: 'File:House_boat_1.JPG' };
    Object.assign(boat.imageinfo[0].extmetadata, { ImageDescription:{ value:'<span>Houseboat near Alleppey, Kerala</span>' } });
    const lookup = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply(...canals, boat));
    const { photos, matched } = await searchPhotos('Alleppey Houseboat Cruise', 'Alappuzha');
    expect(matched).toBe('alappuzha alleppey houseboat');
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(photos).toHaveLength(8);
    expect(photos[0]).toMatchObject({ title:'House boat 1', description:'Houseboat near Alleppey, Kerala' });
    const other = { ...photos[0], description:'Houseboat in Amsterdam' };
    const ranking = photoMatches([other, ...photos], 'Houseboats on the backwaters', 'Alleppey');
    expect(ranking.filter(r => r.cover).map(r => r.photo)).toEqual([photos[0]]);
  });
  it('resolves exact OpenAI image matches through Commons and keeps unverified hits reference-only', async () => {
    const good = page('d'.repeat(40));
    const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply(good));
    const hit = { type: 'image_result', image_url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Garden.jpg/600px-Garden.jpg',
      source_website_url: 'https://commons.wikimedia.org/wiki/File%3AGarden.jpg' };
    const other = { type: 'image_result', image_url: 'https://example.org/other.jpg',
      source_website_url: 'https://example.org/tour', thumbnail_url: 'https://images.openai.com/thumb' };
    const result = await webPhotoResults({ images: [hit, hit, other, other,
      { ...other, image_url: 'http://localhost/private' },
      { ...other, image_url: 'https://user@example.org/image.jpg' },
      { ...other, image_url: 'https://lh3.googleusercontent.com/p/abc' },
      { ...other, image_url: 'https://example.org/3', source_website_url: 'javascript:alert(1)' },
      { ...other, image_url: 'https://example.org/4', thumbnail_url: 'https://example.org/tracking' },
    ], phrase: '' }, 'Tea');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(new URL(String(spy.mock.calls[0][0])).searchParams.get('titles')).toBe('File:Garden.jpg');
    expect(result.photos).toEqual([expect.objectContaining({ id: '12:' + 'd'.repeat(40), license: 'CC0' })]);
    expect(result.photos[0]).not.toHaveProperty('original');
    expect(result.references).toEqual([
      { sourceUrl: other.source_website_url, previewUrl: other.thumbnail_url, title: 'example.org' },
      { sourceUrl: other.source_website_url, previewUrl: undefined, title: 'example.org' },
    ]);
  });
  it('checks the actual license and uses the refined phrase to find eligible alternatives', async () => {
    const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply(page('b'.repeat(40), 'CC BY')))
      .mockResolvedValueOnce(reply(page('a'.repeat(40))));
    const result = await webPhotoResults({ images: [{ type: 'image_result',
      image_url: 'https://example.org/Garden.jpg', source_website_url: 'https://commons.wikimedia.org/wiki/File%3AGarden.jpg',
      caption: 'CC0' }], phrase: 'Tea field' }, 'Tea walk', 'Munnar');
    expect(result.references).toHaveLength(1);
    expect(result.references[0]).not.toHaveProperty('id');
    expect(result.photos[0].id).toBe('12:' + 'a'.repeat(40));
    expect(new URL(String(spy.mock.calls[1][0])).searchParams.get('gsrsearch')).toContain('munnar tea field');
  });
  it('rejects unconfirmed, duplicate, forged and unrelated cover selections before download', async () => {
    const id = '12:' + 'a'.repeat(40);
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    for (const selection of [{ ids: [id], confirmed: false }, { ids: [id, id], confirmed: true },
      { ids: ['https://example.org/photo.jpg'], confirmed: true }, { ids: [id], confirmed: true, coverId: 'other' }]) {
      await expect(prepareSelection(selection)).rejects.toMatchObject({ status: 400 });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('checks current rights and content hash, then decodes a real photo', async () => {
    const bytes = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: 'green' } }).jpeg().toBuffer();
    const hash = createHash('sha1').update(bytes).digest('hex');
    const selection = { ids: ['12:' + hash], confirmed: true };
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply(page(hash, 'All rights reserved')))
      .mockResolvedValueOnce(reply(page(hash))).mockResolvedValueOnce(new Response('invalid'))
      .mockResolvedValueOnce(reply(page(hash))).mockResolvedValueOnce(new Response(new Uint8Array(bytes)));
    await expect(prepareSelection(selection)).rejects.toThrow('no longer eligible');
    await expect(prepareSelection(selection)).rejects.toThrow('Could not verify');
    const [photo] = await prepareSelection(selection);
    expect(await sharp(photo.buffer).metadata()).toMatchObject({ width: 1800, height: 1200, format: 'jpeg' });
  });
});
