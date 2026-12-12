import { BadGatewayException, GatewayTimeoutException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiProvider, AiProviderResult, AiWebSource } from './ai-provider.interface';
import { stripOuterQuotes } from './groq.provider';

type Citation = { type: string; title?: string; url?: string; start_index?: number; end_index?: number };
type OutputPart = { type: string; text?: string; annotations?: Citation[] };
type OpenAiResponse = {
  status?: string;
  model?: string;
  output?: Array<{ type: string; status?: string; content?: OutputPart[] }>;
  usage?: Record<string, unknown>;
};

function readWebResult(parts: OutputPart[]) {
  const sources = new Map<string, AiWebSource>();
  const text = parts.map(part => {
    const characters = Array.from(part.text || '');
    const citations = (part.annotations || []).filter(annotation => annotation.type === 'url_citation')
      .sort((a, b) => (b.start_index ?? -1) - (a.start_index ?? -1));
    for (const citation of citations) {
      const { url, start_index: start, end_index: end } = citation;
      if (!url) continue;
      let destination: URL;
      try { destination = new URL(url); } catch { continue; }
      if (destination.protocol !== 'https:' || destination.username || destination.password) continue;
      sources.set(destination.href, { url: destination.href, title: citation.title?.trim().slice(0, 160) || destination.hostname });
      if (start === undefined || end === undefined || start < 0 || end <= start || end > characters.length) continue;
      if (characters.slice(start, end).join('').includes(url)) characters.splice(start, end - start);
    }
    return characters.join('');
  }).join('').replace(/[ \t]+(?=\r?\n)/g, '').trim();
  return { text, sources: [...sources.values()].reverse().slice(0, 3) };
}

@Injectable()
export class OpenAiProvider implements AiProvider {
  constructor(private readonly config: ConfigService) {}

  async generate(input: Parameters<AiProvider['generate']>[0]): Promise<AiProviderResult> {
    const apiKey = stripOuterQuotes(this.config.get<string>('OPENAI_API_KEY'));
    if (!apiKey) throw new ServiceUnavailableException('OpenAI activity creation is not configured.');

    const model = stripOuterQuotes(this.config.get<string>('OPENAI_MODEL')) || 'gpt-4.1-mini';
    const timeoutMs = Math.min(input.timeoutMs ?? Infinity, Number(this.config.get<string>('AI_REQUEST_TIMEOUT_MS', '30000')) || 30000);
    const maxOutputTokens = Number(this.config.get<string>('AI_MAX_COMPLETION_TOKENS', '3500')) || 3500;
    let response: Response;
    let result: OpenAiResponse;
    try {
      response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          instructions: input.system,
          ...(input.requireWebSearch ? {
            input: input.user,
            tools: [{ type: 'web_search', search_context_size: 'low' }],
            tool_choice: 'required',
            max_tool_calls: 3,
          } : {
            input: `Use the supplied activity data to return a JSON object.\n${input.user}`,
            text: { format: { type: 'json_object' } },
          }),
          max_output_tokens: maxOutputTokens,
          store: false,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 401 || response.status === 403) {
        throw new ServiceUnavailableException('OpenAI rejected the configured credential.');
      }
      if (response.status === 429) throw new BadGatewayException('OpenAI is temporarily rate limited. Try again shortly.');
      if (!response.ok) throw new BadGatewayException(`OpenAI could not generate a draft (HTTP ${response.status}).`);
      result = await response.json() as OpenAiResponse;
    } catch (error) {
      if (error instanceof ServiceUnavailableException || error instanceof BadGatewayException) throw error;
      if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
        throw new GatewayTimeoutException('OpenAI generation timed out.');
      }
      throw new BadGatewayException('OpenAI could not return an activity draft.');
    }

    if (result.status !== 'completed') throw new BadGatewayException('OpenAI returned an incomplete activity draft.');
    const parts = result.output
      ?.flatMap(item => item.type === 'message' ? item.content ?? [] : [])
      .filter(part => part.type === 'output_text') ?? [];
    if (input.requireWebSearch) {
      const searched = result.output?.some(item => item.type === 'web_search_call' && item.status === 'completed') ?? false;
      const { text, sources } = readWebResult(parts);
      return { content: { text }, model: result.model || model, usage: result.usage,
        metadata: { provider: 'openai', webSearch: searched }, webSources: searched ? sources : [] };
    }
    const raw = parts.map(part => part.text).join('');
    let content: unknown;
    try { content = JSON.parse(raw || ''); } catch { throw new BadGatewayException('OpenAI returned invalid draft JSON.'); }
    if (!content || typeof content !== 'object' || Array.isArray(content)) {
      throw new BadGatewayException('OpenAI returned an invalid draft object.');
    }
    return { content, model: result.model || model, usage: result.usage, metadata: { provider: 'openai', webSearch: false } };
  }
}
