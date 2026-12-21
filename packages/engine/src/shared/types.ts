export type ProviderKind =
  | 'openai'
  | 'anthropic'
  | 'openrouter'
  | 'nvidia'
  | 'groq'
  | 'ollama'
  | 'lmstudio'
  | 'custom';

export interface ProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  hasKey: boolean;
}

export interface ProviderSaveInput {
  id?: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ChatMessage {
  id: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
  createdAt: number;
}

export type WatchdogCauseCategory =
  | 'headers-timeout'
  | 'first-token-timeout'
  | 'stream-stalled'
  | 'rate-limit'
  | 'server-error'
  | 'degraded'
  | 'network-error'
  | 'http-error';

export interface RequestLifecycleMetrics {
  requestSentAt: number;
  headersAt?: number;
  firstByteAt?: number;
  firstTokenAt?: number;
  lastChunkAt?: number;
  httpStatus?: number;
  retryAfter?: string;
  outcome:
    | 'completed'
    | 'aborted'
    | 'headers-timeout'
    | 'first-token-timeout'
    | 'stream-stalled'
    | 'http-error'
    | 'network-error';
  closedOrTimedOut: string;
  retryCount: number;
  model: string;
  endpointHost: string;
  responseSnippet?: string;
}

export type EngineEvent =
  | { type: 'turn:start'; turnId: string; timestamp: number }
  | { type: 'stream:delta'; turnId: string; delta: string }
  | { type: 'tool:start'; turnId: string; toolCallId: string; name: string; args: Record<string, unknown> }
  | {
      type: 'tool:result';
      turnId: string;
      toolCallId: string;
      name: string;
      ok: boolean;
      output: string;
      durationMs: number;
      filePath?: string;
      relativePath?: string;
    }
  | {
      type: 'action:workspace-required';
      turnId: string;
      suggestedName: string;
      defaultProjectsDir: string;
      toolName: string;
      targetPath: string;
    }
  | {
      type: 'action:trust-required';
      turnId: string;
      workspacePath: string;
      toolName: string;
      targetPath?: string;
      command?: string;
    }
  | { type: 'action:resolved'; turnId: string; kind: 'workspace' | 'trust' }
  | { type: 'skill:used'; turnId: string; name: string; source: 'builtin' | 'user' | 'project'; dirPath: string }
  | {
      type: 'process:started';
      turnId: string;
      processId: string;
      kind: 'serve' | 'command';
      label: string;
      url?: string;
      port?: number;
      pid?: number;
      startedAt?: number;
      cwd: string;
      logTail?: string;
    }
  | {
      type: 'process:stopped';
      processId: string;
      status?: 'stopped' | 'failed';
      exitCode?: number | null;
      reason?: string;
    }
  | {
      type: 'model:failover';
      turnId: string;
      fromModel: string;
      toModel: string;
      reason: string;
    }
  | {
      type: 'turn:end';
      turnId: string;
      status: 'completed' | 'cancelled' | 'error';
      error?: string;
      causeCategory?: WatchdogCauseCategory;
      suggestion?: string;
      canContinue?: boolean;
      lifecycle?: RequestLifecycleMetrics;
      durationMs: number;
      firstTokenMs?: number;
      steps: number;
      toolCallsCount?: number;
    };

export interface RunTurnRequest {
  sessionId: string;
  prompt: string;
  providerId: string;
  clientMessageId?: string;
  isRetry?: boolean;
  toolChoice?: 'auto' | 'required';
}

export interface WorkspaceInfo {
  rootPath: string;
  trusted: boolean;
}

export interface SessionSummary {
  id: string;
  title: string;
  workspacePath: string;
  updatedAt: number;
}

export interface OmniApi {
  providers: {
    list: () => Promise<ProviderConfig[]>;
    save: (input: ProviderSaveInput) => Promise<ProviderConfig>;
    delete: (id: string) => Promise<void>;
    test: (input: { baseUrl: string; model: string; kind: ProviderKind; apiKey?: string; providerId?: string }) => Promise<{ ok: boolean; message: string; latencyMs: number }>;
  };
  workspace: {
    openDialog: () => Promise<WorkspaceInfo | null>;
    getCurrent: () => Promise<WorkspaceInfo | null>;
    trust: (rootPath: string) => Promise<WorkspaceInfo>;
  };
  chat: {
    listSessions: () => Promise<SessionSummary[]>;
    getMessages: (sessionId: string) => Promise<ChatMessage[]>;
    createSession: (title?: string) => Promise<SessionSummary>;
    runTurn: (req: RunTurnRequest) => Promise<{ turnId: string }>;
    cancel: () => Promise<void>;
    onEvent: (listener: (event: EngineEvent) => void) => () => void;
  };
  app: {
    getInfo: () => Promise<{ version: string; safeStorageAvailable: boolean }>;
  };
}
