import { BadGatewayException, GatewayTimeoutException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiProvider, AiProviderResult } from './ai-provider.interface';
import { stripOuterQuotes } from './groq.provider';

type OpenAiResponse = {
  status?: string;
  model?: string;
  output?: Array<{ type: string; content?: Array<{ type: string; text?: string }> }>;
  usage?: Record<string, unknown>;
};

@Injectable()
export class OpenAiProvider implements AiProvider {
  constructor(private readonly config: ConfigService) {}

  async generate(input: { system: string; user: string }): Promise<AiProviderResult> {
    const apiKey = stripOuterQuotes(this.config.get<string>('OPENAI_API_KEY'));
    if (!apiKey) throw new ServiceUnavailableException('OpenAI activity creation is not configured.');

    const model = stripOuterQuotes(this.config.get<string>('OPENAI_MODEL')) || 'gpt-4.1-mini';
    const timeoutMs = Number(this.config.get<string>('AI_REQUEST_TIMEOUT_MS', '30000')) || 30000;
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
          input: `Use the supplied activity data to return a JSON object.\n${input.user}`,
          text: { format: { type: 'json_object' } },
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
    const raw = result.output
      ?.flatMap(item => item.type === 'message' ? item.content ?? [] : [])
      .filter(part => part.type === 'output_text')
      .map(part => part.text)
      .join('');
    let content: unknown;
    try { content = JSON.parse(raw || ''); } catch { throw new BadGatewayException('OpenAI returned invalid draft JSON.'); }
    if (!content || typeof content !== 'object' || Array.isArray(content)) {
      throw new BadGatewayException('OpenAI returned an invalid draft object.');
    }
    return { content, model: result.model || model, usage: result.usage, metadata: { provider: 'openai', webSearch: false } };
  }
}
