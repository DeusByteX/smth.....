import http from 'node:http';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  AgentEngine,
  LlmError,
  OpenAiCompatibleClient,
} from '../src/index';

async function withMockServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}/v1` : '';
  try {
    await fn(baseUrl);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
  }
}

describe('Watchdog, Request Lifecycle & Failover', () => {
  it('detects slow/no response headers (headers-timeout) with lifecycle metrics', async () => {
    await withMockServer(
      (_req, res) => {
        // Never write headers
        setTimeout(() => {
          if (!res.writableEnded) res.end();
        }, 2000);
      },
      async (baseUrl) => {
        const client = new OpenAiCompatibleClient({
          kind: 'nvidia',
          baseUrl,
          model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
          apiKey: 'nvapi-secret-123',
          timeouts: { firstByteMs: 120, firstTokenMs: 300, idleGapMs: 300 },
        });
        let caught: unknown;
        try {
          await client.streamChat({
            messages: [{ id: '1', role: 'user', content: 'hi', createdAt: Date.now() }],
            tools: [],
            signal: new AbortController().signal,
            onDelta: () => {},
          });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(LlmError);
        const llmErr = caught as LlmError;
        expect(llmErr.causeCategory).toBe('headers-timeout');
        expect(llmErr.lifecycle?.requestSentAt).toBeTypeOf('number');
        expect(llmErr.lifecycle?.headersAt).toBeUndefined();
        expect(llmErr.lifecycle?.closedOrTimedOut).toContain('timed out');
      }
    );
  });

  it('detects headers received but no tokens (first-token-timeout)', async () => {
    await withMockServer(
      (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(': keepalive\n\n');
      },
      async (baseUrl) => {
        const client = new OpenAiCompatibleClient({
          kind: 'nvidia',
          baseUrl,
          model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
          timeouts: { firstByteMs: 500, firstTokenMs: 120, idleGapMs: 300 },
        });
        let caught: unknown;
        try {
          await client.streamChat({
            messages: [{ id: '1', role: 'user', content: 'hi', createdAt: Date.now() }],
            tools: [],
            signal: new AbortController().signal,
            onDelta: () => {},
          });
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(LlmError);
        const llmErr = caught as LlmError;
        expect(llmErr.causeCategory).toBe('first-token-timeout');
        expect(llmErr.lifecycle?.headersAt).toBeTypeOf('number');
        expect(llmErr.lifecycle?.httpStatus).toBe(200);
        expect(llmErr.lifecycle?.firstTokenAt).toBeUndefined();
      }
    );
  });

  it('treats reasoning/thinking chunks as activity so slow reasoning succeeds', async () => {
    await withMockServer(
      (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"reasoning_content":"Thinking step 1..."}}]}\n\n');
        setTimeout(() => {
          res.write('data: {"choices":[{"delta":{"reasoning_content":"step 2..."}}]}\n\n');
        }, 80);
        setTimeout(() => {
          res.write('data: {"choices":[{"delta":{"content":"Final answer."}}]}\n\n');
          res.write('data: [DONE]\n\n');
          res.end();
        }, 160);
      },
      async (baseUrl) => {
        const client = new OpenAiCompatibleClient({
          kind: 'nvidia',
          baseUrl,
          model: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
          timeouts: { firstByteMs: 500, firstTokenMs: 120, idleGapMs: 120 },
        });
        let received = '';
        const res = await client.streamChat({
          messages: [{ id: '1', role: 'user', content: 'hi', createdAt: Date.now() }],
          tools: [],
          signal: new AbortController().signal,
          onDelta: (d) => { received += d; },
        });
        expect(res.content).toBe('Final answer.');
        expect(received).toBe('Final answer.');
      }
    );
  });

  it('detects mid-stream stall after tokens and preserves partial text', async () => {
    await withMockServer(
      (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"Partial output "}}]}\n\n');
        // Never ends or sends more chunks
      },
      async (baseUrl) => {
        const client = new OpenAiCompatibleClient({
          kind: 'openai',
          baseUrl,
          model: 'gpt-4o',
          timeouts: { firstByteMs: 500, firstTokenMs: 500, idleGapMs: 120 },
        });
        let partial = '';
        let caught: unknown;
        try {
          await client.streamChat({
            messages: [{ id: '1', role: 'user', content: 'hi', createdAt: Date.now() }],
            tools: [],
            signal: new AbortController().signal,
            onDelta: (d) => { partial += d; },
          });
        } catch (err) {
          caught = err;
        }
        expect(partial).toBe('Partial output ');
        expect(caught).toBeInstanceOf(LlmError);
        const llmErr = caught as LlmError;
        expect(llmErr.causeCategory).toBe('stream-stalled');
        expect(llmErr.canContinue).toBe(true);
        expect(llmErr.lifecycle?.firstTokenAt).toBeTypeOf('number');
      }
    );
  });

  it('classifies HTTP 429 with Retry-After, 5xx with single retry, 400 DEGRADED with zero retries, and connection reset', async () => {
    // 429 with Retry-After
    await withMockServer(
      (_req, res) => {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '12' });
        res.end(JSON.stringify({ error: { message: 'Too many requests' } }));
      },
      async (baseUrl) => {
        const client = new OpenAiCompatibleClient({ kind: 'openai', baseUrl, model: 'm1' });
        let caught: unknown;
        try {
          await client.streamChat({ messages: [], tools: [], signal: new AbortController().signal, onDelta: () => {} });
        } catch (err) { caught = err; }
        expect((caught as LlmError).causeCategory).toBe('rate-limit');
        expect((caught as LlmError).plainMessage).toContain('12');
      }
    );

    // 400 DEGRADED (never retried)
    let degradedCalls = 0;
    await withMockServer(
      (_req, res) => {
        degradedCalls += 1;
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 400, detail: 'DEGRADED function cannot be invoked' }));
      },
      async (baseUrl) => {
        const client = new OpenAiCompatibleClient({ kind: 'nvidia', baseUrl, model: 'm1' });
        const engine = new AgentEngine({ llm: client, workspaceRoot: os.tmpdir() });
        const out = await engine.runTurn({ history: [], prompt: 'hi' });
        expect(out.status).toBe('error');
        expect(degradedCalls).toBe(1);
        expect(out.error?.toLowerCase()).toContain('degraded');
      }
    );

    // 503 retries once
    let serverErrCalls = 0;
    await withMockServer(
      (_req, res) => {
        serverErrCalls += 1;
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('Service Unavailable');
      },
      async (baseUrl) => {
        const client = new OpenAiCompatibleClient({ kind: 'openai', baseUrl, model: 'm1' });
        const engine = new AgentEngine({ llm: client, workspaceRoot: os.tmpdir() });
        const out = await engine.runTurn({ history: [], prompt: 'hi' });
        expect(out.status).toBe('error');
        expect(serverErrCalls).toBe(2);
      }
    );

    // Connection reset
    await withMockServer(
      (req) => {
        req.socket.destroy();
      },
      async (baseUrl) => {
        const client = new OpenAiCompatibleClient({ kind: 'openai', baseUrl, model: 'm1' });
        const engine = new AgentEngine({ llm: client, workspaceRoot: os.tmpdir() });
        const out = await engine.runTurn({ history: [], prompt: 'hi' });
        expect(out.status).toBe('error');
      }
    );
  });

  it('fails over to fallback model when primary times out and marks primary Slow', async () => {
    await withMockServer(
      (req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as { model?: string };
          if (parsed.model === 'slow-primary') {
            res.writeHead(200, { 'Content-Type': 'text/event-stream' });
            return; // headers then silence
          }
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write('data: {"choices":[{"delta":{"content":"Recovered on fallback!"}}]}\n\n');
          res.write('data: [DONE]\n\n');
          res.end();
        });
      },
      async (baseUrl) => {
        const primary = new OpenAiCompatibleClient({
          kind: 'nvidia',
          baseUrl,
          model: 'slow-primary',
          timeouts: { firstByteMs: 200, firstTokenMs: 100, idleGapMs: 200 },
        });
        const fallback = new OpenAiCompatibleClient({
          kind: 'nvidia',
          baseUrl,
          model: 'fast-fallback',
          timeouts: { firstByteMs: 1000, firstTokenMs: 1000, idleGapMs: 1000 },
        });

        const slowMarked: string[] = [];
        const failovers: Array<{ fromModel: string; toModel: string }> = [];
        const engine = new AgentEngine({
          llm: primary,
          modelName: 'slow-primary',
          workspaceRoot: os.tmpdir(),
          fallbackClients: [{ model: 'fast-fallback', llm: fallback }],
          onModelSlow: (m) => slowMarked.push(m),
        });
        engine.on((ev) => {
          if (ev.type === 'model:failover') {
            failovers.push({ fromModel: ev.fromModel, toModel: ev.toModel });
          }
        });

        const out = await engine.runTurn({ history: [], prompt: 'hello' });
        expect(out.status).toBe('completed');
        expect(slowMarked).toEqual(['slow-primary']);
        expect(failovers).toEqual([{ fromModel: 'slow-primary', toModel: 'fast-fallback' }]);
      }
    );
  });
});
