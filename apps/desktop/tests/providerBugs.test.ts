import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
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

describe('Bug reproductions: providers 401 JWT & 1200 models pagination', () => {
  it('Bug 1: diagnoses 401 Invalid JWT serialization with safe diagnostics and no raw JSON in main message', async () => {
    const secret = 'sk-test-no-dots-1234567890';
    const { url } = await startMockServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: {
            message: 'Invalid JWT serialization: Missing dot delimiter(s)',
            type: 'authentication_error',
          },
        })
      );
    });

    const result = await testProviderConnection({
      baseUrl: `${url}/v1`,
      model: 'gpt-4o-mini',
      kind: 'openai',
      apiKey: `  "Bearer ${secret}"\n`,
    });

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/key type or base URL/i);
    expect(result.message).not.toContain('{"error"');
    expect(result.message).not.toContain(secret);
    expect((result as { suggestion?: string }).suggestion).toBeTruthy();
    expect((result as { diagnostics?: { keyLength: number; containsDots: boolean; prefixShape: string; headerUsed: string; baseUrlHost: string; status: number } }).diagnostics?.keyLength).toBe(secret.length);
    expect((result as { diagnostics?: { containsDots: boolean } }).diagnostics?.containsDots).toBe(false);
    expect((result as { diagnostics?: { prefixShape: string } }).diagnostics?.prefixShape).toBe('sk-***');
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('Bug 1b: auto-tries alternative auth style (x-api-key) and reports which one succeeded', async () => {
    const secret = 'my-alt-auth-key-999';
    const { url } = await startMockServer((req, res) => {
      if (req.headers['x-api-key'] === secret) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'ok' }));
        return;
      }
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Missing x-api-key header' }));
    });

    const result = await testProviderConnection({
      baseUrl: `${url}/v1`,
      model: 'gpt-4o-mini',
      kind: 'openai',
      apiKey: secret,
    });

    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/x-api-key/i);
  });

  it('Bug 2: fetches all 1200 paginated models without truncation', async () => {
    const total = 1200;
    const pageSize = 500;
    const { url } = await startMockServer((req, res) => {
      const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
      const offset = Number(parsed.searchParams.get('after') ?? '0');
      const end = Math.min(offset + pageSize, total);
      const data = [];
      for (let i = offset; i < end; i++) {
        data.push({ id: `model-${String(i).padStart(4, '0')}`, name: `Model ${i}` });
      }
      const hasMore = end < total;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data,
          has_more: hasMore,
          last_id: hasMore ? String(end) : undefined,
        })
      );
    });

    const res = await fetchProviderModels({
      baseUrl: `${url}/v1`,
      kind: 'openai',
    });

    expect(res.ok).toBe(true);
    expect(res.models.length).toBe(1200);
  });
});
