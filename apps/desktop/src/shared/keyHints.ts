export interface KeyPrefixRule {
  providerId: string;
  providerName: string;
  prefix: string;
}

export const KEY_PREFIX_RULES: KeyPrefixRule[] = [
  { providerId: 'anthropic', providerName: 'Anthropic', prefix: 'sk-ant-' },
  { providerId: 'openrouter', providerName: 'OpenRouter', prefix: 'sk-or-' },
  { providerId: 'openai', providerName: 'OpenAI', prefix: 'sk-' },
  { providerId: 'nvidia', providerName: 'NVIDIA NIM', prefix: 'nvapi-' },
  { providerId: 'groq', providerName: 'Groq', prefix: 'gsk_' },
  { providerId: 'gemini', providerName: 'Google AI Studio', prefix: 'AIza' },
  { providerId: 'xai', providerName: 'xAI', prefix: 'xai-' },
  { providerId: 'huggingface', providerName: 'Hugging Face', prefix: 'hf_' },
];

export function getKeyPlaceholder(presetIdOrKind: string, isLocal: boolean): string {
  if (isLocal) return 'Optional for local server';
  const match = KEY_PREFIX_RULES.find((r) => r.providerId === presetIdOrKind.toLowerCase());
  return match ? `${match.prefix}...` : 'Enter API key';
}

export function checkKeyPrefixMismatch(apiKey: string, presetIdOrKind: string): string | null {
  const key = apiKey.trim();
  if (!key || key.length < 6) return null;

  const target = presetIdOrKind.toLowerCase();
  const expected = KEY_PREFIX_RULES.find((r) => r.providerId === target);
  if (!expected) return null;
  if (key.startsWith(expected.prefix)) return null;

  const matchedOther = KEY_PREFIX_RULES.find(
    (r) => r.providerId !== expected.providerId && key.startsWith(r.prefix)
  );
  if (matchedOther) {
    return `This key looks like ${matchedOther.providerName}'s key. ${expected.providerName} keys usually start with ${expected.prefix}.`;
  }
  return `${expected.providerName} keys usually start with ${expected.prefix}.`;
}
