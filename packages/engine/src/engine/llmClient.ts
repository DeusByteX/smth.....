import type {
  ChatMessage,
  ProviderKind,
  RequestLifecycleMetrics,
  ToolCall,
  WatchdogCauseCategory,
} from '../shared/types';
import { redactSecrets } from '../shared/redact';
import type { ToolDefinition } from './tools';

export interface StreamTimeoutConfig {
  firstByteMs?: number;
  firstTokenMs?: number;
  idleGapMs?: number;
}

export interface LlmErrorOptions {
  status?: number;
  isTransient?: boolean;
  causeCategory?: WatchdogCauseCategory;
  plainMessage?: string;
  suggestion?: string;
  canContinue?: boolean;
  lifecycle?: RequestLifecycleMetrics;
}

export class LlmError extends Error {
  readonly status?: number;
  readonly isTransient: boolean;
  readonly causeCategory?: WatchdogCauseCategory;
  readonly plainMessage?: string;
  readonly suggestion?: string;
  readonly canContinue?: boolean;
  lifecycle?: RequestLifecycleMetrics;

  constructor(message: string, statusOrOpts?: number | LlmErrorOptions, isTransient?: boolean) {
    super(message);
    this.name = 'LlmError';
    if (typeof statusOrOpts === 'object' && statusOrOpts !== null) {
      this.status = statusOrOpts.status;
      this.causeCategory = statusOrOpts.causeCategory;
      this.plainMessage = statusOrOpts.plainMessage;
      this.suggestion = statusOrOpts.suggestion;
      this.canContinue = statusOrOpts.canContinue;
      this.lifecycle = statusOrOpts.lifecycle;
      if (statusOrOpts.isTransient !== undefined) {
        this.isTransient = statusOrOpts.isTransient;
      } else if (statusOrOpts.status !== undefined) {
        this.isTransient = statusOrOpts.status === 408 || statusOrOpts.status === 429 || statusOrOpts.status >= 500;
      } else {
        this.isTransient = true;
      }
    } else {
      this.status = statusOrOpts;
      if (isTransient !== undefined) {
        this.isTransient = isTransient;
      } else if (statusOrOpts !== undefined) {
        this.isTransient = statusOrOpts === 408 || statusOrOpts === 429 || statusOrOpts >= 500;
      } else {
        this.isTransient = true;
      }
    }
  }
}

export interface LlmStreamRequest {
  messages: ChatMessage[];
  tools: ToolDefinition[];
  toolChoice?: 'auto' | 'required';
  signal: AbortSignal;
  onDelta: (text: string) => void;
  onActivity?: (kind: 'thinking' | 'content' | 'tool') => void;
}

export interface LlmStreamResponse {
  content: string;
  toolCalls: ToolCall[];
  lifecycle?: RequestLifecycleMetrics;
}

export interface LlmClient {
  streamChat(req: LlmStreamRequest): Promise<LlmStreamResponse>;
}

