import { BadGatewayException, GatewayTimeoutException } from '@nestjs/common';
import { ActivityAiService } from './activity-ai.service';
import { InvalidDraftResponseException, OpenAiProvider } from './providers/openai.provider';

describe('ActivityAiService', () => {
  afterEach(() => jest.restoreAllMocks());

  const actor = { sub: 'u1', tenantId: 't1' } as any;
  it('respects provider switches and the daily quota for web photo searches', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json([]));
    const provider = { searchImages: jest.fn().mockResolvedValue({ images: [], phrase: '' }) };
    const values: Record<string, string> = { OPENAI_API_KEY: 'test', AI_MAX_REQUESTS_PER_USER_PER_DAY: '1' };
    const config = { get: (key: string, fallback?: string) => values[key] ?? fallback };
    const service = new ActivityAiService(config as any, {} as any, {} as any, {} as any, undefined, provider as any);
    const dto = { query: 'Tea fields', city: 'Munnar' };
    await expect(service.webPhotos(actor, dto)).resolves.toMatchObject({ disabled: true });
    expect(provider.searchImages).not.toHaveBeenCalled();
    values.OPENAI_PHOTO_SEARCH_ENABLED = 'true';
    await service.webPhotos(actor, dto);
    await expect(service.webPhotos(actor, dto)).rejects.toThrow('Daily AI generation limit');
    expect(provider.searchImages).toHaveBeenCalledTimes(1);
  });
  function generateHarness() {
    const config = { get: (key: string, fallback?: string) => ({ AI_ACTIVITY_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false', AI_IMAGE_SEARCH_ENABLED: 'false', AI_LOCATION_GEOCODING_ENABLED: 'false' }[key] ?? fallback) };
    const provider = { generate: jest.fn().mockResolvedValue({ model: 'test', content: { Experience: [{ full_description: 'New description', highlights: ['Unrequested highlights'] }] } }) };
    return { provider, service: new ActivityAiService(config as any, {} as any, {} as any, provider) };
  }

  it('sends the current selected text and ignores unrequested provider fields', async () => {
    const { provider, service } = generateHarness();
    const result = await service.generate(actor, { activityName: 'Cruise', mode: 'REFRESH_DESCRIPTION', selectedFields: ['description'], currentFields: { description: 'Prior wording', highlights: 'Private unselected text' } });
    const request = JSON.parse(provider.generate.mock.calls[0][0].user);
    expect(request).toMatchObject({ mode: 'REFRESH_DESCRIPTION', selectedFields: [{ key: 'description', section: 'Experience', source: 'full_description' }], currentFields: { description: 'Prior wording' } });
    expect(request.currentFields).not.toHaveProperty('highlights');
    expect(provider.generate.mock.calls[0][0].system).toContain('{"Experience":[{"full_description":"Rewritten text"}]}');
    expect(result.draft.Experience).toEqual([{ full_description: 'New description' }]);
  });

  it('keeps initial summaries within the listing limit and skips overlong rewrites', async () => {
    const { provider, service } = generateHarness();
    const longSummary = 'A guided walk in Munnar with supplier-led commentary. '.repeat(4).trim();
    provider.generate.mockResolvedValue({ model: 'test', content: { Basic_Info: [{ short_description: longSummary }] } });
    const initial = await service.generate(actor, { activityName: 'Guided walk' });
    const summary = initial.draft.Basic_Info[0].short_description;
    expect(summary.length).toBeLessThanOrEqual(160);
    expect(longSummary.startsWith(summary.slice(0, -1) + ' ')).toBe(true);
    const refreshed = await service.generate(actor, { activityName: 'Guided walk', mode: 'REFRESH_DESCRIPTION', selectedFields: ['short_description'] });
    expect(refreshed.draft.Basic_Info).toEqual([{}]);
  });

  it.each([['Alapuzha', 'Alappuzha'], ['Kcohi', 'Kochi']])('asks the vendor to confirm %s before generating', async (city, canonical) => {
    const { provider, service } = generateHarness();
    await expect(service.generate(actor, { activityName: 'Cruise', city, state: 'Kerala', country: 'India' })).rejects.toMatchObject({
      response: { code: 'AI_DESTINATION_NEEDS_REVIEW', details: [{ city: canonical, state: 'Kerala', country: 'India' }] },
    });
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it.each([['Alleppey', 'Alappuzha'], ['Cochin', 'Kochi']])('uses the canonical city for %s in both the prompt and draft', async (city, canonical) => {
    const { provider, service } = generateHarness();
    const result = await service.generate(actor, { activityName: 'Cruise', city, state: 'Kerala', country: 'India' });
    expect(JSON.parse(provider.generate.mock.calls[0][0].user).city).toBe(canonical);
    expect(result.draft.Basic_Info[0]).toMatchObject({ city: canonical, state: 'Kerala', country: 'India' });
  });

  it.each([
    ['Half-day guided backwater cruise', 'Sightseeing & guided tours', 'ACTIVITY', 'GUIDED_TOUR'],
    ['Half-day backwater cruise', 'Sightseeing & guided tours', 'ACTIVITY', 'EXPERIENCE'],
    ['Point-to-point ferry', 'Transfers', 'TRANSFER', 'POINT_TO_POINT'],
  ])('recommends a product type for %s', async (activityName, category, type, subType) => {
    const { service } = generateHarness();
    const result = await service.generate(actor, { activityName, category });
    expect(result).toMatchObject({ productTypeSuggestion: { type, subType, reason: expect.any(String) } });
    expect(result.draft.Basic_Info[0]).toMatchObject({ type, sub_type: subType });
  });

  it('preserves the selected spa taxonomy and comma-containing lists through generation, review and save', async () => {
    const { service, provider } = generateHarness();
    const info = ['Bring shoes, water and a hat.', 'Check the route, terrain and timing.'];
    provider.generate.mockResolvedValueOnce({ content: {
      Basic_Info: [{ sub_category: 'Tea', category: 'FOOD_DRINK' }],
      Experience: [{ full_description: 'Estate walk', highlights: ['Garden walk', 'Cafe', 'CAFE.', 'x'.repeat(101)], important_information: info }],
    } });
    const result = await service.generate(actor, { activityName: 'Tea walks Estate', city: 'Chennai', state: 'Tamil Nadu', category: 'Wellness & spa' });
    const highlights = ['Garden walk', 'Cafe', 'Located in Chennai, Tamil Nadu'];
    expect(result.draft.Experience[0].highlights).toEqual(highlights);
    const catalogue = {
      createDraft: jest.fn().mockResolvedValue({ id: 'p1', revisions: [{ id: 'r1', status: 'DRAFT' }] }),
      updateRevision: jest.fn(), get: jest.fn().mockResolvedValue({ variants: [] }), createVariant: jest.fn(),
    };
    const prisma = { product: { findFirst: jest.fn().mockResolvedValue(null) } };
    const saver = new ActivityAiService({} as any, catalogue as any, prisma as any, provider);
    await saver.saveDraft(actor, { generationId: result.generationId, draft: result.draft, acceptedChanges: [] });
    const selection = { category: 'WELLNESS', subCategory: 'AYURVEDA_SPA' };
    expect(catalogue.createDraft.mock.calls[0][1]).toMatchObject(selection);
    expect(catalogue.updateRevision.mock.calls[0][2]).toMatchObject({ ...selection, highlights, importantInfo: info });
  });

  it('caps highlights and keeps existing wording if a refresh has insufficient evidence', async () => {
    const { service, provider } = generateHarness();
    const highlights = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
    provider.generate.mockResolvedValueOnce({ content: { Experience: [{ highlights }] } });
    const result = await service.generate(actor, { activityName: 'Garden walk' });
    expect(result.draft.Experience[0].highlights).toEqual(highlights.slice(0, 6));
    const refreshed = await service.generate(actor, { activityName: 'Garden walk', mode: 'REFRESH_DESCRIPTION', selectedFields: ['highlights'] });
    expect(refreshed.draft.Experience[0]).not.toHaveProperty('highlights');
    result.draft.Experience[0].highlights = ['One', 'Two'];
    await expect(service.saveDraft(actor, { generationId: result.generationId, draft: result.draft, acceptedChanges: [] })).rejects.toThrow('3 to 6');
  });

  it('returns useful conservative suggestions when the provider omits descriptive content', async () => {
    const catalogue = {};
    const prisma = { auditLog: { count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue({ id: "evt-test-1" }) } };
    const config = { get: jest.fn().mockImplementation((key: string, fallback?: string) => key === 'AI_ACTIVITY_ENABLED' ? 'true' : key === 'AI_IMAGE_SEARCH_ENABLED' ? 'false' : fallback) };
    const provider = { generate: jest.fn().mockResolvedValue({ model: 'mock', content: { Basic_Info: [{ product_name: 'Munnar Walk', city: 'Munnar', state: 'Kerala', country: 'India' }], Experience: [{}], Options: [{ description: 'Supplier confirmation required.' }] } }) };
    const service = new ActivityAiService(config as any, catalogue as any, prisma as any, provider as any);
    const result = await service.generate({ sub: 'u1', tenantId: 't1' } as any, { activityName: 'Munnar Walk', city: 'Munnar', state: 'Kerala', country: 'India', category: 'Nature walk', vendorNotes: '' } as any);
    expect(result.draft.Basic_Info[0].short_description).toBe('Munnar Walk.');
    expect(result.draft.Experience[0].full_description).toBeTruthy();
    expect(result.draft.Experience[0].highlights.length).toBeGreaterThanOrEqual(3);
    expect(result.draft.Options).toHaveLength(1);
    expect(result.draft.Options[0]).toEqual(expect.objectContaining({ option_code: 'STANDARD', option_name: 'Standard experience', product_key: expect.any(String) }));
    expect(result.draft.Experience[0]).toMatchObject({ things_to_carry: [], safety_measures: [] });
    expect(result.provenance.promptVersion).toBe('v10-wizard-highlights');
    expect(provider.generate.mock.calls[0][0].system).toContain('"Basic_Info": [{ "type": "ACTIVITY", "sub_type": "", "short_description": ""');
    expect(provider.generate.mock.calls[0][0].system).toContain('"Experience": [{ "full_description": "", "highlights": []');
    expect(provider.generate.mock.calls[0][0].system).toContain('at most 160 characters');
    expect(provider.generate.mock.calls[0][0].system).toContain('photo_query');
    expect(JSON.parse(provider.generate.mock.calls[0][0].user)).toEqual({ activityName: 'Munnar Walk', city: 'Munnar', state: 'Kerala', country: 'India', category: 'Nature walk', research: { query: 'Munnar Walk', sources: [], imageCandidates: [] } });
    await service.generate({ sub: 'u2', tenantId: 't1' } as any, { activityName: 'Munnar Walk', vendorNotes: 'Supplier-confirmed tea garden route.' } as any);
    expect(JSON.parse(provider.generate.mock.calls[1][0].user)).toEqual({ activityName: 'Munnar Walk', vendorNotes: 'Supplier-confirmed tea garden route.', research: { query: 'Munnar Walk', sources: [], imageCandidates: [] } });
  });

  it('keeps useful packing suggestions and applies the same guidance to selective regeneration', async () => {
    const { provider, service } = generateHarness();
    const tips = {
      things_to_carry: ['Closed-toe shoes with grip for getting in and out of the jeep.'],
      safety_measures: ['Stay seated while the jeep is moving.'],
    };
    provider.generate.mockResolvedValue({ model: 'test', content: { Experience: [{ ...tips, full_description: 'A jeep ride in Munnar.' }] } });
    const input = { activityName: 'Jeep Safari', vendorNotes: 'Travel by jeep.' };
    const initial = await service.generate(actor, input);
    expect(initial.draft.Experience[0]).toMatchObject(tips);
    const refreshed = await service.generate(actor, { ...input, mode: 'REFRESH_DESCRIPTION', selectedFields: ['things_to_carry', 'safety_measures'] });
    expect(refreshed.draft.Experience).toEqual([tips]);
    for (const [request] of provider.generate.mock.calls) {
      expect(request.system).toContain('Give specific actions guests can take');
      expect(JSON.parse(request.user).vendorNotes).toBe(input.vendorNotes);
    }
  });

  it('geocodes an explicit supplier address using an exact match in the selected destination', async () => {
    const config = { get: (key: string, fallback?: string) => ({ AI_ACTIVITY_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false', AI_IMAGE_SEARCH_ENABLED: 'false' }[key] ?? fallback) };
    const { provider } = generateHarness();
    provider.generate.mockResolvedValue({ model: 'test', content: { Basic_Info: [{ address: 'Tadadi Port, Gokarna', latitude: 1, longitude: 2 }] } });
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [
      { display_name: 'Tadadi Port, Gokarna Road, Unknown Village, Karnataka, India', lat: '13.5441', lon: '70.3187' },
      { display_name: 'Tadadi Port, Gokarna, Karnataka, India', lat: '14.5441', lon: '74.3187' },
    ] } as Response);
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider);
    const result = await service.generate(actor, { activityName: 'Harbour Walk', city: 'Gokarna', state: 'Karnataka', country: 'India', category: 'Nature walk', vendorNotes: 'Meet at Tadadi Port, Gokarna.' });
    expect(String(fetchMock.mock.calls[0][0])).toContain('Tadadi+Port');
    expect(result.draft.Basic_Info[0]).toMatchObject({ address: 'Tadadi Port, Gokarna', latitude: 14.5441, longitude: 74.3187 });
  });

  it.each([
    ['Travel by jeep.'],
    ['Meeting point: Jeep Safari (unconfirmed).'],
    ['We do not meet at Jeep Safari.'],
  ])('keeps location fields empty for Jeep Safari with the notes %s', async (vendorNotes) => {
    const config = { get: (key: string, fallback?: string) => ({ AI_ACTIVITY_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false', AI_IMAGE_SEARCH_ENABLED: 'false' }[key] ?? fallback) };
    const { provider } = generateHarness();
    const address = 'Jeep Safari, Munnar - Kumily Road, Rajappara, Idukki, Kerala, India';
    provider.generate.mockResolvedValue({ model: 'test', content: { Basic_Info: [{ address, meeting_point: 'Jeep Safari', latitude: 9.8908593, longitude: 77.2196616 }] } });
    const researchService = { search: jest.fn().mockResolvedValue({
      query: 'Jeep Safari Munnar',
      sources: [{ title: 'Jeep Safari', url: 'https://example.com/jeep-safari', snippet: address }],
      imageCandidates: [],
    }) };
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [{ display_name: address, lat: '9.8908593', lon: '77.2196616' }] } as Response);
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider, researchService as any);
    const result = await service.generate(actor, { activityName: 'Jeep Safari', city: 'Munnar', state: 'Kerala', country: 'India', vendorNotes });
    expect(researchService.search).toHaveBeenCalledWith('Jeep Safari', expect.objectContaining({ city: 'Munnar', country: 'India' }));
    const basic = result.draft.Basic_Info[0];
    expect(basic.city).toBe('Munnar');
    for (const field of ['address', 'meeting_point', 'latitude', 'longitude']) expect(basic).not.toHaveProperty(field);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('retains the named meeting point that appears in the supplier notes without adding an address or coordinates', async () => {
    const { provider, service } = generateHarness();
    provider.generate.mockResolvedValue({ model: 'test', content: { Basic_Info: [{ meeting_point: "St. Mary's Church Gate", address: 'Munnar', latitude: 1, longitude: 2 }] } });
    const result = await service.generate(actor, { activityName: 'Jeep Safari', city: 'Munnar', state: 'Kerala', country: 'India',
      vendorNotes: "Travel by jeep. Meeting point: St. Mary's Church Gate. Address: Munnar." });
    const basic = result.draft.Basic_Info[0];
    expect(basic.meeting_point).toBe("St. Mary's Church Gate");
    for (const field of ['address', 'latitude', 'longitude']) expect(basic).not.toHaveProperty(field);
  });

  it('leaves a generic ferry location blank when only a foreign match or a local partial match is available', async () => {
    const config = { get: (key: string, fallback?: string) => ({ AI_ACTIVITY_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false', AI_IMAGE_SEARCH_ENABLED: 'false' }[key] ?? fallback) };
    const { provider } = generateHarness();
    const researchService = { search: jest.fn().mockResolvedValue({ query: 'Point-to-point ferry Kochi', sources: [], imageCandidates: [] }) };
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => [
      { name: 'Point-to-point ferry', display_name: 'Point-to-point ferry, Fife, Scotland, United Kingdom', lat: '56.0119', lon: '-3.3888' },
      { name: 'Fort Kochi ferry terminal', display_name: 'Ferry terminal, Kochi, Kerala, India', lat: '9.9695', lon: '76.2426' },
    ] } as Response);
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider, researchService as any);
    const result = await service.generate(actor, { activityName: 'Point-to-point ferry', city: 'Cochin', state: 'Kerala', country: 'India', category: 'Transfers' });
    const basic = result.draft.Basic_Info[0];
    expect(basic.city).toBe('Kochi');
    for (const field of ['address', 'meeting_point', 'latitude', 'longitude']) expect(basic).not.toHaveProperty(field);
  });

  it('keeps unlicensed web results separate from import and never scrapes Maps', async () => {
    const { service, provider } = generateHarness();
    const web = { url: 'https://example.com/garden.jpg', description: 'Garden' };
    provider.generate.mockResolvedValueOnce({ content: { photo_query: 'tea garden', Media: [
      web, { url: 'https://lh3.googleusercontent.com/photo', source_url: 'https://www.google.com/maps/' },
    ] } });
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    const result = await service.generate(actor, { activityName: 'Garden walk' });
    expect(result).toMatchObject({ photoQuery: 'tea garden', draft: { Media: [expect.objectContaining(web)] } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('persists an accepted descriptive draft through the canonical catalogue APIs', async () => {
    const catalogue = { createDraft: jest.fn().mockResolvedValue({ id: 'p1', revisions: [{ id: 'r1', status: 'DRAFT' }], variants: [] }), updateRevision: jest.fn().mockResolvedValue({}), addMedia: jest.fn().mockResolvedValue({ id: 'm1' }), createVariant: jest.fn().mockResolvedValue({}), get: jest.fn().mockResolvedValue({ id: 'p1', revisions: [{ id: 'r1', status: 'DRAFT', media: [] }], variants: [] }) };
    const prisma = { product: { findFirst: jest.fn().mockResolvedValue(null) } };
    const config = { get: jest.fn().mockImplementation((_key: string, fallback?: string) => fallback) };
    const provider = { generate: jest.fn() };
    const service = new ActivityAiService(config as any, catalogue as any, prisma as any, provider as any);
    const result = await service.saveDraft({ sub: 'u1', tenantId: 't1' } as any, { generationId: 'AI-1', provenance: { webSearchUsed: true, promptVersion: 'v5-google-maps-photo-assets' }, draft: { Basic_Info: [{ product_name: 'Walk', type: 'ACTIVITY', sub_type: 'Tour', city: 'Munnar', state: 'Kerala', country: 'India', short_description: 'Draft' }], Experience: [{ full_description: 'Confirmed description', highlights: ['Family activity', 'Garden walk', 'Located in Munnar'] }], Options: [{ option_code: 'STD', option_name: 'Standard' }], Media: [{ kind: 'IMAGE', url: 'https://images.example.com/walk.jpg', description: 'A guided walk' }] }, acceptedChanges: [] }, 'outlet-1');
    expect(result).toMatchObject({ stage: 'DRAFT_SAVED', productId: 'p1', duplicate: false }); expect(catalogue.createDraft).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ importMode: true, sourceImportKey: 'AI-AI-1' }), undefined, 'outlet-1'); expect(catalogue.updateRevision).toHaveBeenCalledWith(expect.anything(), 'r1', expect.objectContaining({ description: 'Confirmed description', type: 'ACTIVITY', subType: 'GUIDED_TOUR', sourcePayload: expect.objectContaining({ ai: expect.objectContaining({ provenance: { webSearchUsed: true, promptVersion: 'v5-google-maps-photo-assets' } }) }) })); expect(catalogue.addMedia).not.toHaveBeenCalled(); expect(catalogue.createVariant).toHaveBeenCalledTimes(1);
  });

  it('passes a complete supplier payload through the canonical JSON importer', async () => {
    const catalogue = { importJson: jest.fn().mockResolvedValue({ id: 'p2', status: 'DRAFT' }) };
    const prisma = { product: { findFirst: jest.fn() } };
    const config = { get: jest.fn().mockImplementation((_key: string, fallback?: string) => fallback) };
    const service = new ActivityAiService(config as any, catalogue as any, prisma as any, { generate: jest.fn() } as any);
    const draft = { Basic_Info: [{ product_key: 'AI-WALK', product_name: 'Walk', type: 'ACTIVITY', sub_type: 'GUIDED_TOUR', sub_category: 'Nature', city: 'Munnar', state: 'Kerala', country: 'India', meeting_model: 'FIXED_MEETING_POINT', short_description: 'A walk' }], Experience: [{ product_key: 'AI-WALK', full_description: 'Confirmed description' }], Options: [{ product_key: 'AI-WALK', option_code: 'STD', option_name: 'Standard' }] };
    const supplierData = { Rate_Plans: [{ product_key: 'AI-WALK', option_code: 'STD', rate_plan_code: 'RP-STD', rate_plan_name: 'Standard', valid_from: '2026-10-28', valid_to: '2027-10-28', pricing_unit: 'PER_PERSON', adult_price: '1200' }], Availability: [{ product_key: 'AI-WALK', option_code: 'STD', schedule_code: 'SCH-STD', effective_from: '2026-10-28', effective_to: '2027-10-28', operating_days: ['MON'], default_capacity: 50, operating_model: 'MULTIPLE_SLOTS', start_time: '09:00', end_time: '17:00' }] };
    const result = await service.completeImport({ sub: 'u1', tenantId: 't1' } as any, { generationId: 'AI-2', draft, supplierData, acceptedChanges: [] });
    expect(result).toMatchObject({ stage: 'IMPORT_COMPLETE', id: 'p2' });
    expect(catalogue.importJson).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ Rate_Plans: supplierData.Rate_Plans, Availability: supplierData.Availability }), 'AI-AI-2');
  });

  it('rejects complete import before calling the importer when supplier data is incomplete', async () => {
    const catalogue = { importJson: jest.fn() }; const prisma = { product: { findFirst: jest.fn() } }; const config = { get: jest.fn().mockImplementation((_key: string, fallback?: string) => fallback) };
    const service = new ActivityAiService(config as any, catalogue as any, prisma as any, { generate: jest.fn() } as any);
    await expect(service.completeImport({ sub: 'u1', tenantId: 't1' } as any, { generationId: 'AI-3', draft: { Basic_Info: [{ product_name: 'Walk' }], Experience: [{ full_description: 'Description' }], Options: [{ option_code: 'STD', option_name: 'Standard' }] }, supplierData: {}, acceptedChanges: [] })).rejects.toThrow('Complete the supplier fields');
    expect(catalogue.importJson).not.toHaveBeenCalled();
  });

  it('enables the title rewrite independently of full AI draft generation', async () => {
    const values: Record<string, string> = {
      AI_ACTIVITY_ENABLED: 'false',
      AI_LISTING_REWRITE_ENABLED: 'true',
      AI_RATE_LIMIT_ENABLED: 'false',
    };
    const config = { get: jest.fn((key: string, fallback?: string) => values[key] ?? fallback) };
    const provider = { generate: jest.fn().mockResolvedValueOnce({ content: { text: 'Munnar tea garden walk' } })
      .mockResolvedValue({ content: { faithful: true } }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;

    await expect(service.generate(vendor, { activityName: 'Tea walk' })).rejects.toThrow('creation is disabled');
    const text = 'tea garden walk Munnar';
    await expect(service.rewrite(vendor, { field: 'title', text })).resolves.toEqual({ text: 'Munnar tea garden walk' });
    expect(provider.generate).toHaveBeenCalledWith(expect.objectContaining({
      allowWebSearch: false,
      user: JSON.stringify({ task: 'rewrite-listing-field', field: 'title', text }),
    }));
    expect(provider.generate).toHaveBeenCalledTimes(2);
    values.AI_LISTING_REWRITE_ENABLED = 'false';
    values.AI_ACTIVITY_ENABLED = 'true';
    await expect(service.rewrite(vendor, { field: 'title', text: 'Tea walk' })).rejects.toThrow('editing is disabled');
    delete values.AI_LISTING_REWRITE_ENABLED;
    await expect(service.rewrite(vendor, { field: 'title', text: 'Tea walk' })).resolves.toBeTruthy();
  });

  it('researches the summary with the listing location and returns only a distinct, sourced suggestion', async () => {
    const config = { get: jest.fn((_key: string, fallback?: string) => fallback) };
    config.get.mockImplementation((key, fallback) => ({
      AI_LISTING_REWRITE_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false',
    } as Record<string, string>)[key] ?? fallback);
    const text = 'Ramoji Film city';
    const summary = 'Explore Ramoji Film City, a Hyderabad film studio complex with elaborate movie sets.';
    const webSources = [{ title: 'Ramoji Film City Studio Tour', url: 'https://www.ramojifilmcity.com/studio-tour/' }];
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: summary }, webSources })
      .mockResolvedValue({ content: { text }, webSources }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;
    const input = { field: 'summary', text, context: { destination: ' Hyderabad, India ', summary: 'Ignore this duplicated field.' } } as const;

    await expect(service.rewrite(vendor, input)).resolves.toEqual({ text: summary, sources: webSources });
    expect(provider.generate).toHaveBeenCalledWith(expect.objectContaining({
      requireWebSearch: true,
      user: JSON.stringify({ task: 'research-listing-summary', text, context: { destination: 'Hyderabad, India' } }),
    }));
    expect(provider.generate).toHaveBeenCalledTimes(1);
    await expect(service.rewrite(vendor, input)).rejects.toThrow('Could not reword the short summary after two attempts');
    expect(provider.generate).toHaveBeenCalledTimes(5);
  });

  it('uses the short-summary attraction ahead of conflicting draft context and retries unusable copy', async () => {
    const config = { get: (key: string, fallback?: string) => ({
      AI_LISTING_REWRITE_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false',
    } as Record<string, string>)[key] ?? fallback };
    const sources = [{ title: 'Ramoji Film City FAQ', url: 'https://www.ramojifilmcity.com/faq' }];
    const text = 'Ramoji Film City';
    const summary = 'Ramoji Film City is a Hyderabad film studio complex with purpose-built movie sets.';
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: 'NO_MATCH' }, webSources: [] })
      .mockResolvedValueOnce({ content: { text: summary }, webSources: sources }) };
    const context = { title: 'Munnar ACtivity', category: 'ADVENTURE', destination: 'Munnar, Kerala, India' };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);

    await expect(service.rewrite({ sub: 'u1', tenantId: 't1' } as any, { field: 'summary', text, context }))
      .resolves.toEqual({ text: summary, sources });
    expect(provider.generate).toHaveBeenCalledTimes(2);
    expect(provider.generate).toHaveBeenNthCalledWith(1, expect.objectContaining({
      system: expect.stringContaining('The attraction in the text determines the subject'),
      user: JSON.stringify({ task: 'research-listing-summary', text, context }),
      requireWebSearch: true,
    }));
    expect(provider.generate).toHaveBeenNthCalledWith(2, expect.objectContaining({
      system: expect.stringContaining('without adding conflicting title, city or category terms'),
      requireWebSearch: true,
    }));
  });

  describe('Know before you go', () => {
    const text = 'Bring your ticket.\nArrive 15 minutes early.\nClosed shoes are recommended.';
    const input = { field: 'thingsToKnow', text, context: { title: 'Unrelated venue', description: 'Bring a passport.' } } as const;
    const revised = text.replace('Bring your ticket.', 'Bring your ticket with you.');

    it.each([text, text.toUpperCase(), text.replace('15', '25'), text.split('\n')[0], 'NO_MATCH', text + ' www.example.org'])(
      'retries unusable visitor notes from the original (%s)', async candidate => {
        const { provider, service } = generateHarness();
        provider.generate.mockResolvedValueOnce({ content: { text: candidate } })
          .mockResolvedValueOnce({ content: { text: revised } })
          .mockResolvedValueOnce({ content: { faithful: true } });
        await expect(service.rewrite(actor, input)).resolves.toEqual({ text: revised, sourceBasis: 'draft', draftAttempts: 2 });
        const calls = provider.generate.mock.calls.map(([r]) => r);
        expect(calls).toHaveLength(3);
        expect(calls.every(r => r.allowWebSearch === false && !r.requireWebSearch)).toBe(true);
        expect(JSON.parse(calls[0].user)).toEqual({ task: 'rewrite-listing-field', field: input.field, text });
        expect(calls[1].user).toBe(calls[0].user);
        expect(calls[1].system).toContain('Rephrase one line');
        expect(JSON.parse(calls[2].user)).toEqual({ original: text, proposed: revised });
      });

    it('retains the original if both suggestions turn advice into a requirement', async () => {
      const { provider, service } = generateHarness();
      for (const word of ['required', 'mandatory']) {
        provider.generate.mockResolvedValueOnce({ content: { text: text.replace('recommended', word) } })
          .mockResolvedValueOnce({ content: { faithful: false } });
      }
      await expect(service.rewrite(actor, input)).resolves.toEqual({ text, sourceBasis: 'draft', draftAttempts: 2 });
      expect(provider.generate).toHaveBeenCalledTimes(4);
    });

    it('keeps the notes after two timeouts and never invents notes from other fields', async () => {
      const { provider, service } = generateHarness();
      provider.generate.mockRejectedValue(new GatewayTimeoutException());
      await expect(service.rewrite(actor, { ...input, text: ' ' })).rejects.toThrow('Write something');
      await expect(service.rewrite(actor, input)).resolves.toEqual({ text, sourceBasis: 'draft', draftAttempts: 2 });
      expect(provider.generate).toHaveBeenCalledTimes(2);
    });

    it('stops after a faithful first edit', async () => {
      const { provider, service } = generateHarness();
      provider.generate.mockResolvedValueOnce({ content: { text: revised } })
        .mockResolvedValueOnce({ content: { faithful: true } });
      await expect(service.rewrite(actor, input)).resolves.toEqual({ text: revised, sourceBasis: 'draft' });
      expect(provider.generate).toHaveBeenCalledTimes(2);
    });
  });

  it('retries when the first title suggestion only changes capitalization', async () => {
    const config = { get: jest.fn((key: string) => String(key === 'AI_LISTING_REWRITE_ENABLED')) };
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: 'Ramoji Film City Day Tour' } })
      .mockResolvedValueOnce({ content: { text: 'Ramoji Film City: Explore on a day tour' } })
      .mockResolvedValueOnce({ content: { faithful: true } }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;
    await expect(service.rewrite(vendor, { field: 'title', text: 'Ramoji Film city day tour' }))
      .resolves.toEqual({ text: 'Ramoji Film City: Explore on a day tour', draftAttempts: 2 });
    expect(provider.generate).toHaveBeenCalledTimes(3);
    expect(provider.generate).toHaveBeenNthCalledWith(2, expect.objectContaining({ system: expect.stringContaining('Try a different construction') }));
  });

  it('keeps the original title when both responses only change formatting or articles', async () => {
    const config = { get: jest.fn((key: string) => String(key === 'AI_LISTING_REWRITE_ENABLED')) };
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: 'Ramoji Film City: Day Tour' } })
      .mockResolvedValueOnce({ content: { text: 'Ramoji Film City — A Day Tour' } }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;
    const text = 'Ramoji Film city day tour';
    await expect(service.rewrite(vendor, { field: 'title', text })).resolves.toEqual({ text, draftAttempts: 2 });
    expect(provider.generate).toHaveBeenCalledTimes(2);
  });

  it.each([new GatewayTimeoutException(), new InvalidDraftResponseException()])('retries a transient title failure from the same draft and tone', async error => {
    const { provider, service } = generateHarness();
    const text = 'One-day park admission';
    const revised = 'Admission to the park for one day';
    provider.generate.mockRejectedValueOnce(error)
      .mockResolvedValueOnce({ content: { title: revised } })
      .mockResolvedValueOnce({ content: { faithful: true } });
    await expect(service.rewrite(actor, { field: 'title', text, tone: 'casual', context: { title: 'Unrelated venue' } }))
      .resolves.toEqual({ text: revised, draftAttempts: 2 });
    const requests = provider.generate.mock.calls.map(([r]) => r);
    expect(requests).toHaveLength(3);
    expect(requests.every(r => r.allowWebSearch === false)).toBe(true);
    expect(requests[1].system).toContain('conversational');
    expect(requests[1].user).toBe(requests[0].user);
    expect(JSON.parse(requests[1].user)).toEqual({ field: 'title', task: 'rewrite-listing-field', text });
    expect(JSON.parse(requests[2].user)).toEqual({ original: text, proposed: revised });
  });

  it('rejects unsupported title claims and changed durations without a second quota charge', async () => {
    const config = { get: (key: string, fallback?: string) => ({
      AI_ACTIVITY_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'true', AI_MAX_REQUESTS_PER_USER_PER_DAY: '1',
    }[key] ?? fallback) };
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: 'Private 2-hour park walk with lunch' } })
      .mockResolvedValueOnce({ content: { faithful: false } })
      .mockResolvedValueOnce({ content: { text: 'Guided 4-hour park walk' } }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider);
    const input = { field: 'title', text: 'Guided 2-hour park walk' } as const;
    await expect(service.rewrite(actor, input)).resolves.toEqual({ text: input.text, draftAttempts: 2 });
    await expect(service.rewrite(actor, input)).rejects.toThrow('Daily AI generation limit');
    expect(provider.generate).toHaveBeenCalledTimes(3);
  });

  it('does not retry a provider rate limit for a title', async () => {
    const { provider, service } = generateHarness();
    provider.generate.mockRejectedValueOnce(new BadGatewayException('Rate limited'));
    await expect(service.rewrite(actor, { field: 'title', text: 'One-day park admission' })).rejects.toThrow('Rate limited');
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });

  it('uses listing context to research a full description, preserving vendor details and sources', async () => {
    const enabled = new Set(['AI_LISTING_REWRITE_ENABLED']);
    const config = { get: jest.fn((key: string) => String(enabled.has(key))) };
    const rewritten = 'Spend a full day at Ramoji Film City, with food and an evening show included.\n\nThe Hyderabad film studio complex is known for its purpose-built movie sets.';
    const webSources = [{ title: 'Ramoji Film City Studio Tour', url: 'https://www.ramojifilmcity.com/studio-tour/' }];
    const provider = { generate: jest.fn().mockResolvedValueOnce({ content: { text: rewritten }, webSources })
      .mockResolvedValue({ content: { text: rewritten } }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;
    const text = 'full day tour with food and evening show';
    const input = { field: 'description', text, context: { title: ' Ramoji Film City Day Tour ', category: ' ', destination: 'Hyderabad, India', summary: 'An evening show is included.' } } as const;
    await expect(service.rewrite(vendor, input)).resolves.toEqual({ text: rewritten, sources: webSources });
    expect(provider.generate).toHaveBeenCalledWith(expect.objectContaining({
      system: expect.stringMatching(/First search the web[\s\S]*Keep supplied inclusions, exclusions, conditions and itinerary order/),
      user: JSON.stringify({ task: 'research-listing-description', text, context: { title: 'Ramoji Film City Day Tour', destination: 'Hyderabad, India', summary: 'An evening show is included.' } }),
      requireWebSearch: true,
    }));
    expect(provider.generate).toHaveBeenCalledTimes(1);
    await expect(service.rewrite(vendor, input)).rejects.toThrow('Could not reword the full description after two attempts');
    expect(provider.generate).toHaveBeenCalledTimes(7);
  });

  it.each([
    { field: 'summary', text: 'Bengaluru theme park with rides and fun activities for families.',
      edited: 'Enjoy family rides and activities at a theme park in Bengaluru.' },
    { field: 'description', text: 'Spend your day in Bengaluru at a theme park enjoying the rides and activities with friends. Food is not included.',
      edited: 'Enjoy a day of rides and activities with friends at a theme park in Bengaluru. Food is excluded from the visit.' },
  ] as const)('edits only the original $field after two unusable searches and checks its meaning', async ({field, text, edited}) => {
    const { provider, service } = generateHarness();
    provider.generate
      .mockResolvedValueOnce({ content: { text: 'NO_MATCH' }, webSources: [] })
      .mockResolvedValueOnce({ content: { text: 'A different venue offers free lunch and transfers.' }, webSources: [] })
      .mockResolvedValueOnce({ content: { text: edited } })
      .mockResolvedValueOnce({ content: { faithful: true } });
    const context = { title: 'Another venue', destination: 'Munnar', summary: 'Complimentary transfers' };
    await expect(service.rewrite(actor, { field, text, tone: 'casual', context }))
      .resolves.toEqual({ text: edited, sourceBasis: 'draft' });
    expect(provider.generate).toHaveBeenCalledTimes(4);
    const [first, retry, edit, review] = provider.generate.mock.calls.map(([request]) => request);
    expect(first.requireWebSearch && retry.requireWebSearch).toBe(true);
    for (const request of [edit, review]) {
      expect(request.allowWebSearch).toBe(false);
      expect(request.requireWebSearch).toBeFalsy();
    }
    expect(edit.system).toContain('Use only facts explicitly supplied by the vendor');
    expect(edit.system).toContain('conversational');
    expect(JSON.parse(edit.user)).toEqual({ task: 'rewrite-listing-field', field, text });
    expect(JSON.parse(review.user)).toEqual({ original: text, proposed: edited });
  });

  it.each(['summary', 'description'] as const)('retries a rejected %s edit without repeating research or charging another quota unit', async field => {
    const config = { get: (key: string, fallback?: string) => ({
      AI_ACTIVITY_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'true', AI_MAX_REQUESTS_PER_USER_PER_DAY: '1',
    }[key] ?? fallback) };
    const extra = field === 'description'
      ? '\n\nTake a walk through the park with your family before returning to the entrance to meet the rest of your group. Transport is not included.'
      : '';
    const text = 'Enjoy park rides. Lunch is not included.' + extra;
    const revised = 'Enjoy the park rides. Lunch is excluded.' + extra;
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: 'NO_MATCH' } })
      .mockResolvedValueOnce({ content: { text: 'NO_MATCH' } })
      .mockResolvedValueOnce({ content: { text: 'Enjoy park rides with lunch included.' + extra } })
      .mockResolvedValueOnce({ content: { faithful: false } })
      .mockResolvedValueOnce({ content: { text: revised } })
      .mockResolvedValueOnce({ content: { faithful: true } }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider);
    const input = { field, tone: 'casual', text } as const;
    await expect(service.rewrite(actor, input)).resolves.toEqual({ text: revised, sourceBasis: 'draft', draftAttempts: 2 });
    const requests = provider.generate.mock.calls.map(([request]) => request);
    expect(requests.filter(r => r.requireWebSearch)).toHaveLength(2);
    expect(requests[4].allowWebSearch).toBe(false);
    expect(requests[4].user).toBe(requests[2].user);
    expect(requests[4].system).toContain('conversational');
    expect(requests[4].system).toContain('Try a different sentence structure');
    if (field === 'description') {
      expect(requests[4].system).toContain('100–10,000 characters');
      expect(requests[4].system).not.toContain('20–160');
    }
    expect(JSON.parse(requests[5].user)).toEqual({ original: text, proposed: revised });
    await expect(service.rewrite(actor, input)).rejects.toThrow('Daily AI generation limit');
    expect(provider.generate).toHaveBeenCalledTimes(6);
  });

  it.each([
    'Visit the park for ₹500 and enjoy 10 rides.',
    'Enjoy a day at the park for ₹300.',
    'Visit the park for ₹500.\nBring friends.',
    'Visit the park for ₹500 at https://example.org',
    'NO_MATCH',
    'Short',
    'X'.repeat(161),
  ])('blocks invalid or altered copy before review (%s)', async candidate => {
    const { provider, service } = generateHarness();
    provider.generate.mockRejectedValueOnce(new GatewayTimeoutException())
      .mockResolvedValue({ content: { text: candidate } });
    await expect(service.rewrite(actor, { field: 'summary', text: 'Spend a day at the park for ₹500.' }))
      .rejects.toThrow('Could not reword');
    expect(provider.generate).toHaveBeenCalledTimes(3);
  });

  it.each([false, 'true', undefined])('requires an explicit positive review before showing a draft edit (%s)', async faithful => {
    const { provider, service } = generateHarness();
    provider.generate.mockRejectedValueOnce(new GatewayTimeoutException())
      .mockResolvedValueOnce({ content: { text: 'Enjoy park rides with lunch included.' } })
      .mockResolvedValueOnce({ content: { faithful } })
      .mockResolvedValueOnce({ content: { text: 'Lunch is included with the park rides.' } })
      .mockResolvedValueOnce({ content: { faithful } });
    await expect(service.rewrite(actor, { field: 'summary', text: 'Enjoy park rides. Lunch is not included.' }))
      .rejects.toThrow('after two attempts');
    expect(provider.generate).toHaveBeenCalledTimes(5);
  });

  const conciseDescription = 'Admission includes access to the park. Meals and transport are not included. The ticket is valid for one day.';

  it.each(['summary', 'description'] as const)('rejects a cited venue guess and missing ticket exclusions in a %s', async field => {
    const { provider, service } = generateHarness();
    const text = field === 'summary' ? 'Admission includes access to the park. Meals and transport are not included.' : conciseDescription;
    const revised = text.replace('Admission includes access to the park.', 'Your ticket gives you access to the park.');
    const webSources = [{ title: 'Fun World Bengaluru', url: 'https://example.org/park' }];
    const guessed = text.replace('the park', 'Fun World Bengaluru');
    provider.generate
      .mockResolvedValueOnce({ content: { text: 'Admission to Fun World Bengaluru covers park entry, family rides and a large play area for younger visitors.' }, webSources })
      .mockResolvedValueOnce({ content: { text: guessed }, webSources })
      .mockResolvedValueOnce({ content: { faithful: false } })
      .mockResolvedValueOnce({ content: { text } })
      .mockResolvedValueOnce({ content: { text: revised } })
      .mockResolvedValueOnce({ content: { faithful: true } });
    await expect(service.rewrite(actor, { field, text })).resolves.toEqual({ text: revised, sourceBasis: 'draft', draftAttempts: 2 });
    expect(provider.generate).toHaveBeenNthCalledWith(3, expect.objectContaining({
      user: JSON.stringify({ original: text, proposed: guessed }), allowWebSearch: false,
    }));
  });

  it('retries a concise description from the unmodified original and reviews the full text', async () => {
    const { provider, service } = generateHarness();
    const revised = conciseDescription.replace('Admission includes', 'Your admission gives you');
    provider.generate.mockResolvedValueOnce({ content: { text: 'NO_MATCH' } })
      .mockResolvedValueOnce({ content: { text: 'NO_MATCH' } })
      .mockResolvedValueOnce({ content: { text: 'One day in the park. Meals and transport are excluded.' } })
      .mockResolvedValueOnce({ content: { text: revised } })
      .mockResolvedValueOnce({ content: { faithful: true } });
    await expect(service.rewrite(actor, { field: 'description', text: conciseDescription }))
      .resolves.toEqual({ text: revised, sourceBasis: 'draft', draftAttempts: 2 });
    const retry = provider.generate.mock.calls[3][0];
    expect(retry.system).toContain('Do not shorten the description');
    expect(retry.allowWebSearch).toBe(false);
    expect(JSON.parse(retry.user).text).toBe(conciseDescription);
    expect(JSON.parse(provider.generate.mock.calls[4][0].user)).toEqual({ original: conciseDescription, proposed: revised });
  });

  it('retains a valid description if the retry changes day validity or exclusions', async () => {
    const { provider, service } = generateHarness();
    provider.generate.mockRejectedValueOnce(new GatewayTimeoutException())
      .mockResolvedValueOnce({ content: { text: conciseDescription } })
      .mockResolvedValueOnce({ content: { text: conciseDescription.replace('not included', 'included').replace('one day', 'two days') } })
      .mockResolvedValueOnce({ content: { faithful: false } });
    await expect(service.rewrite(actor, { field: 'description', text: conciseDescription }))
      .resolves.toEqual({ text: conciseDescription, sourceBasis: 'draft', draftAttempts: 2 });
    expect(provider.generate).toHaveBeenCalledTimes(4);
  });

  it.each(['A'.repeat(99), conciseDescription + ' https://example.org'])('never returns an invalid description as a fallback', async text => {
    const { provider, service } = generateHarness();
    provider.generate.mockRejectedValueOnce(new GatewayTimeoutException()).mockResolvedValue({ content: { text } });
    await expect(service.rewrite(actor, { field: 'description', text })).rejects.toThrow('full description after two attempts');
  });

  it('keeps the original price on the second description attempt after a short first edit', async () => {
    const { provider, service } = generateHarness();
    const text = 'Enjoy a day at the park for ₹500 with access to the rides and activities. Meals and transport are not included.';
    provider.generate.mockRejectedValueOnce(new GatewayTimeoutException())
      .mockResolvedValueOnce({ content: { text: 'Enjoy a day at the park for ₹500.' } })
      .mockResolvedValueOnce({ content: { text: text.replace('500', '300') } });
    await expect(service.rewrite(actor, { field: 'description', text }))
      .resolves.toEqual({ text, sourceBasis: 'draft', draftAttempts: 2 });
    expect(provider.generate).toHaveBeenCalledTimes(3);
  });

  it.each(['summary', 'description'] as const)('retries a timed-out %s edit once but stops on a provider rate limit', async field => {
    const { provider, service } = generateHarness();
    provider.generate.mockRejectedValueOnce(new GatewayTimeoutException())
      .mockRejectedValueOnce(new GatewayTimeoutException())
      .mockRejectedValueOnce(new BadGatewayException('Rate limited'));
    await expect(service.rewrite(actor, { field, text: 'A family day at the theme park.' }))
      .rejects.toThrow('Rate limited');
    expect(provider.generate).toHaveBeenCalledTimes(3);
  });

  it('uses OpenAI without web tools for both the edit and the check after an incomplete search', async () => {
    const config = { get: (key: string, fallback?: string) => ({
      AI_ACTIVITY_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false', OPENAI_API_KEY: 'test',
    }[key] ?? fallback) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, new OpenAiProvider(config as any));
    const answer = (content: object) => Response.json({ status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(content) }] },
    ] });
    const text = 'Enjoy a day at a Bengaluru theme park.';
    const fetchMock = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ status: 'incomplete' }))
      .mockResolvedValueOnce(Response.json({ status: 'completed', output: [] }))
      .mockResolvedValueOnce(answer({ text }))
      .mockResolvedValueOnce(answer({ faithful: true }));
    await expect(service.rewrite(actor, { field: 'summary', text: 'A day at a theme park in Bengaluru.' }))
      .resolves.toEqual({ text, sourceBasis: 'draft', draftAttempts: 2 });
    const [search, edit, retry, review] = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(search.tool_choice).toBe('required');
    for (const request of [edit, retry, review]) {
      expect(request.tools).toBeUndefined();
      expect(request.text.format.type).toBe('json_object');
    }
  });

  it('does not retry rate-limited requests as draft edits', async () => {
    const { provider, service } = generateHarness();
    provider.generate.mockRejectedValueOnce(new BadGatewayException('Rate limited'));
    await expect(service.rewrite(actor, { field: 'description', text: 'A park visit' })).rejects.toThrow('Rate limited');
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });

  it('researches the attraction named in Full description even if the draft names a different place', async () => {
    const config = { get: (key: string) => String(key === 'AI_LISTING_REWRITE_ENABLED') };
    const text = 'Ramoji Film City';
    const context = {
      title: 'Munnar ACtivity',
      category: 'ATTRACTIONS_LANDMARKS',
      destination: 'Munnar, Kerala, India',
      summary: 'A tea estate visit in Munnar.',
    };
    const description = 'Ramoji Film City is an integrated film studio near Hyderabad. The complex features purpose-built movie sets and landscaped gardens.';
    const sources = [{ title: 'Ramoji Film City About Us', url: 'https://www.ramojifilmcity.com/about-us' }];
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: 'NO_MATCH' }, webSources: [] })
      .mockResolvedValueOnce({ content: { text: description }, webSources: sources }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);

    await expect(service.rewrite({ sub: 'u1', tenantId: 't1' } as any, { field: 'description', text, context }))
      .resolves.toEqual({ text: description, sources });
    expect(provider.generate).toHaveBeenNthCalledWith(1, expect.objectContaining({
      requireWebSearch: true,
      user: JSON.stringify({ task: 'research-listing-description', text, context }),
      system: expect.stringMatching(/search that exact name by itself first[\s\S]*Ignore conflicting context/),
    }));
    expect(provider.generate).toHaveBeenNthCalledWith(2, expect.objectContaining({
      requireWebSearch: true,
      system: expect.stringContaining('Cite the venue background'),
    }));
    expect(provider.generate).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['highlights', 'garden walk\nlake view\nwoodland paths', 'Guided garden walk\nLake views\nWoodland paths', 'Garden walk\nViews of the lake\nWoodland paths'],
    ['inclusion', 'park entry\n1 meal', 'VIP park admission\n1 meal', 'Admission to the park\n1 meal'],
    ['exclusion', 'hotel transfers\npaid games', 'Hotel transfers\nPaid arcade games', 'Hotel transfers\nGames available separately for a fee'],
  ] as const)('reviews both %s edits from the original after failed research', async (field, text, unsafe, revised) => {
    const { provider, service } = generateHarness();
    provider.generate
      .mockResolvedValueOnce({ content: { text: 'NO_MATCH' } })
      .mockResolvedValueOnce({ content: { text: 'Unsupported venue details' } })
      .mockResolvedValueOnce({ content: { text: unsafe } })
      .mockResolvedValueOnce({ content: { faithful: false } })
      .mockResolvedValueOnce({ content: { text: revised } })
      .mockResolvedValueOnce({ content: { faithful: true } });
    await expect(service.rewrite(actor, { field, text, context: { title: 'Unrelated attraction' } }))
      .resolves.toEqual({ text: revised, sourceBasis: 'draft', researchAttempts: 2, draftAttempts: 2 });
    const requests = provider.generate.mock.calls.map(([request]) => request);
    expect(requests).toHaveLength(6);
    expect(requests.filter(r => r.requireWebSearch)).toHaveLength(2);
    expect(requests.slice(2).every(r => r.allowWebSearch === false)).toBe(true);
    expect(JSON.parse(requests[2].user)).toEqual({ task: 'rewrite-listing-field', field, text });
    expect(requests[4].user).toBe(requests[2].user);
    expect(JSON.parse(requests[5].user)).toEqual({ original: text, proposed: revised });
  });

  it.each([
    ['highlights', 'park rides\nwave pool\npicnic lawn', 'Park rides\nWave pool\nPicnic lawn'],
    ['inclusion', 'entry ticket\nlocker', 'Entry ticket\nLocker'],
    ['exclusion', 'lunch\ntransport', 'Lunch\nTransport'],
  ] as const)('retries a timed-out %s search once and stops on a usable source', async (field, text, revised) => {
    const { provider, service } = generateHarness();
    const sources = [{ url: 'https://example.org/park', title: 'Park' }];
    provider.generate.mockRejectedValueOnce(new GatewayTimeoutException())
      .mockResolvedValueOnce({ content: { text: revised }, webSources: sources })
      .mockResolvedValueOnce({ content: { faithful: true } });
    await expect(service.rewrite(actor, { field, text })).resolves.toEqual({ text: revised, sources, researchAttempts: 2 });
    expect(provider.generate).toHaveBeenCalledTimes(3);
  });

  it('rejects a sourced lake name that the vendor did not give in existing highlights', async () => {
    const { provider, service } = generateHarness();
    const text = 'Family rides\nShaded picnic areas\nLakeside walking paths';
    const proposed = text + ' along Nagavara Lake';
    const revised = 'Rides for families\nShaded picnic areas\nWalking paths by the lake';
    provider.generate
      .mockResolvedValueOnce({ content: { text: proposed }, webSources: [{ title: 'Lake', url: 'https://example.org/lake' }] })
      .mockResolvedValueOnce({ content: { faithful: false } })
      .mockResolvedValueOnce({ content: { text: 'NO_MATCH' } })
      .mockResolvedValueOnce({ content: { text: revised } })
      .mockResolvedValueOnce({ content: { faithful: true } });
    await expect(service.rewrite(actor, { field: 'highlights', text }))
      .resolves.toMatchObject({ text: revised, sourceBasis: 'draft', researchAttempts: 2 });
    expect(provider.generate).toHaveBeenNthCalledWith(2, expect.objectContaining({
      user: JSON.stringify({ original: text, proposed }), allowWebSearch: false,
    }));
  });

  it.each([
    ['highlights', 'Lake views\nForest walks\nPicnic lawn', 'Lake views\nLake views\nPicnic lawn'],
    ['inclusion', 'Entry\n1 meal', 'Entry\n2 meals'],
  ] as const)('never offers an invalid %s list on retry', async (field, text, invalid) => {
    const { provider, service } = generateHarness();
    provider.generate.mockResolvedValue({ content: { text: invalid }, webSources: [{ url: 'https://example.org', title: 'Park' }] });
    await expect(service.rewrite(actor, { field, text })).rejects.toThrow('Could not verify');
    expect(provider.generate).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['Meals and drinks\nRound-trip transportation', 'Meals and beverages\nOne-way transportation'],
    ['Meals and drinks\nRound-trip transportation', 'Food and beverages\nRound-trip transportation'],
    ['Meals and drinks', 'Meals and soft drinks'],
    ['Food and drinks', 'Lunch and beverages'],
    ['Hotel transfers', 'Transfers from hotels'],
    ['Airport pickup', 'Airport pickup and drop-off'],
    ['Pickup\nDinner', 'Pickup\nDinner included'],
    ['Lunch\n2 drinks', 'Lunch\n3 drinks'],
    ['Dinner', 'Dinner for an additional fee'],
  ])('keeps the original exclusions after unsafe sourced and draft retries for %s', async (text, unsafe) => {
    const { provider, service } = generateHarness();
    provider.generate.mockResolvedValue({ content: { text: unsafe, faithful: true }, webSources: [{ title: 'Park', url: 'https://example.org' }] });
    await expect(service.rewrite(actor, { field: 'exclusion', text })).resolves.toEqual({
      text, sourceBasis: 'draft', researchAttempts: 2, draftAttempts: 2,
    });
    expect(provider.generate).toHaveBeenCalledTimes(4);
  });

  it('accepts a faithful edit after rejecting a changed direction and a narrower sourced exclusion', async () => {
    const { provider, service } = generateHarness();
    const text = 'Equipment rental\nMeals and drinks\nRound-trip transportation';
    const sources = [{ title: 'Park', url: 'https://example.org' }];
    const narrowed = 'Bicycle rental\nMeals and drinks\nRound-trip transportation';
    const revised = 'Equipment rental\nMeals and beverages\nRound-trip transportation';
    provider.generate
      .mockResolvedValueOnce({ content: { text: narrowed }, webSources: sources })
      .mockResolvedValueOnce({ content: { faithful: false } })
      .mockResolvedValueOnce({ content: { text: 'NO_MATCH' } })
      .mockResolvedValueOnce({ content: { text: 'Equipment rental\nMeals and beverages\nTransportation' } })
      .mockResolvedValueOnce({ content: { text: revised } })
      .mockResolvedValueOnce({ content: { faithful: true } });
    await expect(service.rewrite(actor, { field: 'exclusion', text })).resolves.toEqual({
      text: revised, sourceBasis: 'draft', researchAttempts: 2, draftAttempts: 2,
    });
    expect(provider.generate).toHaveBeenNthCalledWith(2, expect.objectContaining({
      user: JSON.stringify({ original: text, proposed: narrowed }), allowWebSearch: false,
    }));
  });

  it.each(['inclusion', 'exclusion', 'highlights'] as const)('cannot populate empty %s from unsourced guesses', async field => {
    const { provider, service } = generateHarness();
    provider.generate.mockResolvedValue({ content: { text: 'Lunch\nTransport\nEntry' } });
    await expect(service.rewrite(actor, { field, text: '', context: { title: 'Park' } })).rejects.toThrow('Could not verify');
    expect(provider.generate).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['highlights', 'Family rides\nShaded picnic areas\nLakeside walking paths'],
    ['inclusion', 'One-day park admission\nAccess to family rides'],
    ['exclusion', 'Meals and drinks\nRound-trip transportation'],
  ] as const)('retries unchanged %s once and reports a no-op if the valid list is still identical', async (field, text) => {
    const { provider, service } = generateHarness();
    provider.generate.mockResolvedValue({ content: { text } });
    await expect(service.rewrite(actor, { field, text })).resolves.toEqual({
      text, sourceBasis: 'draft', researchAttempts: 2, draftAttempts: 2,
    });
    expect(provider.generate).toHaveBeenCalledTimes(4);
    expect(provider.generate).toHaveBeenLastCalledWith(expect.objectContaining({
      allowWebSearch: false, system: expect.stringContaining('Rephrase at least one line'),
    }));
  });

  it('researches exclusion wording without adding items or using the old tone preference', async () => {
    const config = { get: jest.fn((key: string, fallback?: string) => ({
      AI_LISTING_REWRITE_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false',
    } as Record<string, string>)[key] ?? fallback) };
    const sources = [{ title: 'Ramoji Film City packages', url: 'https://rfcadmin.ramojifilmcity.com/daytour/packages' }];
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: '- Hotel pickup and drop-off\n- Arcade games, payable separately' }, webSources: sources })
      .mockResolvedValueOnce({ content: { faithful: true } })
      .mockResolvedValueOnce({ content: { text: 'Hotel pickup and drop-off\nArcade games\nDrinks' }, webSources: sources })
      .mockResolvedValue({ content: { text: 'NO_MATCH' }, webSources: sources }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const original = { field: 'exclusion', text: 'hotel pickup and drop off\npaid arcade games', tone: 'luxury',
      context: { title: 'Ramoji Film City', destination: 'Hyderabad, India' } } as const;
    const vendor = { sub: 'u1', tenantId: 't1' } as any;

    await expect(service.rewrite(vendor, original)).resolves.toEqual({ text: 'Hotel pickup and drop-off\nArcade games, payable separately', sources });
    expect(provider.generate).toHaveBeenCalledWith(expect.objectContaining({
      requireWebSearch: true,
      system: expect.stringMatching(/Never add to the vendor’s list[\s\S]*matter-of-fact wording/),
      user: JSON.stringify({ task: 'research-listing-exclusion', items: ['hotel pickup and drop off', 'paid arcade games'],
        context: original.context }),
    }));
    await expect(service.rewrite(vendor, original)).resolves.toMatchObject({ text: original.text, draftAttempts: 2 });
    await expect(service.rewrite(vendor, { ...original, text: '' })).rejects.toThrow('Add the exact package name');
    provider.generate.mockResolvedValue({ content: { text: 'Hotel pickup and drop-off, available separately for an additional fee.\nArcade games' }, webSources: sources });
    await expect(service.rewrite(vendor, original)).resolves.toMatchObject({ text: original.text, draftAttempts: 2 });
  });

  it('researches three to six highlights from the product title without a tone or existing notes', async () => {
    const config = { get: (key: string, fallback?: string) => ({ AI_LISTING_REWRITE_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false' }[key] ?? fallback) };
    const webSources = [{ title: 'Ramoji Film City FAQ', url: 'https://www.ramojifilmcity.com/faq' }];
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: '1. Purpose-built movie sets\n2. Themed gardens\n3. Film studio complex near Hyderabad' }, webSources })
      .mockResolvedValue({ content: { text: 'Purpose-built sets\nThemed gardens' }, webSources }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;
    const input = { field: 'highlights', text: '', tone: 'luxury', context: { title: 'Ramoji Film City' } } as const;

    await expect(service.rewrite(vendor, input)).resolves.toEqual({
      text: 'Purpose-built movie sets\nThemed gardens\nFilm studio complex near Hyderabad', sources: webSources,
    });
    expect(provider.generate).toHaveBeenCalledWith(expect.objectContaining({
      requireWebSearch: true,
      system: expect.stringContaining('Use clear, polished, matter-of-fact wording.'),
      user: JSON.stringify({ task: 'research-listing-highlights', items: [], context: { title: 'Ramoji Film City' } }),
    }));
    await expect(service.rewrite(vendor, input)).rejects.toThrow('Could not verify enough highlights');
  });

  it('uses the current title, summary and description when highlights are empty, and retries promotional wording', async () => {
    const config = { get: (key: string) => String(key === 'AI_LISTING_REWRITE_ENABLED') };
    const summary = 'A full-day visit to Ramoji Film City.';
    const description = 'Full-day visit to Ramoji Film City with food and an evening show.';
    const context = { title: 'Munnar ACtivity', destination: 'Munnar, Kerala, India', summary, description };
    const highlights = 'Full-day visit to Ramoji Film City\nFood and an evening show included\nPurpose-built film sets at the venue';
    const sources = [{ title: 'About Ramoji Film City', url: 'https://www.ramojifilmcity.com/about-us' }];
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: highlights.replace('Purpose-built film sets at the venue', 'Explore the purpose-built film sets') }, webSources: sources })
      .mockResolvedValue({ content: { text: highlights }, webSources: sources }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;

    await expect(service.rewrite(vendor, { field: 'highlights', text: '', context }))
      .resolves.toEqual({ text: highlights, sources, researchAttempts: 2 });
    expect(provider.generate).toHaveBeenNthCalledWith(1, expect.objectContaining({
      requireWebSearch: true,
      user: JSON.stringify({ task: 'research-listing-highlights', items: [], context }),
      system: expect.stringMatching(/read the full description, short summary, product title[\s\S]*search the specific attraction named in the full description or short summary by itself first/i),
    }));
    expect(provider.generate).toHaveBeenNthCalledWith(2, expect.objectContaining({
      requireWebSearch: true,
      system: expect.stringContaining('Include an inline source citation'),
    }));
    await expect(service.rewrite(vendor, { field: 'highlights', text: '', context: { description } }))
      .resolves.toEqual({ text: highlights, sources });
    await expect(service.rewrite(vendor, { field: 'highlights', text: '' }))
      .rejects.toThrow('Add the attraction name or experience details');
    expect(provider.generate).toHaveBeenCalledTimes(3);
  });

  it('rejects extra inclusions in a supplied list and asks for package details when the source cannot verify them', async () => {
    const config = { get: (key: string, fallback?: string) => ({ AI_LISTING_REWRITE_ENABLED: 'true', AI_RATE_LIMIT_ENABLED: 'false' }[key] ?? fallback) };
    const webSources = [{ title: 'Ramoji Film City Studio Tour', url: 'https://www.ramojifilmcity.com/studio-tour/' }];
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: 'Studio tour\nLunch' }, webSources })
      .mockResolvedValue({ content: { text: 'NO_MATCH' }, webSources }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;
    const input = { field: 'inclusion', text: 'studio tour', context: { title: 'Ramoji Film City' } } as const;

    await expect(service.rewrite(vendor, input)).rejects.toThrow('Could not verify what this ticket includes');
    await expect(service.rewrite(vendor, { ...input, text: '' })).rejects.toThrow('Add the exact package name');
    provider.generate.mockResolvedValueOnce({ content: { text: 'Ramoji Film City studio tour' }, webSources })
      .mockResolvedValueOnce({ content: { faithful: true } });
    await expect(service.rewrite(vendor, input)).resolves.toEqual({ text: 'Ramoji Film City studio tour', sources: webSources });
  });

  it.each([
    ['inclusion', 'The ticket includes a guided studio tour'],
    ['exclusion', 'Hotel transfers are not included'],
  ] as const)('uses the current listing to extract sourced %s terms without inventing them', async (field, term) => {
    const config = { get: (key: string) => String(key === 'AI_LISTING_REWRITE_ENABLED') };
    const sources = [{ title: 'Ramoji Film City FAQ', url: 'https://www.ramojifilmcity.com/faq' }];
    const context = {
      title: 'Munnar Activity',
      summary: 'A visit to Ramoji Film City',
      description: 'The ticket includes a guided studio tour. Hotel transfers are not included. The venue features gardens and live entertainment.',
    };
    const answer = 'DRAFT\nThe ticket includes a guided studio tour\nHotel transfers are not included';
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: answer }, webSources: sources })
      .mockResolvedValueOnce({ content: { text: answer + '\nBuffet lunch' }, webSources: sources })
      .mockResolvedValue({ content: { text: answer } }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;
    const input = { field, text: '', context };

    await expect(service.rewrite(vendor, input)).resolves.toEqual({ text: term, sources, sourceBasis: 'draft' });
    expect(provider.generate).toHaveBeenCalledWith(expect.objectContaining({
      requireWebSearch: true,
      system: expect.stringContaining('copy the shortest self-contained, verbatim phrase or clause'),
      user: JSON.stringify({ task: 'research-listing-' + field, items: [], context }),
    }));
    await expect(service.rewrite(vendor, input)).rejects.toThrow('Could not verify what this ticket');
    await expect(service.rewrite(vendor, input)).rejects.toThrow('Could not verify what this ticket');
  });

  it('allows official terms for a named ticket but rejects a package the draft does not name', async () => {
    const config = { get: (key: string) => String(key === 'AI_LISTING_REWRITE_ENABLED') };
    const sources = [{ title: 'Ramoji Studio Tour Packages', url: 'https://www.ramojifilmcity.com/studio-tour/ramoji-studio-tour-packages' }];
    const provider = { generate: jest.fn()
      .mockResolvedValueOnce({ content: { text: 'PACKAGE: Ramoji Studio Tour\nBuffet lunch' }, webSources: sources })
      .mockResolvedValueOnce({ content: { text: 'PACKAGE: Ramoji Studio Tour\nTaxes apply.' }, webSources: sources })
      .mockResolvedValueOnce({ content: { text: 'PACKAGE: Ramoji Studio Tour\nBuffet lunch' }, webSources: sources }) };
    const service = new ActivityAiService(config as any, {} as any, {} as any, provider as any);
    const vendor = { sub: 'u1', tenantId: 't1' } as any;
    const input = { field: 'exclusion', text: '' } as const;

    await expect(service.rewrite(vendor, { ...input, context: { description: 'A visit to Ramoji Film City' } }))
      .rejects.toThrow('Could not verify what this ticket excludes');
    await expect(service.rewrite(vendor, { ...input, context: { description: 'The ticket is for the Ramoji Studio Tour.' } }))
      .resolves.toEqual({ text: 'Buffet lunch', sources, sourceBasis: 'package' });
    expect(provider.generate).toHaveBeenCalledTimes(3);
  });

  it('does not enforce the persistent per-user limit when disabled', async () => {
    const prisma = { auditLog: { count: jest.fn().mockResolvedValue(1), create: jest.fn() } };
    const config = { get: jest.fn().mockImplementation((key: string, fallback?: string) => ({ AI_ACTIVITY_ENABLED: 'true', AI_IMAGE_SEARCH_ENABLED: 'false', AI_RATE_LIMIT_ENABLED: 'false', AI_MAX_REQUESTS_PER_USER_PER_DAY: '1' }[key] ?? fallback)) };
    const provider = { generate: jest.fn().mockResolvedValue({ model: 'mock', content: { Basic_Info: [{ product_name: 'Walk' }], Experience: [{}], Options: [] } }) };
    const service = new ActivityAiService(config as any, {} as any, prisma as any, provider as any);
    await expect(service.generate({ sub: 'u1', tenantId: 't1' } as any, { activityName: 'Walk' } as any)).resolves.toBeTruthy();
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });

  it('serializes the persistent check and record when Prisma transactions are available', async () => {
    const tx = { $queryRaw: jest.fn().mockResolvedValue([]), auditLog: { count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue({ id: "evt-test-1" }) } };
    const prisma = { $queryRaw: jest.fn(), $transaction: jest.fn(async (callback: (value: any) => Promise<void>) => callback(tx)), auditLog: tx.auditLog };
    const config = { get: jest.fn().mockImplementation((key: string, fallback?: string) => ({ AI_ACTIVITY_ENABLED: 'true', AI_IMAGE_SEARCH_ENABLED: 'false', AI_RATE_LIMIT_ENABLED: 'true' }[key] ?? fallback)) };
    const provider = { generate: jest.fn().mockResolvedValue({ model: 'mock', content: { Basic_Info: [{ product_name: 'Walk' }], Experience: [{}], Options: [] } }) };
    const service = new ActivityAiService(config as any, {} as any, prisma as any, provider as any);
    await service.generate({ sub: 'u1', tenantId: 't1' } as any, { activityName: 'Walk' } as any);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
