import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { autoDetectProvider, normalizeBaseUrl, parseProviderSnippet } from '../src/main/autoDetect';
import { BUILTIN_REGISTRY, parseCustomPresetJson } from '../src/shared/registrySchema';

const servers: http.Server[] = [];

function startMockServer(handler: http.RequestListener): Promise<{ url: string; server: http.Server }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    servers.push(server);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve({ url: `http://127.0.0.1:${addr.port}`, server });
      }
    });
  });
}

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop()!;
    await new Promise<void>((r) => s.close(() => r()));
  }
});

describe('registry.json & custom preset import', () => {
  it('loads 45+ valid presets with required metadata', () => {
    expect(BUILTIN_REGISTRY.length).toBeGreaterThanOrEqual(45);
    const ids = new Set(BUILTIN_REGISTRY.map((p) => p.id));
    expect(ids.has('openai')).toBe(true);
    expect(ids.has('anthropic')).toBe(true);
    expect(ids.has('openrouter')).toBe(true);
    expect(ids.has('ollama')).toBe(true);
    expect(ids.has('lmstudio')).toBe(true);
  });

  it('validates custom preset JSON and rejects bad URLs', () => {
    const ok = parseCustomPresetJson(
      JSON.stringify({
        id: 'my-local',
        name: 'My Local',
        protocol: 'openai',
        defaultBaseUrl: 'http://127.0.0.1:9999/v1',
        authStyle: 'none',
        category: 'Local',
        isLocal: true,
      })
    );
    expect(ok.ok).toBe(true);

    const bad = parseCustomPresetJson(
      JSON.stringify({
        id: 'bad',
        name: 'Bad',
        protocol: 'openai',
        defaultBaseUrl: 'ftp://not-http.example',
        authStyle: 'none',
      })
    );
    expect(bad.ok).toBe(false);
  });
});

describe('URL normalization & snippet parsing', () => {
  it('strips trailing slashes and pasted endpoint suffixes', () => {
    expect(normalizeBaseUrl('  https://api.openai.com/v1/chat/completions/  ')).toEqual({
      ok: true,
      url: 'https://api.openai.com/v1',
      stripped: true,
    });
    expect(normalizeBaseUrl('http://127.0.0.1:11434/api/tags')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:11434',
      stripped: true,
    });
  });

  it('extracts URL, auth key, headers, and model from curl and JSON snippets', () => {
    const fromCurl = parseProviderSnippet(
      `curl https://example.test/v1/chat/completions -H "Authorization: Bearer sk-abc123" -H "X-Custom: ok" -d '{"model":"my-model"}'`
    );
    expect(fromCurl.baseUrl).toBe('https://example.test/v1');
    expect(fromCurl.apiKey).toBe('sk-abc123');
    expect(fromCurl.authStyle).toBe('bearer');
    expect(fromCurl.headers['X-Custom']).toBe('ok');
    expect(fromCurl.model).toBe('my-model');

    const fromJson = parseProviderSnippet(
      JSON.stringify({ baseUrl: 'http://127.0.0.1:8080/v1/messages', apiKey: 'k-99', model: 'm1' })
    );
    expect(fromJson.baseUrl).toBe('http://127.0.0.1:8080/v1');
    expect(fromJson.apiKey).toBe('k-99');
    expect(fromJson.model).toBe('m1');
  });
});

describe('autoDetectProvider (mock HTTP servers)', () => {
  it('detects OpenAI-compatible Bearer endpoint', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1/models' && req.headers.authorization === 'Bearer sk-ok') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }, { id: 'gpt-4o' }] }));
        return;
      }
      res.writeHead(401);
      res.end('unauthorized');
    });

    const detected = await autoDetectProvider({ baseUrl: `${url}/v1/chat/completions`, apiKey: 'sk-ok' });
    expect(detected.ok).toBe(true);
    expect(detected.protocol).toBe('openai');
    expect(detected.authStyle).toBe('bearer');
    expect(detected.modelsFound).toBe(2);
  });

  it('detects Anthropic x-api-key endpoint', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1/models' && req.headers['x-api-key'] === 'ant-ok') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'claude-sonnet-4' }] }));
        return;
      }
      res.writeHead(401);
      res.end('nope');
    });

    const detected = await autoDetectProvider({ baseUrl: `${url}/v1`, apiKey: 'ant-ok' });
    expect(detected.ok).toBe(true);
    expect(detected.protocol).toBe('anthropic');
    expect(detected.authStyle).toBe('x-api-key');
  });

  it('detects Gemini query-param endpoint', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1beta/models?key=gem-key') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'models/gemini-2.0-flash' }] }));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    const detected = await autoDetectProvider({ baseUrl: `${url}/v1beta`, apiKey: 'gem-key' });
    expect(detected.ok).toBe(true);
    expect(detected.protocol).toBe('gemini');
    expect(detected.authStyle).toBe('query');
  });

  it('detects Ollama native /api/tags endpoint', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/api/tags') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b' }] }));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    const detected = await autoDetectProvider({ baseUrl: url });
    expect(detected.ok).toBe(true);
    expect(detected.protocol).toBe('ollama');
    expect(detected.modelsFound).toBe(1);
  });

  it('diagnoses rejected key without leaking secret in details', async () => {
    const secret = 'sk-super-secret-value';
    const { url } = await startMockServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Invalid key ${secret}` }));
    });

    const detected = await autoDetectProvider({ baseUrl: `${url}/v1`, apiKey: secret });
    expect(detected.ok).toBe(false);
    expect(detected.diagnosis).toMatch(/rejected the API key/i);
    expect(detected.suggestion).toBeTruthy();
    expect(detected.details).not.toContain(secret);
  });
});
