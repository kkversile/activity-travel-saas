import { OpenAiProvider } from './openai.provider';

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

  it('rejects incomplete output without presenting it as a draft', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ status: 'incomplete' })));
    await expect(new OpenAiProvider(config as any).generate({ system: 'system', user: 'input' })).rejects.toThrow('OpenAI returned an incomplete activity draft.');
  });
});
