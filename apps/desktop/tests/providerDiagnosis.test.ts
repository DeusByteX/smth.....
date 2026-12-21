import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkKeyPrefixMismatch,
  diagnoseProviderError,
  normalizeProviderUrl,
  sanitizeApiKeyStrict,
} from '../src/main/diagnosis';
import { fetchProviderModels, testProviderConnection } from '../src/main/providers';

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

describe('URL normalization & key sanitization', () => {
  it('strips pasted suffixes and collapses double /v1 segments', () => {
    expect(normalizeProviderUrl('  https://integrate.api.nvidia.com/v1/v1/chat/completions/  ')).toBe(
      'https://integrate.api.nvidia.com/v1'
    );
    expect(normalizeProviderUrl('https://api.openai.com/v1/completions')).toBe(
      'https://api.openai.com/v1'
    );
    expect(normalizeProviderUrl('https://api.anthropic.com/v1/messages/')).toBe(
      'https://api.anthropic.com/v1'
    );
    expect(normalizeProviderUrl('https://api.groq.com/openai/v1/models')).toBe(
      'https://api.groq.com/openai/v1'
    );
  });

  it('strips whitespace, line breaks, zero-width chars, surrounding quotes, and Bearer prefix', () => {
    expect(sanitizeApiKeyStrict('  \u200b"Bearer nvapi-abc123"\r\n ')).toBe('nvapi-abc123');
    expect(sanitizeApiKeyStrict("'sk-test-xyz'\n")).toBe('sk-test-xyz');
  });

  it('warns non-blockingly when key prefix belongs to another provider', () => {
    const warning = checkKeyPrefixMismatch('sk-1234567890abcdef', 'nvidia');
    expect(warning).toMatch(/OpenAI/i);
    expect(warning).toMatch(/nvapi-/i);
    expect(checkKeyPrefixMismatch('nvapi-1234567890abcdef', 'nvidia')).toBeNull();
  });
});

describe('Diagnosis engine coverage', () => {
  it('classifies HTTP status codes, network errors, and HTML login pages accurately', () => {
    expect(diagnoseProviderError({ status: 400, body: 'invalid model', attempts: [] }).cause).toBe('bad-request');
    expect(diagnoseProviderError({ status: 401, body: '{"status":401,"title":"Unauthorized","detail":"Invalid JWT serialization: Missing dot delimiter(s)"}', attempts: [] }).cause).toBe('jwt-mismatch');
    expect(diagnoseProviderError({ status: 402, body: 'insufficient balance', attempts: [] }).cause).toBe('billing');
    expect(diagnoseProviderError({ status: 403, body: 'forbidden', attempts: [] }).cause).toBe('permission');
    expect(diagnoseProviderError({ status: 404, body: '404 page not found', attempts: [] }).message).not.toMatch(/key/i);
    expect(diagnoseProviderError({ status: 405, body: 'method not allowed', attempts: [] }).cause).toBe('method-not-allowed');
    expect(diagnoseProviderError({ status: 408, body: 'timeout', attempts: [] }).cause).toBe('timeout');
    expect(diagnoseProviderError({ status: 413, body: 'payload too large', attempts: [] }).cause).toBe('payload-too-large');
    expect(diagnoseProviderError({ status: 422, body: 'unprocessable', attempts: [] }).cause).toBe('unprocessable');
    expect(diagnoseProviderError({ status: 429, body: 'rate limit', attempts: [] }).message).not.toMatch(/key/i);
    expect(diagnoseProviderError({ status: 503, body: 'service unavailable', attempts: [] }).cause).toBe('server-error');
    expect(diagnoseProviderError({ networkError: 'getaddrinfo ENOTFOUND api.bad.local', attempts: [] }).cause).toBe('dns');
    expect(diagnoseProviderError({ networkError: 'connect ECONNREFUSED 127.0.0.1:11434', attempts: [] }).cause).toBe('connection-refused');
    expect(diagnoseProviderError({ networkError: 'DEPTH_ZERO_SELF_SIGNED_CERT', attempts: [] }).cause).toBe('tls');
    expect(diagnoseProviderError({ networkError: 'proxy authentication required', attempts: [] }).cause).toBe('proxy');
    expect(diagnoseProviderError({ status: 200, body: '<html><title>Login</title></html>', contentType: 'text/html', attempts: [] }).cause).toBe('html-response');
  });
});

describe('Mock server regression tests (Bugs A–D)', () => {
  it('Bug A: auto-probes base + /v1 after NVIDIA-style 404 and returns working adjusted URL', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'ok' }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 page not found');
    });

    const result = await testProviderConnection({
      baseUrl: url, // missing /v1
      model: 'meta/llama-3.3-70b-instruct',
      kind: 'nvidia',
      apiKey: 'nvapi-test-key-123456',
    });

    expect(result.ok).toBe(true);
    expect(result.adjustedBaseUrl).toBe(`${url}/v1`);
    expect(result.message).toMatch(/\/v1/);
    expect(result.attempts?.length).toBeGreaterThanOrEqual(2);
  });

  it('Bug B & C: diagnoses exact JWT 401 JSON without dumping raw JSON in main message or leaking key', async () => {
    const secret = 'sk-exact-secret-key-51chars-01234567890123456789012';
    const { url } = await startMockServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 401,
          title: 'Unauthorized',
          detail: 'Invalid JWT serialization: Missing dot delimiter(s)',
        })
      );
    });

    const result = await testProviderConnection({
      baseUrl: `${url}/v1`,
      model: 'meta/llama-3.3-70b-instruct',
      kind: 'nvidia',
      apiKey: `  \u200b"Bearer ${secret}"\n`,
    });

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/key type|URL/i);
    expect(result.message).not.toContain('{"status"');
    expect(result.suggestion).toBeTruthy();
    expect(result.diagnostics?.keyLength).toBe(secret.length);
    expect(result.diagnostics?.containsDots).toBe(false);
    expect(result.diagnostics?.prefixShape).toBe('sk-***');
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('Bug D: fetches 1200 non-paginated models cleanly', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1/models') {
        const data = Array.from({ length: 1200 }, (_, i) => ({
          id: `org/model-${String(i).padStart(4, '0')}`,
          name: `Model ${i}`,
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data }));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    const res = await fetchProviderModels({ baseUrl: `${url}/v1`, kind: 'openai' });
    expect(res.ok).toBe(true);
    expect(res.items.length).toBe(1200);
  });

  it('retries once on HTTP 503 and never retries HTTP 400 or 429', async () => {
    let calls503 = 0;
    const srv503 = await startMockServer((req, res) => {
      if (req.method === 'POST') calls503 += 1;
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'overloaded' }));
    });
    await testProviderConnection({ baseUrl: `${srv503.url}/v1`, model: 'm', kind: 'openai' });
    expect(calls503).toBe(2);

    let calls429 = 0;
    const srv429 = await startMockServer((req, res) => {
      if (req.method === 'POST') calls429 += 1;
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'rate limit' }));
    });
    const res429 = await testProviderConnection({ baseUrl: `${srv429.url}/v1`, model: 'm', kind: 'openai' });
    expect(calls429).toBe(1);
    expect(res429.message).not.toMatch(/key/i);
  });
});
