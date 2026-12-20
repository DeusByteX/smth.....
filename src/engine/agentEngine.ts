import crypto from 'node:crypto';
import type { ChatMessage, EngineEvent } from '../shared/types';
import { redactSecrets } from '../shared/redact';
import { LlmError, type LlmClient } from './llmClient';
import { CORE_TOOL_DEFINITIONS, executeTool } from './tools';

export const SLIM_SYSTEM_PROMPT = [
  'You are Omni-Code, a concise local AI coding assistant.',
  'Use tools to inspect, edit, and test files inside the workspace.',
  'Prefer read_file/search_files before editing, and edit_file for targeted changes.',
  'Keep explanations brief and accurate to observed tool outputs.',
].join(' ');

export interface AgentEngineOptions {
  llm: LlmClient;
  workspaceRoot: string;
  maxSteps?: number;
  secretsToRedact?: string[];
  systemPrompt?: string;
}

export interface RunTurnInput {
  history: ChatMessage[];
  prompt: string;
}

export interface RunTurnOutput {
  turnId: string;
  messages: ChatMessage[];
  status: 'completed' | 'cancelled' | 'error';
  error?: string;
  durationMs: number;
  firstTokenMs?: number;
  steps: number;
}

export type EngineEventListener = (event: EngineEvent) => void;

export class AgentEngine {
  private readonly llm: LlmClient;
  private readonly workspaceRoot: string;
  private readonly maxSteps: number;
  private readonly secretsToRedact: string[];
  private readonly systemPrompt: string;
  private readonly listeners = new Set<EngineEventListener>();
  private activeController: AbortController | null = null;

  constructor(options: AgentEngineOptions) {
    this.llm = options.llm;
    this.workspaceRoot = options.workspaceRoot;
    this.maxSteps = options.maxSteps ?? 12;
    this.secretsToRedact = options.secretsToRedact ?? [];
    this.systemPrompt = options.systemPrompt ?? SLIM_SYSTEM_PROMPT;
  }

  on(listener: EngineEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: EngineEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  cancel(): void {
    this.activeController?.abort();
  }

  async runTurn(input: RunTurnInput): Promise<RunTurnOutput> {
    const turnId = crypto.randomUUID();
    const startTime = Date.now();
    let firstTokenMs: number | undefined;
    let steps = 0;

    this.activeController?.abort();
    const controller = new AbortController();
    this.activeController = controller;

    const workingMessages: ChatMessage[] = [
      {
        id: 'system',
        role: 'system',
        content: this.systemPrompt,
        createdAt: startTime,
      },
      ...input.history.filter((m) => m.role !== 'system'),
      {
        id: crypto.randomUUID(),
        role: 'user',
        content: input.prompt,
        createdAt: startTime,
      },
    ];

    const appendedMessages: ChatMessage[] = [workingMessages[workingMessages.length - 1]];
    this.emit({ type: 'turn:start', turnId, timestamp: startTime });

    try {
      while (steps < this.maxSteps) {
        if (controller.signal.aborted) {
          throw new Error('Turn cancelled');
        }
        steps++;

        const response = await this.callWithSingleTransientRetry(workingMessages, controller.signal, (delta) => {
          if (firstTokenMs === undefined) {
            firstTokenMs = Date.now() - startTime;
          }
          this.emit({ type: 'stream:delta', turnId, delta: redactSecrets(delta, this.secretsToRedact) });
        });

        const assistantMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: redactSecrets(response.content, this.secretsToRedact),
          toolCalls: response.toolCalls.length > 0 ? response.toolCalls : undefined,
          createdAt: Date.now(),
        };
        workingMessages.push(assistantMsg);
        appendedMessages.push(assistantMsg);

        if (response.toolCalls.length === 0) {
          const durationMs = Date.now() - startTime;
          this.emit({ type: 'turn:end', turnId, status: 'completed', durationMs, firstTokenMs, steps });
          return { turnId, messages: appendedMessages, status: 'completed', durationMs, firstTokenMs, steps };
        }

        for (const tc of response.toolCalls) {
          if (controller.signal.aborted) {
            throw new Error('Turn cancelled');
          }

          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(tc.arguments) as Record<string, unknown>;
          } catch {
            parsedArgs = {};
          }

          this.emit({
            type: 'tool:start',
            turnId,
            toolCallId: tc.id,
            name: tc.name,
            args: parsedArgs,
          });

          const toolStart = Date.now();
          const result = await executeTool(tc.name, parsedArgs, {
            workspaceRoot: this.workspaceRoot,
            signal: controller.signal,
            secretsToRedact: this.secretsToRedact,
          });
          const toolDuration = Date.now() - toolStart;
          const safeOutput = redactSecrets(result.output, this.secretsToRedact);

          this.emit({
            type: 'tool:result',
            turnId,
            toolCallId: tc.id,
            name: tc.name,
            ok: result.ok,
            output: safeOutput,
            durationMs: toolDuration,
          });

          const toolMsg: ChatMessage = {
            id: crypto.randomUUID(),
            role: 'tool',
            content: safeOutput,
            toolCallId: tc.id,
            toolName: tc.name,
            createdAt: Date.now(),
          };
          workingMessages.push(toolMsg);
          appendedMessages.push(toolMsg);
        }
      }

      const maxStepsMsg = `Stopped after reaching max steps (${this.maxSteps}).`;
      const durationMs = Date.now() - startTime;
      this.emit({ type: 'turn:end', turnId, status: 'completed', durationMs, firstTokenMs, steps });
      return { turnId, messages: appendedMessages, status: 'completed', error: maxStepsMsg, durationMs, firstTokenMs, steps };
    } catch (err) {
      const durationMs = Date.now() - startTime;
      const isCancelled = controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
      const status = isCancelled ? 'cancelled' : 'error';
      const errorMsg = redactSecrets(err instanceof Error ? err.message : String(err), this.secretsToRedact);
      this.emit({ type: 'turn:end', turnId, status, error: errorMsg, durationMs, firstTokenMs, steps });
      return { turnId, messages: appendedMessages, status, error: errorMsg, durationMs, firstTokenMs, steps };
    } finally {
      if (this.activeController === controller) {
        this.activeController = null;
      }
    }
  }

  private async callWithSingleTransientRetry(
    messages: ChatMessage[],
    signal: AbortSignal,
    onDelta: (delta: string) => void
  ) {
    try {
      return await this.llm.streamChat({
        messages,
        tools: CORE_TOOL_DEFINITIONS,
        signal,
        onDelta,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      const isTransient = err instanceof LlmError ? err.isTransient : false;
      if (!isTransient) throw err;

      // Retry once on transient errors only (never on HTTP 400 or abort).
      return await this.llm.streamChat({
        messages,
        tools: CORE_TOOL_DEFINITIONS,
        signal,
        onDelta,
      });
    }
  }
}
