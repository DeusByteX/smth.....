export type ModelType =
  | 'chat'
  | 'completion'
  | 'embedding'
  | 'rerank'
  | 'vision'
  | 'safety'
  | 'pii'
  | 'speech'
  | 'media'
  | 'other';

export interface ClassifiedModel {
  id: string;
  displayName: string;
  modelType: ModelType;
  inferred: boolean;
  locked?: boolean;
}

const RULES: Array<{ type: ModelType; pattern: RegExp }> = [
  { type: 'embedding', pattern: /(embed|e5-|bge-|nv-embed|text-embedding|retrieval-qa)/i },
  { type: 'rerank', pattern: /(rerank|bge-reranker|nv-rerank)/i },
  { type: 'safety', pattern: /(guard|safety|shield|moderation|llama-guard|nemotron-safety|aegis)/i },
  { type: 'pii', pattern: /(\bpii\b|\bner\b|gliner|deid|redaction)/i },
  { type: 'speech', pattern: /(whisper|parakeet|riva|\btts\b|\basr\b|speech|audio|voice|bark|fastpitch)/i },
  { type: 'media', pattern: /(stable-diffusion|sdxl|flux|video|cosmos|imagen|dall-e|sora|\bsvd\b|edify|trellis)/i },
  { type: 'completion', pattern: /(starcoder2?|codegemma|codellama-.*-base|instruct-base|-base$|babbage-002|davinci-002)/i },
  { type: 'vision', pattern: /(vision|\bvlm\b|llava|neva|vila|pixtral|qwen.*-vl|deplot|kosmos|paligemma|internvl)/i },
];

export function classifyModel(id: string, apiType?: string): { modelType: ModelType; inferred: boolean } {
  if (apiType) {
    const t = apiType.toLowerCase();
    if (t === 'chat' || t === 'completion' || t === 'embedding' || t === 'rerank' || t === 'vision' || t === 'safety' || t === 'pii' || t === 'speech' || t === 'media') {
      return { modelType: t, inferred: false };
    }
  }
  for (const rule of RULES) {
    if (rule.pattern.test(id)) {
      return { modelType: rule.type, inferred: true };
    }
  }
  return { modelType: 'chat', inferred: true };
}

export function isChatCapable(modelType: ModelType): boolean {
  return modelType === 'chat' || modelType === 'vision';
}

export const PREFERRED_CHAT_MODELS: Record<string, string[]> = {
  nvidia: [
    'meta/llama-3.3-70b-instruct',
    'meta/llama-3.1-70b-instruct',
    'meta/llama-3.1-8b-instruct',
    'nvidia/llama-3.1-nemotron-70b-instruct',
  ],
  openai: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
  anthropic: ['claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022'],
  groq: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  openrouter: ['openai/gpt-4o-mini', 'anthropic/claude-3.5-haiku'],
  deepseek: ['deepseek-chat', 'deepseek-reasoner'],
  mistral: ['mistral-small-latest', 'codestral-latest'],
};

export function pickPreferredChatModel(
  items: ClassifiedModel[],
  presetKey?: string
): ClassifiedModel | null {
  const candidates = items.filter((m) => isChatCapable(m.modelType) && !m.locked);
  if (candidates.length === 0) return null;

  const preferred = presetKey ? PREFERRED_CHAT_MODELS[presetKey.toLowerCase()] : undefined;
  if (preferred) {
    for (const prefId of preferred) {
      const found = candidates.find((c) => c.id === prefId);
      if (found) return found;
    }
  }
  return candidates[0];
}
