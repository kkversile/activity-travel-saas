import { OpenAiProvider, WebSearchUnavailableException } from './openai.provider';

describe('OpenAiProvider', () => {
  const config = { get: (key: string, fallback?: string) => ({
    OPENAI_API_KEY: 'test-key', OPENAI_MODEL: 'test-model',
  }[key] ?? fallback) };
  afterEach(() => jest.restoreAllMocks());

  it('requests JSON, disables response storage, and reads message text and usage', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      status: 'completed',
      model: 'test-snapshot',
      output: [
        { type: 'reasoning', content: [{ type: 'output_text', text: 'ignored' }] },
        { type: 'message', content: [{ type: 'output_text', text: '{"Experience":[]}' }] },
      ],
      usage: { input_tokens: 8 },
    })));
    const output = await new OpenAiProvider(config as any).generate({ system: 'Return a JSON object', user: 'Draft of a walk' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer test-key' });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: 'test-model', instructions: 'Return a JSON object', input: 'Use the supplied activity data to return a JSON object.\nDraft of a walk',
      text: { format: { type: 'json_object' } }, store: false,
    });
    expect(output).toMatchObject({ content: { Experience: [] }, model: 'test-snapshot', usage: { input_tokens: 8 } });
  });

  it('keeps provider error bodies out of authentication errors', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('provider-private body', { status: 401 }));
    await expect(new OpenAiProvider(config as any).generate({ system: 'system', user: 'input' })).rejects.toThrow('OpenAI rejected the configured credential.');
  });

  it('distinguishes a rejected search tool from an invalid model', async () => {
    const invalid = (param: string) => Response.json({ error: { param } }, { status: 400 });
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(invalid('tools[0].type')).mockResolvedValueOnce(invalid('model'));
    const provider = new OpenAiProvider(config as any);
    const request = { system: 'Research the venue', user: 'A theme park', requireWebSearch: true };
    await expect(provider.generate(request)).rejects.toBeInstanceOf(WebSearchUnavailableException);
    await expect(provider.generate(request)).rejects.toThrow('HTTP 400');
  });

  it('requires web search for researched wording and separates trusted citations from the paste-ready text', async () => {
    const sentence = 'Ramoji Film City is a film studio complex in Hyderabad.';
    const url = 'https://www.ramojifilmcity.com/about-us';
    const text = `${sentence} ([Official site](${url}))`;
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      status: 'completed',
      output: [
        { type: 'web_search_call', status: 'completed' },
        { type: 'message', content: [{ type: 'output_text', text,
          annotations: [{ type: 'url_citation', url, title: 'About Ramoji Film City', start_index: sentence.length + 1, end_index: text.length }],
        }] },
      ],
    })));

    const result = await new OpenAiProvider(config as any).generate({ system: 'Research the venue', user: 'Ramoji Film City', requireWebSearch: true });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ tools: [{ type: 'web_search' }], tool_choice: 'required', store: false, input: 'Ramoji Film City' });
    expect(body.text).toBeUndefined();
    expect(result).toMatchObject({ content: { text: sentence }, webSources: [{ url, title: 'About Ramoji Film City' }] });
  });

  it('reads image tool results only and ignores model-written links and unfinished calls', async () => {
    const hit = { type: 'image_result', image_url: 'https://photo.example/real.jpg' };
    const mock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      status: 'completed', output: [
        { type: 'web_search_call', status: 'completed', results: [{ type: 'text_result' }, hit] },
        { type: 'web_search_call', status: 'searching', results: null },
        { type: 'message', content: [{ type: 'output_text', text: 'https://untrusted.example/fake' }] },
      ],
    }));
    const result = await new OpenAiProvider(config as any).searchImages('Garden', 'Munnar', 'Tea tour');
    expect(result).toEqual({ images: [hit], phrase: '' });
    expect(JSON.parse(String(mock.mock.calls[0][1]?.body))).toMatchObject({
      model: 'test-model', store: false, include: ['web_search_call.results'], max_tool_calls: 1,
      tools: [{ type: 'web_search', search_content_types: ['image', 'text'] }],
    });
  });

  it('rejects incomplete output without presenting it as a draft', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ status: 'incomplete' })));
    await expect(new OpenAiProvider(config as any).generate({ system: 'system', user: 'input' })).rejects.toThrow('OpenAI returned an incomplete activity draft.');
  });
});
