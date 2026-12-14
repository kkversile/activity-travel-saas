import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { prepareSelection, searchPhotos } from './photo-search';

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
