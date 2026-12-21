import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { testProviderConnection } from '../src/main/providers';
import { classifyModel, pickPreferredChatModel } from '../src/shared/modelClassifier';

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

describe('Model classifier & preferred chat default', () => {
  it('classifies mixed NVIDIA-style models accurately and never picks starcoder2-15b as default', () => {
    const ids = [
      'bigcode/starcoder2-15b',
      'nvidia/nv-embed-v1',
      'nvidia/nv-rerankqa-mistral-4b-v3',
      'nvidia/llama-3.1-nemotron-safety-guard-8b-v3',
      'nvidia/gliner-pii',
      'nvidia/parakeet-ctc-1.1b-asr',
      'stabilityai/stable-diffusion-xl',
      'nvidia/neva-22b',
      'meta/llama-3.3-70b-instruct',
    ];
    const classified = ids.map((id) => ({
      id,
      displayName: id,
      ...classifyModel(id),
    }));

    expect(classified.find((m) => m.id === 'bigcode/starcoder2-15b')?.modelType).toBe('completion');
    expect(classified.find((m) => m.id === 'nvidia/nv-embed-v1')?.modelType).toBe('embedding');
    expect(classified.find((m) => m.id === 'nvidia/nv-rerankqa-mistral-4b-v3')?.modelType).toBe('rerank');
    expect(classified.find((m) => m.id.includes('safety-guard'))?.modelType).toBe('safety');
    expect(classified.find((m) => m.id === 'nvidia/gliner-pii')?.modelType).toBe('pii');
    expect(classified.find((m) => m.id.includes('parakeet'))?.modelType).toBe('speech');
    expect(classified.find((m) => m.id.includes('stable-diffusion'))?.modelType).toBe('media');
    expect(classified.find((m) => m.id === 'nvidia/neva-22b')?.modelType).toBe('vision');
    expect(classified.find((m) => m.id === 'meta/llama-3.3-70b-instruct')?.modelType).toBe('chat');

    const picked = pickPreferredChatModel(classified, 'nvidia');
    expect(picked?.id).toBe('meta/llama-3.3-70b-instruct');
  });
});

describe('Two-step Test Connection (context-aware diagnosis & fallback)', () => {
  it('auto-switches to working chat candidate when default returns 404 after /models succeeded', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'bigcode/starcoder2-15b' },
              { id: 'nvidia/nv-embed-v1' },
              { id: 'meta/llama-3.3-70b-instruct' },
            ],
          })
        );
        return;
      }
      if (req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as { model?: string };
          if (parsed.model === 'meta/llama-3.3-70b-instruct') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ id: 'ok' }));
          } else {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('404 page not found');
          }
        });
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    const result = await testProviderConnection({
      baseUrl: `${url}/v1`,
      model: 'bigcode/starcoder2-15b',
      kind: 'nvidia',
      apiKey: 'nvapi-test-key-70-chars',
    });

    expect(result.ok).toBe(true);
    expect(result.steps?.models.ok).toBe(true);
    expect(result.steps?.models.count).toBe(3);
    expect(result.switchedDefaultModel).toBe('meta/llama-3.3-70b-instruct');
    expect(result.attempts?.length).toBeGreaterThanOrEqual(2);
  });

  it('blames the MODEL (never the base URL) when /models succeeds and chat returns 404 for all candidates', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'bigcode/starcoder2-15b' }, { id: 'meta/llama-3.3-70b-instruct' }] }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 page not found');
    });

    const result = await testProviderConnection({
      baseUrl: `${url}/v1`,
      model: 'bigcode/starcoder2-15b',
      kind: 'nvidia',
      apiKey: 'nvapi-test-key-123456',
    });

    expect(result.ok).toBe(false);
    expect(result.steps?.models.ok).toBe(true);
    expect(result.steps?.chat.ok).toBe(false);
    expect(result.message).toMatch(/model/i);
    expect(result.message).not.toMatch(/base URL/i);
    expect(result.suggestion ?? '').not.toMatch(/base URL/i);
  });

  it('blames the base URL when BOTH /models and chat return 404', async () => {
    const { url } = await startMockServer((_req, res) => {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 page not found');
    });

    const result = await testProviderConnection({
      baseUrl: `${url}/wrong`,
      model: 'meta/llama-3.3-70b-instruct',
      kind: 'nvidia',
      apiKey: 'nvapi-test-key-123456',
    });

    expect(result.ok).toBe(false);
    expect(result.steps?.models.ok).toBe(false);
    expect(result.message).toMatch(/path|URL/i);
  });
});
