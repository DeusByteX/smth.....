import { afterEach, describe, expect, it, vi } from 'vitest';
import { LlmError, OpenAiCompatibleClient } from '../src/engine/llmClient';

function makeSseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('protocol adapters (recorded SSE fixtures)', () => {
  it('parses OpenAI-compatible streaming text and tool calls', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      makeSseResponse([
        'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"world"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read_file","arguments":"{\\"path\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"a.ts\\"}"}}]}}]}\n\n',
        'data: [DONE]\n\n',
      ])
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new OpenAiCompatibleClient({
      kind: 'openai',
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test-key',
    });

    const deltas: string[] = [];
    const res = await client.streamChat({
      messages: [{ id: '1', role: 'user', content: 'hi', createdAt: 0 }],
      tools: [],
      signal: new AbortController().signal,
      onDelta: (d) => deltas.push(d),
    });

    expect(deltas.join('')).toBe('Hello world');
    expect(res.content).toBe('Hello world');
    expect(res.toolCalls).toEqual([
      { id: 'call_1', name: 'read_file', arguments: '{"path":"a.ts"}' },
    ]);
  });

  it('parses Anthropic Messages streaming text and tool_use blocks', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      makeSseResponse([
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi "}}\n\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"there"}}\n\n',
        'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"list_files"}}\n\n',
        'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\".\\"}"}}\n\n',
      ])
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new OpenAiCompatibleClient({
      kind: 'anthropic',
      baseUrl: 'https://api.anthropic.test/v1',
      model: 'claude-sonnet-4-20250514',
      apiKey: 'sk-ant-test',
    });

    const deltas: string[] = [];
    const res = await client.streamChat({
      messages: [{ id: '1', role: 'user', content: 'list files', createdAt: 0 }],
      tools: [],
      signal: new AbortController().signal,
      onDelta: (d) => deltas.push(d),
    });

    expect(deltas.join('')).toBe('Hi there');
    expect(res.content).toBe('Hi there');
    expect(res.toolCalls).toEqual([
      { id: 'toolu_1', name: 'list_files', arguments: '{"path":"."}' },
    ]);
  });

  it('marks HTTP 400 as non-transient and HTTP 429/503 as transient', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('bad request', { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);

    const client = new OpenAiCompatibleClient({
      kind: 'openai',
      baseUrl: 'https://api.example.test/v1',
      model: 'gpt-4o-mini',
    });

    let caught: unknown;
    try {
      await client.streamChat({
        messages: [{ id: '1', role: 'user', content: 'hi', createdAt: 0 }],
        tools: [],
        signal: new AbortController().signal,
        onDelta: () => {},
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(LlmError);
    expect((caught as LlmError).status).toBe(400);
    expect((caught as LlmError).isTransient).toBe(false);
    expect(new LlmError('rate limited', 429).isTransient).toBe(true);
    expect(new LlmError('server error', 503).isTransient).toBe(true);
  });
});
