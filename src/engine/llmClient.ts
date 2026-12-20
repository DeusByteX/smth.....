import type { ChatMessage, ProviderKind, ToolCall } from '../shared/types';
import type { ToolDefinition } from './tools';

export class LlmError extends Error {
  readonly status?: number;
  readonly isTransient: boolean;

  constructor(message: string, status?: number, isTransient?: boolean) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
    if (isTransient !== undefined) {
      this.isTransient = isTransient;
    } else if (status !== undefined) {
      this.isTransient = status === 408 || status === 429 || status >= 500;
    } else {
      this.isTransient = true;
    }
  }
}

export interface LlmStreamRequest {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
}

export interface LlmStreamResponse {
  content: string;
  toolCalls: ToolCall[];
}

export interface LlmClient {
  streamChat(req: LlmStreamRequest): Promise<LlmStreamResponse>;
}

export interface OpenAiClientConfig {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey?: string;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

function toOpenAiMessages(messages: ChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((m) => {
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: tc.arguments,
          },
        })),
      };
    }
    if (m.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: m.toolCallId ?? '',
        content: m.content,
      };
    }
    return {
      role: m.role,
      content: m.content,
    };
  });
}

export class OpenAiCompatibleClient implements LlmClient {
  private readonly config: OpenAiClientConfig;

  constructor(config: OpenAiClientConfig) {
    this.config = config;
  }

  async streamChat(req: LlmStreamRequest): Promise<LlmStreamResponse> {
    if (this.config.kind === 'anthropic') {
      return this.streamAnthropic(req);
    }

    const url = `${normalizeBaseUrl(this.config.baseUrl)}/chat/completions`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.config.apiKey) {
      headers['Authorization'] = `Bearer ${this.config.apiKey}`;
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers,
        signal: req.signal,
        body: JSON.stringify({
          model: this.config.model,
          messages: toOpenAiMessages(req.messages),
          tools: req.tools.length > 0 ? req.tools : undefined,
          stream: true,
        }),
      });
    } catch (err) {
      if (req.signal.aborted) {
        throw err;
      }
      throw new LlmError(err instanceof Error ? err.message : 'Network error', undefined, true);
    }

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new LlmError(`HTTP ${res.status}: ${body.slice(0, 300)}`, res.status);
    }

    if (!res.body) {
      throw new LlmError('Empty response body from provider', 502, true);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    const toolMap = new Map<number, { id: string; name: string; arguments: string }>();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') continue;

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(data) as Record<string, unknown>;
        } catch {
          continue;
        }

        const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
        const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
        if (!delta) continue;

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          content += delta.content;
          req.onDelta(delta.content);
        }

        const deltaToolCalls = delta.tool_calls as Array<Record<string, unknown>> | undefined;
        if (Array.isArray(deltaToolCalls)) {
          for (const tc of deltaToolCalls) {
            const idx = Number(tc.index ?? 0);
            const existing = toolMap.get(idx) ?? { id: '', name: '', arguments: '' };
            if (typeof tc.id === 'string' && tc.id) existing.id = tc.id;
            const fn = tc.function as Record<string, unknown> | undefined;
            if (typeof fn?.name === 'string' && fn.name) existing.name += fn.name;
            if (typeof fn?.arguments === 'string' && fn.arguments) existing.arguments += fn.arguments;
            toolMap.set(idx, existing);
          }
        }
      }
    }

    const toolCalls: ToolCall[] = Array.from(toolMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([idx, tc]) => ({
        id: tc.id || `call_${idx}`,
        name: tc.name,
        arguments: tc.arguments || '{}',
      }));

    return { content, toolCalls };
  }

  private async streamAnthropic(req: LlmStreamRequest): Promise<LlmStreamResponse> {
    const url = `${normalizeBaseUrl(this.config.baseUrl)}/messages`;
    const systemMsg = req.messages.find((m) => m.role === 'system')?.content ?? '';
    const nonSystem = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        if (m.role === 'tool') {
          return {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: m.toolCallId ?? '', content: m.content }],
          };
        }
        if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
          const blocks: Array<Record<string, unknown>> = [];
          if (m.content) blocks.push({ type: 'text', text: m.content });
          for (const tc of m.toolCalls) {
            let input: Record<string, unknown> = {};
            try { input = JSON.parse(tc.arguments) as Record<string, unknown>; } catch { input = {}; }
            blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input });
          }
          return { role: 'assistant', content: blocks };
        }
        return { role: m.role, content: m.content };
      });

    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.config.apiKey ?? '',
          'anthropic-version': '2023-06-01',
        },
        signal: req.signal,
        body: JSON.stringify({
          model: this.config.model,
          max_tokens: 4096,
          system: systemMsg,
          messages: nonSystem,
          tools: req.tools.map((t) => ({
            name: t.function.name,
            description: t.function.description,
            input_schema: t.function.parameters,
          })),
          stream: true,
        }),
      });
    } catch (err) {
      if (req.signal.aborted) throw err;
      throw new LlmError(err instanceof Error ? err.message : 'Network error', undefined, true);
    }

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new LlmError(`HTTP ${res.status}: ${body.slice(0, 300)}`, res.status);
    }
    if (!res.body) throw new LlmError('Empty response body', 502, true);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    const toolBlocks = new Map<number, { id: string; name: string; arguments: string }>();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        let parsed: Record<string, unknown>;
        try { parsed = JSON.parse(data) as Record<string, unknown>; } catch { continue; }

        if (parsed.type === 'content_block_start') {
          const idx = Number(parsed.index ?? 0);
          const block = parsed.content_block as Record<string, unknown> | undefined;
          if (block?.type === 'tool_use') {
            toolBlocks.set(idx, {
              id: String(block.id ?? `call_${idx}`),
              name: String(block.name ?? ''),
              arguments: '',
            });
          }
        } else if (parsed.type === 'content_block_delta') {
          const idx = Number(parsed.index ?? 0);
          const delta = parsed.delta as Record<string, unknown> | undefined;
          if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
            content += delta.text;
            req.onDelta(delta.text);
          } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            const existing = toolBlocks.get(idx);
            if (existing) existing.arguments += delta.partial_json;
          }
        }
      }
    }

    const toolCalls: ToolCall[] = Array.from(toolBlocks.entries())
      .sort(([a], [b]) => a - b)
      .map(([, tc]) => ({ id: tc.id, name: tc.name, arguments: tc.arguments || '{}' }));

    return { content, toolCalls };
  }
}
