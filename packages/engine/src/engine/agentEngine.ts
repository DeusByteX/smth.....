import crypto from 'node:crypto';
import type { ChatMessage, EngineEvent } from '../shared/types';
import { redactSecrets } from '../shared/redact';
import { LlmError, type LlmClient } from './llmClient';
import { CORE_TOOL_DEFINITIONS, executeTool, type StagedEditRequest, type ToolContext, type ToolExecutionResult, type WriteGateRequest, type WriteGateResult } from './tools';
import type { SkillRecord } from '../skills/types';

export const SLIM_SYSTEM_PROMPT = [
  'You are Omni-Code, a concise local AI coding assistant.',
  'Use tools to inspect, edit, and test files inside the workspace.',
  'Prefer read_file/search_files before editing, and edit_file for targeted changes.',
  'Keep explanations brief and accurate to observed tool outputs.',
].join(' ');

export interface FallbackLlmEntry {
  model: string;
  llm: LlmClient;
  providerId?: string;
}

export interface AgentEngineOptions {
  llm: LlmClient;
  modelName?: string;
  fallbackClients?: FallbackLlmEntry[];
  onModelSlow?: (model: string, reason: string) => void;
  workspaceRoot: string;
  maxSteps?: number;
  secretsToRedact?: string[];
  systemPrompt?: string;
  onStageEdit?: (turnId: string, req: StagedEditRequest) => Promise<ToolExecutionResult>;
  onBeforeWrite?: (turnId: string, req: WriteGateRequest) => Promise<WriteGateResult>;
  onBeforeCommand?: (turnId: string, command: string, cwd: string, signal: AbortSignal) => Promise<{ allowed: boolean; reason?: string }>;
  onRunBackgroundCommand?: (turnId: string, req: { command: string; cwd: string; signal: AbortSignal }) => Promise<{ ok: boolean; output: string; url?: string; processId?: string }>;
  onServeFolder?: (turnId: string, req: { relativePath: string; signal: AbortSignal }) => Promise<{ ok: boolean; output: string; url?: string; processId?: string }>;
  onListProcesses?: () => Promise<Array<{ id: string; kind: string; label: string; port?: number; url?: string; status: string; uptimeMs: number; logTail?: string }>>;
  onUseSkill?: (name: string) => Promise<{ ok: boolean; output: string; skill?: SkillRecord }>;
  allowedSkillDirs?: string[];
}

export interface RunTurnInput {
  history: ChatMessage[];
  prompt: string;
  toolChoice?: 'auto' | 'required';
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
  private llm: LlmClient;
  private currentModelName: string;
  private readonly fallbackClients: FallbackLlmEntry[];
  private readonly onModelSlow?: (model: string, reason: string) => void;
  private readonly workspaceRoot: string;
  private readonly maxSteps: number;
  private readonly secretsToRedact: string[];
  private readonly systemPrompt: string;
  private readonly onStageEdit?: (turnId: string, req: StagedEditRequest) => Promise<ToolExecutionResult>;
  private readonly onBeforeWrite?: (turnId: string, req: WriteGateRequest) => Promise<WriteGateResult>;
  private readonly onBeforeCommand?: (turnId: string, command: string, cwd: string, signal: AbortSignal) => Promise<{ allowed: boolean; reason?: string }>;
  private readonly onRunBackgroundCommand?: (turnId: string, req: { command: string; cwd: string; signal: AbortSignal }) => Promise<{ ok: boolean; output: string; url?: string; processId?: string }>;
  private readonly onServeFolder?: (turnId: string, req: { relativePath: string; signal: AbortSignal }) => Promise<{ ok: boolean; output: string; url?: string; processId?: string }>;
  private readonly onListProcesses?: () => Promise<Array<{ id: string; kind: string; label: string; port?: number; url?: string; status: string; uptimeMs: number; logTail?: string }>>;
  private readonly onUseSkill?: (name: string) => Promise<{ ok: boolean; output: string; skill?: SkillRecord }>;
  private readonly allowedSkillDirs: string[];
  private readonly listeners = new Set<EngineEventListener>();
  private activeController: AbortController | null = null;
  private currentWorkspaceRoot: string;

