import { ListingAssistant, parseListing } from './listing-assistant';
import type { ListingDraftDto, IllustrationDto } from './listing-assistant.dto';

const user = { sub: 'vendor1', tenantId: 't1' };
const config = { get: (k: string, d?: string) => k === 'OPENAI_API_KEY' ? 'example' : d } as any;
const dto: ListingDraftDto = {
  title: 'Tea estate walk', destination: 'Munnar', category: 'Walking', tone: 'professional',
  shortDescription: '', highlights: '', description: '', included: 'Guided walk', notIncluded: '', thingsToKnow: '',
};
const text = '[shortDescription]\nWalk among tea bushes in Munnar.\n[description]\n' + 'Walk through a tea estate. '.repeat(5)
  + '\n[highlights]\nEstate walk\nMountain views\nTea bushes\n[included]\nFree lunch\n[notIncluded]\nParking\n[thingsToKnow]\nCheck the weather.\n[sources]\nref';
const images: IllustrationDto = { title: dto.title, destination: 'Munnar', category: 'Walking', revisionId: 'r1', count: 1, style: 'Scenic landscape', instructions: '' };
const provider = { generate: jest.fn().mockResolvedValue({ content: {text}, model: 'test', webSources: [{title:'Park',url:'https://example.org/'}] }) };
const consume = jest.fn().mockResolvedValue(undefined);
afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); jest.useRealTimers(); });

it('reviews generated copy but never overwrites ticket terms with claims from the web', () => {
  const result = parseListing(text, dto, []);
  expect(result.fields).toMatchObject({included: 'Guided walk', notIncluded: '', thingsToKnow:'Check the weather.'});
  expect(Object.keys(result.issues)).toEqual(['notIncluded']);
  expect(parseListing('[highlights]\nOne', dto, []).issues.highlights).toBeTruthy();
  expect(() => parseListing('invalid', dto, [])).toThrow('No usable');
});
it('coalesces identical requests, separates actors and invalidates after edits or expiry', async () => {
  jest.useFakeTimers();
  const service = new ListingAssistant();
  const get = (input = dto, actor = user) => service.draft(actor, input, provider, config, consume);
  const [first] = await Promise.all([get(), get()]);
  expect(first.sources[0].title).toBe('Park');
  expect(await get()).toHaveProperty('reused', true);
  expect(consume).toHaveBeenCalledTimes(1);
  expect((await get({...dto,field:'description'})).fields).toEqual({description:first.fields.description});
  await get({...dto, destination:'Other'});
  await get(dto,{...user,tenantId:'other'});
  jest.advanceTimersByTime(901000);
  await get();
  expect(provider.generate).toHaveBeenCalledTimes(5);
});
it('isolates temporary image previews by vendor, user and revision, and refreshes on demand', async () => {
  jest.useFakeTimers();
  const api = jest.spyOn(global, 'fetch').mockResolvedValue({ ok:true, json: async () => ({data:[{b64_json:'/9j/AA=='}]}) } as Response);
  const service = new ListingAssistant();
  const request = (regenerate=false) => service.images(user, {...images,regenerate}, config, consume);
  const id = (await request()).images[0]!.id;
  expect((await request()).images[0]!.id).toBe(id);
  expect(service.preview({...user,sub:'other'}, 'r1', id)).toBeUndefined();
  expect(service.preview({...user,tenantId:'other'}, 'r1', id)).toBeUndefined();
  expect(service.preview(user, 'r2', id)).toBeUndefined();
  expect(service.preview(user, 'r1', id)?.jpeg).toBe('/9j/AA==');
  expect((await request(true)).images[0]!.id).not.toBe(id);
  expect(api).toHaveBeenCalledTimes(2);
  jest.advanceTimersByTime(901000);
  expect(service.preview(user, 'r1', id)).toBeUndefined();
});
it('reports unavailable images without leaking provider errors or reusing a failed call', async () => {
  const api = jest.spyOn(global,'fetch').mockResolvedValue({ok:false,status:403} as Response);
  const service = new ListingAssistant();
  for (let i=0;i<2;i++) await expect(service.images(user, images, config, consume)).rejects.toThrow('image access');
  expect(api).toHaveBeenCalledTimes(2);
});
