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

export type EngineEvent =
  | { type: 'turn:start'; turnId: string; timestamp: number }
  | { type: 'stream:delta'; turnId: string; delta: string }
  | { type: 'tool:start'; turnId: string; toolCallId: string; name: string; args: Record<string, unknown> }
  | { type: 'tool:result'; turnId: string; toolCallId: string; name: string; ok: boolean; output: string; durationMs: number }
  | { type: 'turn:end'; turnId: string; status: 'completed' | 'cancelled' | 'error'; error?: string; durationMs: number; firstTokenMs?: number; steps: number };

export interface RunTurnRequest {
  sessionId: string;
  prompt: string;
  providerId: string;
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