  constructor(options: AgentEngineOptions) {
    this.llm = options.llm;
    this.currentModelName = options.modelName ?? 'active-model';
    this.fallbackClients = options.fallbackClients ?? [];
    this.onModelSlow = options.onModelSlow;
    this.workspaceRoot = options.workspaceRoot;
    this.currentWorkspaceRoot = options.workspaceRoot;
    this.maxSteps = options.maxSteps ?? 12;
    this.secretsToRedact = options.secretsToRedact ?? [];
    this.systemPrompt = options.systemPrompt ?? SLIM_SYSTEM_PROMPT;
    this.onStageEdit = options.onStageEdit;
    this.onBeforeWrite = options.onBeforeWrite;
    this.onBeforeCommand = options.onBeforeCommand;
    this.onRunBackgroundCommand = options.onRunBackgroundCommand;
    this.onServeFolder = options.onServeFolder;
    this.onListProcesses = options.onListProcesses;
    this.onUseSkill = options.onUseSkill;
    this.allowedSkillDirs = [...(options.allowedSkillDirs ?? [])];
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
    let toolCallsCount = 0;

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

    let currentPartialDelta = '';
    let needsParagraphBreak = false;
    try {
      while (steps < this.maxSteps) {
        if (controller.signal.aborted) {
          throw new Error('Turn cancelled');
        }
        steps++;
        currentPartialDelta = '';

        const stepToolChoice = steps === 1 ? input.toolChoice : undefined;
        const response = await this.callWithFailover(turnId, workingMessages, controller.signal, (delta) => {
          if (firstTokenMs === undefined) {
            firstTokenMs = Date.now() - startTime;
          }
          let safeDelta = redactSecrets(delta, this.secretsToRedact);
          if (needsParagraphBreak && safeDelta.length > 0 && !safeDelta.startsWith('\n')) {
            safeDelta = `\n\n${safeDelta}`;
          }
          needsParagraphBreak = false;
          currentPartialDelta += safeDelta;
          this.emit({ type: 'stream:delta', turnId, delta: safeDelta });
        }, stepToolChoice);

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
          this.emit({ type: 'turn:end', turnId, status: 'completed', durationMs, firstTokenMs, steps, toolCallsCount });
          return { turnId, messages: appendedMessages, status: 'completed', durationMs, firstTokenMs, steps };
        }

        toolCallsCount += response.toolCalls.length;
        if (currentPartialDelta.trim().length > 0 && !currentPartialDelta.endsWith('\n')) {
          needsParagraphBreak = true;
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
          const toolCtx: ToolContext = {
            workspaceRoot: this.currentWorkspaceRoot,
            signal: controller.signal,
            secretsToRedact: this.secretsToRedact,
            onStageEdit: this.onStageEdit ? (req) => this.onStageEdit!(turnId, req) : undefined,
            onBeforeWrite: this.onBeforeWrite ? (req) => this.onBeforeWrite!(turnId, req) : undefined,
            onBeforeCommand: this.onBeforeCommand
              ? (cmd, cwd, sig) => this.onBeforeCommand!(turnId, cmd, cwd, sig)
              : undefined,
            onRunBackgroundCommand: this.onRunBackgroundCommand
              ? (req) => this.onRunBackgroundCommand!(turnId, req)
              : undefined,
            onServeFolder: this.onServeFolder
              ? (req) => this.onServeFolder!(turnId, req)
              : undefined,
            onListProcesses: this.onListProcesses,
            onUseSkill: this.onUseSkill
              ? async (skillName) => {
                  const res = await this.onUseSkill!(skillName);
                  if (res.ok && res.skill) {
                    this.emit({
                      type: 'skill:used',
                      turnId,
                      name: res.skill.name,
                      source: res.skill.source,
                      dirPath: res.skill.dirPath,
                    });
                  }
                  return res;
                }
              : undefined,
            allowedSkillDirs: this.allowedSkillDirs,
          };
          const result = await executeTool(tc.name, parsedArgs, toolCtx);
          if (toolCtx.workspaceRoot !== this.currentWorkspaceRoot) {
            this.currentWorkspaceRoot = toolCtx.workspaceRoot;
          }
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
            filePath: result.filePath,
            relativePath: result.relativePath,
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
      if (currentPartialDelta.trim()) {
        appendedMessages.push({
          id: `assistant-partial-${turnId}`,
          role: 'assistant',
          content: currentPartialDelta,
          createdAt: Date.now(),
        });
      }
      const durationMs = Date.now() - startTime;
      const isCancelled = controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
      const status = isCancelled ? 'cancelled' : 'error';
      const llmErr = err instanceof LlmError ? err : null;
      const errorMsg = redactSecrets(
        llmErr?.plainMessage || (err instanceof Error ? err.message : String(err)),
        this.secretsToRedact
      );
      this.emit({
        type: 'turn:end',
        turnId,
        status,
        error: errorMsg,
        causeCategory: llmErr?.causeCategory,
        suggestion: llmErr?.suggestion,
        canContinue: llmErr?.canContinue,
        lifecycle: llmErr?.lifecycle,
        durationMs,
        firstTokenMs,
        steps,
      });
      return { turnId, messages: appendedMessages, status, error: errorMsg, durationMs, firstTokenMs, steps };
    } finally {
      if (this.activeController === controller) {
        this.activeController = null;
      }
    }
  }

  private async callWithFailover(
    turnId: string,
    messages: ChatMessage[],
    signal: AbortSignal,
    onDelta: (delta: string) => void,
    toolChoice?: 'auto' | 'required'
  ) {
    try {
      return await this.callWithSingleTransientRetry(this.llm, messages, signal, onDelta, toolChoice);
    } catch (primaryErr) {
      if (signal.aborted) throw primaryErr;
      const llmErr = primaryErr instanceof LlmError ? primaryErr : null;
      const isPhaseSlow =
        llmErr?.causeCategory === 'headers-timeout' ||
        llmErr?.causeCategory === 'first-token-timeout' ||
        llmErr?.causeCategory === 'stream-stalled';
      if (isPhaseSlow) {
        this.onModelSlow?.(this.currentModelName, llmErr?.plainMessage || llmErr?.message || 'Slow response');
      }

      const canFailover =
        this.fallbackClients.length > 0 &&
        (isPhaseSlow || (llmErr?.isTransient ?? false) || llmErr?.causeCategory === 'degraded');
      if (!canFailover) throw primaryErr;

      let lastErr: unknown = primaryErr;
      for (const fb of this.fallbackClients) {
        if (signal.aborted) throw lastErr;
        const reason = llmErr?.plainMessage || llmErr?.message || 'Primary model unavailable';
        this.emit({
          type: 'model:failover',
          turnId,
          fromModel: this.currentModelName,
          toModel: fb.model,
          reason,
        });
        this.llm = fb.llm;
        this.currentModelName = fb.model;
        try {
          return await this.callWithSingleTransientRetry(this.llm, messages, signal, onDelta, toolChoice);
        } catch (fbErr) {
          lastErr = fbErr;
        }
      }
      throw lastErr;
    }
  }

  private async callWithSingleTransientRetry(
    client: LlmClient,
    messages: ChatMessage[],
    signal: AbortSignal,
    onDelta: (delta: string) => void,
    toolChoice?: 'auto' | 'required'
  ) {
    try {
      return await client.streamChat({
        messages,
        tools: CORE_TOOL_DEFINITIONS,
        toolChoice,
        signal,
        onDelta,
      });
    } catch (err) {
      if (signal.aborted) throw err;
      const isTransient = err instanceof LlmError ? err.isTransient : false;
      if (!isTransient) throw err;

      // Retry once on transient errors only (never on HTTP 400 or abort).
      try {
        return await client.streamChat({
          messages,
          tools: CORE_TOOL_DEFINITIONS,
          toolChoice,
          signal,
          onDelta,
        });
      } catch (retryErr) {
        if (retryErr instanceof LlmError && retryErr.lifecycle) {
          retryErr.lifecycle.retryCount = 1;
        }
        throw retryErr;
      }
    }
  }
}
