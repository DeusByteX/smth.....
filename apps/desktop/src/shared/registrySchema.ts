import { z } from 'zod';
import rawRegistry from './registry.json';

export const RegistryProtocolSchema = z.enum([
  'openai',
  'anthropic',
  'gemini',
  'bedrock',
  'azure',
  'ollama',
  'custom',
]);

export const RegistryAuthStyleSchema = z.enum([
  'bearer',
  'x-api-key',
  'api-key',
  'query',
  'none',
  'sigv4',
]);

export const RegistryCategorySchema = z.enum([
  'Cloud',
  'Aggregator',
  'Local',
  'Enterprise',
  'Regional',
]);

export const RegistryPresetSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-z0-9._-]+$/i),
  name: z.string().min(1).max(100),
  protocol: RegistryProtocolSchema,
  defaultBaseUrl: z.string().url().refine(
    (u) => u.startsWith('http://') || u.startsWith('https://'),
    'Base URL must use http:// or https://'
  ),
  authStyle: RegistryAuthStyleSchema,
  modelsEndpoint: z.string().max(128).default('/models'),
  extraHeaders: z.record(z.string(), z.string()).default({}),
  docsUrl: z.string().max(512).default(''),
  hasFreeTier: z.boolean().default(false),
  lockedModelHint: z.string().max(300).default('Detection not available.'),
  icon: z.string().max(40).default('cpu'),
  category: RegistryCategorySchema.default('Cloud'),
  isLocal: z.boolean().default(false),
  verified: z.string().nullable().default(null),
});

export type RegistryProtocol = z.infer<typeof RegistryProtocolSchema>;
export type RegistryAuthStyle = z.infer<typeof RegistryAuthStyleSchema>;
export type RegistryCategory = z.infer<typeof RegistryCategorySchema>;
export type RegistryPreset = z.infer<typeof RegistryPresetSchema>;

export const BUILTIN_REGISTRY: RegistryPreset[] = z
  .array(RegistryPresetSchema)
  .parse(rawRegistry);

export function parseCustomPresetJson(
  rawText: string
): { ok: true; presets: RegistryPreset[] } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const res = z.array(RegistryPresetSchema).min(1).safeParse(items);
  if (!res.success) {
    const issue = res.error.issues[0];
    return {
      ok: false,
      error: issue ? `${issue.path.join('.')}: ${issue.message}` : 'Preset schema validation failed.',
    };
  }
  return { ok: true, presets: res.data };
}

export function mergeRegistry(customPresets: RegistryPreset[]): RegistryPreset[] {
  const byId = new Map<string, RegistryPreset>();
  for (const p of BUILTIN_REGISTRY) byId.set(p.id, p);
  for (const p of customPresets) byId.set(p.id, p);
  return Array.from(byId.values());
}
