import type { ProviderKind } from '../shared/types';

export type ProtocolAdapter = 'openai-compatible' | 'anthropic';

export interface ProviderPreset {
  id: string;
  label: string;
  kind: ProviderKind;
  adapter: ProtocolAdapter;
  baseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  supportsOrgId: boolean;
  supportsCustomHeaders: boolean;
  modelsEndpoint?: string;
  fallbackModels: string[];
}

/**
 * Step 2 active presets (OpenAI-compatible and Anthropic adapters).
 * Additional vendors & adapters (Gemini, Vertex, Azure OpenAI, Bedrock) are queued in docs/providers.md.
 */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    supportsOrgId: true,
    supportsCustomHeaders: false,
    modelsEndpoint: '/models',
    fallbackModels: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    kind: 'anthropic',
    adapter: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
    requiresKey: true,
    supportsOrgId: false,
    supportsCustomHeaders: false,
    modelsEndpoint: '/models',
    fallbackModels: ['claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openrouter',
    adapter: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    requiresKey: true,
    supportsOrgId: false,
    supportsCustomHeaders: true,
    modelsEndpoint: '/models',
    fallbackModels: ['openai/gpt-4o-mini', 'anthropic/claude-3.7-sonnet'],
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    kind: 'nvidia',
    adapter: 'openai-compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'meta/llama-3.3-70b-instruct',
    requiresKey: true,
    supportsOrgId: false,
    supportsCustomHeaders: false,
    modelsEndpoint: '/models',
    fallbackModels: ['meta/llama-3.3-70b-instruct'],
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'groq',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
    supportsOrgId: false,
    supportsCustomHeaders: false,
    modelsEndpoint: '/models',
    fallbackModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'custom',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    supportsOrgId: false,
    supportsCustomHeaders: false,
    modelsEndpoint: '/models',
    fallbackModels: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'mistral',
    label: 'Mistral',
    kind: 'custom',
    adapter: 'openai-compatible',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    requiresKey: true,
    supportsOrgId: false,
    supportsCustomHeaders: false,
    modelsEndpoint: '/models',
    fallbackModels: ['mistral-small-latest', 'codestral-latest'],
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    kind: 'ollama',
    adapter: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:7b',
    requiresKey: false,
    supportsOrgId: false,
    supportsCustomHeaders: false,
    modelsEndpoint: '/models',
    fallbackModels: ['qwen2.5-coder:7b', 'llama3.2'],
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    kind: 'lmstudio',
    adapter: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    requiresKey: false,
    supportsOrgId: false,
    supportsCustomHeaders: false,
    modelsEndpoint: '/models',
    fallbackModels: ['local-model'],
  },
  {
    id: 'custom-openai',
    label: 'Custom OpenAI-compatible',
    kind: 'custom',
    adapter: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:8080/v1',
    defaultModel: 'default',
    requiresKey: false,
    supportsOrgId: true,
    supportsCustomHeaders: true,
    modelsEndpoint: '/models',
    fallbackModels: [],
  },
  {
    id: 'custom-anthropic',
    label: 'Custom Anthropic-compatible',
    kind: 'anthropic',
    adapter: 'anthropic',
    baseUrl: 'http://127.0.0.1:8080/v1',
    defaultModel: 'default',
    requiresKey: false,
    supportsOrgId: false,
    supportsCustomHeaders: true,
    modelsEndpoint: '/models',
    fallbackModels: [],
  },
];

export function getProviderPresetById(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === id);
}
