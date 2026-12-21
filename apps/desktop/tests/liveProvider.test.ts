import { describe, expect, it } from 'vitest';
import { testProviderConnection } from '../src/main/providers';

const baseUrl = process.env.OMNI_TEST_BASE_URL;
const apiKey = process.env.OMNI_TEST_API_KEY;
const model = process.env.OMNI_TEST_MODEL;
const shouldRun = Boolean(baseUrl && apiKey && model);

describe('live provider hook (env vars OMNI_TEST_*)', () => {
  it.skipIf(!shouldRun)('connects to live provider without logging API key', async () => {
    const res = await testProviderConnection({
      baseUrl: baseUrl!,
      model: model!,
      kind: baseUrl!.includes('anthropic') ? 'anthropic' : 'openai',
      apiKey: apiKey!,
    });
    expect(res.ok).toBe(true);
    expect(JSON.stringify(res)).not.toContain(apiKey!);
  });
});
