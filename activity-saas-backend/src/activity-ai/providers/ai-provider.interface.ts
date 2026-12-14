export type AiWebSource = { title: string; url: string };
export type AiProviderResult = { content: unknown; model: string; usage?: Record<string, unknown>; metadata?: Record<string, unknown>; webSources?: AiWebSource[] };
export interface AiProvider {
  generate(input: { system: string; user: string; allowWebSearch?: boolean; requireWebSearch?: boolean; timeoutMs?: number }): Promise<AiProviderResult>;
}