export interface OpenAiClientConfig {
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey?: string;
  timeouts?: StreamTimeoutConfig;
  isReasoningModel?: boolean;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function isLikelyReasoningModel(model: string, explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  return /\b(r1|o1|o3|o4|reason|thinking|qwq|nemotron)\b/i.test(model);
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

function classifyHttpError(
  status: number,
  body: string,
  retryAfterHeader: string | null,
  lifecycle: RequestLifecycleMetrics,
  secrets: string[]
): LlmError {
  const safeSnippet = redactSecrets(body.slice(0, 300), secrets);
  lifecycle.httpStatus = status;
  lifecycle.outcome = 'http-error';
  lifecycle.closedOrTimedOut = `HTTP ${status} error`;
  lifecycle.responseSnippet = safeSnippet;
  if (retryAfterHeader) lifecycle.retryAfter = retryAfterHeader;

  if (status === 429) {
    const waitHint = retryAfterHeader ? ` Retry after ${retryAfterHeader}s.` : '';
    return new LlmError(`Rate limited (HTTP 429).${waitHint}`, {
      status,
      isTransient: true,
      causeCategory: 'rate-limit',
      plainMessage: `Rate limited by provider (HTTP 429).${waitHint}`,
      suggestion: 'Wait for the rate limit window or switch to another model.',
      lifecycle,
    });
  }

  if (status === 400 && /degraded|unhealthy|temporarily unavailable/i.test(body)) {
    return new LlmError(`HTTP 400 DEGRADED: ${safeSnippet}`, {
      status,
      isTransient: false,
      causeCategory: 'degraded',
      plainMessage: `Model ${lifecycle.model} is currently DEGRADED on the provider.`,
      suggestion: 'Switch to another model or try again later.',
      lifecycle,
    });
  }

  if (status >= 500) {
    return new LlmError(`Provider error (HTTP ${status}): ${safeSnippet}`, {
      status,
      isTransient: true,
      causeCategory: 'server-error',
      plainMessage: `Provider returned server error (HTTP ${status}).`,
      suggestion: 'Retry or switch to a fallback model.',
      lifecycle,
    });
  }

  return new LlmError(`HTTP ${status}: ${safeSnippet}`, {
    status,
    isTransient: status === 408,
    causeCategory: 'http-error',
    plainMessage: `Request failed with HTTP ${status}.`,
    suggestion: 'Check your model ID, URL, and API key in Settings.',
    lifecycle,
  });
}

export function formatLifecycleDetails(m: RequestLifecycleMetrics, secrets: string[] = []): string {
  const fmt = (ts?: number) => (ts ? new Date(ts).toISOString() : '—');
  const lines = [
    `model: ${m.model}`,
    `endpointHost: ${m.endpointHost}`,
    `requestSentAt: ${fmt(m.requestSentAt)}`,
    `headersAt: ${fmt(m.headersAt)}`,
    `firstByteAt: ${fmt(m.firstByteAt)}`,
    `firstTokenAt: ${fmt(m.firstTokenAt)}`,
    `lastChunkAt: ${fmt(m.lastChunkAt)}`,
    `httpStatus: ${m.httpStatus ?? 'none'}`,
    ...(m.retryAfter ? [`retryAfter: ${m.retryAfter}`] : []),
    `outcome: ${m.outcome}`,
    `closedOrTimedOut: ${m.closedOrTimedOut}`,
    `retryCount: ${m.retryCount}`,
    ...(m.responseSnippet ? [`responseSnippet: ${redactSecrets(m.responseSnippet, secrets)}`] : []),
  ];
  return lines.join('\n');
}

export class OpenAiCompatibleClient implements LlmClient {
  private readonly config: OpenAiClientConfig;

  constructor(config: OpenAiClientConfig) {
    this.config = config;
  }

  private getTimeouts(): { firstByteMs: number; firstTokenMs: number; idleGapMs: number } {
    const t = this.config.timeouts ?? {};
    const reasoning = isLikelyReasoningModel(this.config.model, this.config.isReasoningModel);
    return {
      firstByteMs: t.firstByteMs ?? 90_000,
      firstTokenMs: t.firstTokenMs ?? (reasoning ? 180_000 : 60_000),
      idleGapMs: t.idleGapMs ?? 60_000,
    };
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

    return this.executeStream({
      url,
      headers,
      body: JSON.stringify({
        model: this.config.model,
        messages: toOpenAiMessages(req.messages),
        tools: req.tools.length > 0 ? req.tools : undefined,
        tool_choice: req.tools.length > 0 && req.toolChoice === 'required' ? 'required' : undefined,
        stream: true,
      }),
      req,
      isAnthropic: false,
    });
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

    return this.executeStream({
      url,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.config.apiKey ?? '',
        'anthropic-version': '2023-06-01',
      },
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
        tool_choice: req.tools.length > 0 && req.toolChoice === 'required' ? { type: 'any' } : undefined,
        stream: true,
      }),
      req,
      isAnthropic: true,
    });
  }

  private async executeStream(params: {
    url: string;
    headers: Record<string, string>;
    body: string;
    req: LlmStreamRequest;
    isAnthropic: boolean;
  }): Promise<LlmStreamResponse> {
    const { url, headers, body, req, isAnthropic } = params;
    const timeouts = this.getTimeouts();
    const secrets = this.config.apiKey ? [this.config.apiKey] : [];

    const lifecycle: RequestLifecycleMetrics = {
      requestSentAt: Date.now(),
      outcome: 'network-error',
      closedOrTimedOut: 'in progress',
      retryCount: 0,
      model: this.config.model,
      endpointHost: safeHost(url),
    };

    const internalController = new AbortController();
    let timeoutReason: 'headers-timeout' | 'first-token-timeout' | 'stream-stalled' | null = null;

    const onExternalAbort = () => internalController.abort();
    if (req.signal.aborted) {
      internalController.abort();
    } else {
      req.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    let phaseTimer: NodeJS.Timeout | null = null;
    const armTimer = (ms: number, reason: 'headers-timeout' | 'first-token-timeout' | 'stream-stalled') => {
      if (phaseTimer) clearTimeout(phaseTimer);
      phaseTimer = setTimeout(() => {
        timeoutReason = reason;
        internalController.abort();
      }, ms);
    };

    let content = '';
    const toolMap = new Map<number, { id: string; name: string; arguments: string }>();

    try {
      armTimer(timeouts.firstByteMs, 'headers-timeout');
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers,
          signal: internalController.signal,
          body,
        });
      } catch (err) {
        if (req.signal.aborted) {
          lifecycle.outcome = 'aborted';
          lifecycle.closedOrTimedOut = 'aborted by user';
          throw err;
        }
        if (timeoutReason === 'headers-timeout') {
          lifecycle.outcome = 'headers-timeout';
          lifecycle.closedOrTimedOut = `timed out waiting for response headers after ${timeouts.firstByteMs}ms`;
          const msg = `No response headers from ${this.config.model} after ${Math.round(timeouts.firstByteMs / 1000)}s — provider queue or endpoint may be down.`;
          throw new LlmError(msg, {
            isTransient: true,
            causeCategory: 'headers-timeout',
            plainMessage: msg,
            suggestion: 'Wait and retry, or switch to a faster/fallback model.',
            lifecycle,
          });
        }
        lifecycle.outcome = 'network-error';
        lifecycle.closedOrTimedOut = err instanceof Error ? err.message : 'connection failed';
        const msg = `Network error reaching ${lifecycle.endpointHost}: ${lifecycle.closedOrTimedOut}`;
        throw new LlmError(msg, {
          isTransient: true,
          causeCategory: 'network-error',
          plainMessage: msg,
          suggestion: 'Check your internet connection or provider URL.',
          lifecycle,
        });
      }

      lifecycle.headersAt = Date.now();
      lifecycle.httpStatus = res.status;

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw classifyHttpError(res.status, errBody, res.headers.get('retry-after'), lifecycle, secrets);
      }

      if (!res.body) {
        lifecycle.outcome = 'network-error';
        lifecycle.closedOrTimedOut = 'empty response body';
        throw new LlmError('Empty response body from provider', {
          status: 502,
          isTransient: true,
          causeCategory: 'server-error',
          plainMessage: 'Provider returned an empty response body.',
          lifecycle,
        });
      }

      armTimer(timeouts.firstTokenMs, 'first-token-timeout');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let hasTokenOrActivity = false;

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          const now = Date.now();
          if (!lifecycle.firstByteAt) lifecycle.firstByteAt = now;
          lifecycle.lastChunkAt = now;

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

            if (isAnthropic) {
              if (parsed.type === 'content_block_start') {
                const idx = Number(parsed.index ?? 0);
                const block = parsed.content_block as Record<string, unknown> | undefined;
                if (block?.type === 'tool_use') {
                  hasTokenOrActivity = true;
                  if (!lifecycle.firstTokenAt) lifecycle.firstTokenAt = now;
                  req.onActivity?.('tool');
                  armTimer(timeouts.idleGapMs, 'stream-stalled');
                  toolMap.set(idx, {
                    id: String(block.id ?? `call_${idx}`),
                    name: String(block.name ?? ''),
                    arguments: '',
                  });
                }
              } else if (parsed.type === 'content_block_delta') {
                const idx = Number(parsed.index ?? 0);
                const delta = parsed.delta as Record<string, unknown> | undefined;
                if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text.length > 0) {
                  hasTokenOrActivity = true;
                  if (!lifecycle.firstTokenAt) lifecycle.firstTokenAt = now;
                  content += delta.text;
                  req.onDelta(delta.text);
                  req.onActivity?.('content');
                  armTimer(timeouts.idleGapMs, 'stream-stalled');
                } else if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string') {
                  hasTokenOrActivity = true;
                  req.onActivity?.('thinking');
                  armTimer(timeouts.idleGapMs, 'stream-stalled');
                } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
                  hasTokenOrActivity = true;
                  armTimer(timeouts.idleGapMs, 'stream-stalled');
                  const existing = toolMap.get(idx);
                  if (existing) existing.arguments += delta.partial_json;
                }
              }
            } else {
              const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
              const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
              if (!delta) continue;

              const reasoningChunk =
                typeof delta.reasoning_content === 'string'
                  ? delta.reasoning_content
                  : typeof delta.reasoning === 'string'
                    ? delta.reasoning
                    : '';
              if (reasoningChunk.length > 0) {
                hasTokenOrActivity = true;
                req.onActivity?.('thinking');
                armTimer(timeouts.idleGapMs, 'stream-stalled');
              }

              if (typeof delta.content === 'string' && delta.content.length > 0) {
                hasTokenOrActivity = true;
                if (!lifecycle.firstTokenAt) lifecycle.firstTokenAt = now;
                content += delta.content;
                req.onDelta(delta.content);
                req.onActivity?.('content');
                armTimer(timeouts.idleGapMs, 'stream-stalled');
              }

              const deltaToolCalls = delta.tool_calls as Array<Record<string, unknown>> | undefined;
              if (Array.isArray(deltaToolCalls)) {
                hasTokenOrActivity = true;
                if (!lifecycle.firstTokenAt) lifecycle.firstTokenAt = now;
                req.onActivity?.('tool');
                armTimer(timeouts.idleGapMs, 'stream-stalled');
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
        }
      } catch (err) {
        if (req.signal.aborted) {
          lifecycle.outcome = 'aborted';
          lifecycle.closedOrTimedOut = 'aborted by user';
          throw err;
        }
        if (timeoutReason === 'first-token-timeout') {
          lifecycle.outcome = 'first-token-timeout';
          lifecycle.closedOrTimedOut = `headers received (HTTP ${res.status}), timed out waiting for first token after ${timeouts.firstTokenMs}ms`;
          const msg = `Headers received from ${this.config.model} (HTTP ${res.status}), but no tokens arrived within ${Math.round(timeouts.firstTokenMs / 1000)}s — model may be queued or thinking.`;
          throw new LlmError(msg, {
            status: res.status,
            isTransient: false,
            causeCategory: 'first-token-timeout',
            plainMessage: msg,
            suggestion: 'Try switching to a faster model or increasing First-token timeout in Provider Advanced settings.',
            lifecycle,
          });
        }
        if (timeoutReason === 'stream-stalled' || hasTokenOrActivity) {
          lifecycle.outcome = 'stream-stalled';
          lifecycle.closedOrTimedOut =
            timeoutReason === 'stream-stalled'
              ? `stream stalled (no chunks for ${timeouts.idleGapMs}ms)`
              : `connection dropped mid-stream: ${err instanceof Error ? err.message : String(err)}`;
          const msg = `Stream stalled after receiving tokens from ${this.config.model} — connection dropped.`;
          throw new LlmError(msg, {
            status: res.status,
            isTransient: true,
            causeCategory: 'stream-stalled',
            plainMessage: msg,
            suggestion: 'Partial output was kept. Click Continue or Retry.',
            canContinue: content.trim().length > 0,
            lifecycle,
          });
        }
        lifecycle.outcome = 'network-error';
        lifecycle.closedOrTimedOut = err instanceof Error ? err.message : 'stream read failed';
        throw new LlmError(`Connection lost: ${lifecycle.closedOrTimedOut}`, {
          status: res.status,
          isTransient: true,
          causeCategory: 'network-error',
          plainMessage: `Connection lost while streaming from ${this.config.model}.`,
          lifecycle,
        });
      }

      lifecycle.outcome = 'completed';
      lifecycle.closedOrTimedOut = 'completed cleanly';
      const toolCalls: ToolCall[] = Array.from(toolMap.entries())
        .sort(([a], [b]) => a - b)
        .map(([idx, tc]) => ({
          id: tc.id || `call_${idx}`,
          name: tc.name,
          arguments: tc.arguments || '{}',
        }));

      return { content, toolCalls, lifecycle };
    } finally {
      if (phaseTimer) clearTimeout(phaseTimer);
      req.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
