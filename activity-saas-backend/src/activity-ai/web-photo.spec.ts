import { randomBytes } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import sharp from 'sharp';
import { fetch } from 'undici';
import { directoryPhotos } from './web-photo';
import { publicDispatcher } from './public-https';
import { prepareSelection, webPhotoResults } from './photo-search';
import { PhotoSelectionDto } from './photo-selection.dto';

jest.mock('undici', () => ({ fetch: jest.fn() }));
jest.mock('./public-https', () => ({ publicDispatcher: jest.fn() }));
const actor = { tenantId: 't', sub: 'u' };
const image = { type: 'image_result', image_url: 'https://media.example/tea.jpg', caption: 'Tea fields',
  source_website_url: 'https://garden.example/gallery', thumbnail_url: 'https://images.openai.com/sample' };
const find = (images = [image]) => webPhotoResults({ images, phrase: '' }, 'tea', 'Munnar', actor);
const saved = process.env.JWT_SECRET;
beforeAll(() => { process.env.JWT_SECRET = randomBytes(32).toString('hex'); });
afterAll(() => { if (saved) process.env.JWT_SECRET = saved; else delete process.env.JWT_SECRET; });
afterEach(() => { jest.clearAllMocks(); jest.restoreAllMocks(); });
async function selected() {
  const [p] = (await find()).photos;
  return { ids: [p.id], coverId: p.id, confirmed: true, web: [{ id: p.id, proof: p.web!.proof, credit: '  Photo Studio  ' }] };
}

it('keeps restricted, undersized and unsigned results out of the web selection', async () => {
  const results = await find([image,
    { ...image, image_url: 'https://i.pinimg.com/sample.jpg' },
    { ...image, image_url: 'https://media.example/small.jpg', image_width: 640 } as typeof image,
    { ...image, source_website_url: 'https://stock.adobe.com/abc', image_url: 'https://media.example/b.jpg' },
    { ...image, image_url: 'https://maps.googleapis.com/photos/one' },
  ]);
  expect(results.photos).toHaveLength(1);
  expect(results.references).toHaveLength(4);
  expect(results.references.every(r => !('id' in r))).toBe(true);
});

it('limits the CC0 fallback to WordPress originals and signs them for the same rights flow', async () => {
  const row = {link:'https://wordpress.org/photos/photo/abc/', title:{rendered:'Tea garden'},
    'photo-thumbnail-url':'https://pd.w.org/preview.jpg',
    _embedded:{'wp:featuredmedia':[{source_url:'https://pd.w.org/tea.jpg',media_details:{width:1800,height:1100,filesize:12000}}]}};
  const lookup = jest.spyOn(globalThis,'fetch').mockResolvedValue(Response.json([row, { ...row, link:'https://example.org/gallery' }]));
  const photos = await directoryPhotos(actor,'Munnar','Munnar Tea Fields');
  expect(new URL(String(lookup.mock.calls[0][0])).searchParams.get('search')).toBe('munnar tea');
  expect(photos).toEqual([expect.objectContaining({ license:'CC0', web:expect.objectContaining({proof:expect.any(String)}) })]);
});

it('binds the selected result to its vendor, user, file and expiry before any network access', async () => {
  const s = await selected();
  expect(await validate(plainToInstance(PhotoSelectionDto, s))).toHaveLength(0);
  await expect(prepareSelection({ ...s, confirmed: false }, actor)).rejects.toMatchObject({status:400});
  await expect(prepareSelection({ ...s, web: [] }, actor)).rejects.toMatchObject({status:400});
  await expect(prepareSelection(s, { ...actor, sub: 'another' })).rejects.toMatchObject({status:400});
  await expect(prepareSelection(s, { ...actor, tenantId: 'other' })).rejects.toMatchObject({status:400});
  const bad = { ...s.web[0], proof: 'x' + s.web[0].proof };
  await expect(prepareSelection({ ...s, web: [bad] }, actor)).rejects.toMatchObject({status:400});
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 3600001);
  await expect(prepareSelection(s, actor)).rejects.toThrow('expired');
  expect(publicDispatcher).not.toHaveBeenCalled();
});

it('processes a confirmed original and rejects blocked addresses, small files and invalid responses', async () => {
  const s = await selected();
  const fail = () => expect(prepareSelection(s, actor)).rejects.toMatchObject({status:409});
  (publicDispatcher as jest.Mock).mockResolvedValueOnce(null).mockResolvedValue({destroy: jest.fn()});
  await fail();
  expect(fetch).not.toHaveBeenCalled();
  const reply = async (width: number, height: number) => {
    const bytes = await sharp({create:{width, height, channels:3, background:'blue'}}).png().toBuffer();
    return new Response(new Uint8Array(bytes), { headers: { 'Content-Type':'image/png' } });
  };
  (fetch as unknown as jest.Mock).mockResolvedValueOnce(new Response('invalid'))
    .mockResolvedValueOnce(await reply(300, 240)).mockResolvedValueOnce(await reply(1800, 1200));
  await fail();
  await fail();
  const [photo] = await prepareSelection(s, actor);
  expect(photo).toMatchObject({ credit:'Photo Studio', sourceUrl:image.image_url, webSource:image.source_website_url });
  expect(await sharp(photo.buffer).metadata()).toMatchObject({format:'jpeg', width:1800, height:1200});
  expect(fetch).toHaveBeenCalledWith(new URL(image.image_url), expect.objectContaining({redirect:'error'}));
});
