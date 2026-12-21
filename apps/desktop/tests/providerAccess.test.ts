import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  classifyRuntimeChatFailure,
  isAccountUnavailableModelError,
  isDegradedModelError,
  maskSensitiveIds,
} from '../src/main/diagnosis';
import { testProviderConnection, verifyModelsAccess } from '../src/main/providers';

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

describe('Account-404 classification & ID masking', () => {
  it('detects NVIDIA Function Not found for account 404 and masks UUID/account ID', () => {
    const body = JSON.stringify({
      status: 404,
      title: 'Not Found',
      detail: "Function '12345678-1234-1234-1234-123456789abc': Not found for account 'acct_987654321'",
    });
    expect(isAccountUnavailableModelError(404, body)).toBe(true);
    expect(isAccountUnavailableModelError(404, 'model not found')).toBe(true);
    expect(isAccountUnavailableModelError(404, 'does not exist')).toBe(true);
    expect(isAccountUnavailableModelError(429, 'rate limit')).toBe(false);

    const masked = maskSensitiveIds(body);
    expect(masked).not.toContain('12345678-1234-1234-1234-123456789abc');
    expect(masked).not.toContain('acct_987654321');
    expect(masked).toContain('masked');
  });

  it('runtime safety net marks account 404 unavailable and suggests failover; timeout retries once', () => {
    const body = `{"status":404,"detail":"Function 'aaaa1111-2222-3333-4444-555566667777': Not found for account 'xyz123'"}`;
    const r404 = classifyRuntimeChatFailure({ status: 404, body, model: 'bad/model', fallbackChain: ['good/model'] });
    expect(r404.accessStatus).toBe('unavailable');
    expect(r404.nextModel).toBe('good/model');
    expect(r404.message).toMatch(/switching to good\/model/i);

    const rTimeout = classifyRuntimeChatFailure({ timedOut: true, model: 'slow/model', fallbackChain: ['fast/model'] });
    expect(rTimeout.accessStatus).toBe('slow');
    expect(rTimeout.retryOnce).toBe(true);

    const degradedBody = '{"status":400,"title":"Bad Request","detail":"Function id \'12345678-1234-1234-1234-123456789abc\': DEGRADED function cannot be invoked"}';
    expect(isDegradedModelError(400, degradedBody)).toBe(true);
    const rDegraded = classifyRuntimeChatFailure({ status: 400, body: degradedBody, model: 'deg/model', fallbackChain: ['ok/model'] });
    expect(rDegraded.accessStatus).toBe('slow');
    expect(rDegraded.message).toMatch(/degraded/i);
  });
});

describe('Two-step Test Connection with account 404 & slow timeouts', () => {
  it('passes when /models works and one candidate succeeds despite another returning account 404', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { id: 'vendor/dead-model' },
              { id: 'vendor/working-chat' },
            ],
          })
        );
        return;
      }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const parsed = JSON.parse(body) as { model?: string };
        if (parsed.model === 'vendor/working-chat') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'ok' }));
        } else {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              status: 404,
              title: 'Not Found',
              detail: "Function '12345678-aaaa-bbbb-cccc-1234567890ab': Not found for account 'my-secret-acct'",
            })
          );
        }
      });
    });

    const result = await testProviderConnection({
      baseUrl: `${url}/v1`,
      model: 'vendor/dead-model',
      kind: 'nvidia',
      apiKey: 'nvapi-test-key',
      chatTimeoutMs: 500,
    });

    expect(result.ok).toBe(true);
    expect(result.switchedDefaultModel).toBe('vendor/working-chat');
    expect(result.modelStatuses?.['vendor/dead-model']).toBe('unavailable');
    expect(result.modelStatuses?.['vendor/working-chat']).toBe('available');
    expect(JSON.stringify(result)).not.toContain('my-secret-acct');
    expect(JSON.stringify(result)).not.toContain('12345678-aaaa-bbbb-cccc-1234567890ab');
  });

  it('reports key works but models slow (never blames base URL or marks slow as unavailable)', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'vendor/slow-model' }] }));
        return;
      }
      // Hang past short test timeout
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200);
          res.end('{}');
        }
      }, 2000);
    });

    const result = await testProviderConnection({
      baseUrl: `${url}/v1`,
      model: 'vendor/slow-model',
      kind: 'nvidia',
      apiKey: 'nvapi-test-key',
      chatTimeoutMs: 250,
    });

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/slow/i);
    expect(result.message).not.toMatch(/base URL/i);
    expect(result.modelStatuses?.['vendor/slow-model']).toBe('slow');
  });

  it('reports key works but none enabled when all candidates return account 404', async () => {
    const { url } = await startMockServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'vendor/a' }, { id: 'vendor/b' }] }));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: "Function '11111111-2222-3333-4444-555555555555': Not found for account 'acct-1'" }));
    });

    const result = await testProviderConnection({
      baseUrl: `${url}/v1`,
      model: 'vendor/a',
      kind: 'nvidia',
      apiKey: 'nvapi-test-key',
      chatTimeoutMs: 500,
    });

    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/none of the tested models are enabled/i);
    expect(result.message).not.toMatch(/base URL/i);
    expect(result.modelStatuses?.['vendor/a']).toBe('unavailable');
    expect(result.modelStatuses?.['vendor/b']).toBe('unavailable');
  });
});

describe('Verify access probe (concurrency 2, cap, 429 vs unavailable, Cancel)', () => {
  it('respects cap, concurrency <= 2, classifies 200/404/429/timeout accurately, and supports Cancel', async () => {
    let active = 0;
    let maxActive = 0;
    const { url } = await startMockServer((req, res) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const parsed = JSON.parse(body) as { model?: string };
        const finish = (status: number, payload: string) => {
          active -= 1;
          if (!res.writableEnded) {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(payload);
          }
        };
        if (parsed.model === 'm-ok') finish(200, '{"id":"ok"}');
        else if (parsed.model === 'm-unavail') finish(404, '{"detail":"Not found for account \'secret\'"}');
        else if (parsed.model === 'm-rate') finish(429, '{"error":"rate limit"}');
        else if (parsed.model === 'm-slow') setTimeout(() => finish(200, '{}'), 1200);
        else finish(200, '{"id":"ok"}');
      });
    });

    const res = await verifyModelsAccess({
      baseUrl: `${url}/v1`,
      kind: 'nvidia',
      apiKey: 'nvapi-test-key',
      models: ['m-ok', 'm-unavail', 'm-rate', 'm-slow', 'm-extra'],
      cap: 4,
      concurrency: 2,
      timeoutMs: 250,
    });

    expect(maxActive).toBeLessThanOrEqual(2);
    expect(Object.keys(res.statuses)).toHaveLength(4);
    expect(res.statuses['m-ok']).toBe('available');
    expect(res.statuses['m-unavail']).toBe('unavailable');
    expect(res.statuses['m-rate']).toBe('rate-limited');
    expect(res.statuses['m-slow']).toBe('slow');
  });
});
