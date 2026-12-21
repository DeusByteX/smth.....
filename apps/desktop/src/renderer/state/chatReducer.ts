import type { ChatMessage, EngineEvent, RequestLifecycleMetrics } from '@omni/engine';

function formatLifecycleDetails(m: RequestLifecycleMetrics): string {
  const fmt = (ts?: number) => (ts ? new Date(ts).toISOString() : '—');
  return [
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
    ...(m.responseSnippet ? [`responseSnippet: ${m.responseSnippet}`] : []),
  ].join('\n');
}

export interface ChatErrorState {
  message: string;
  suggestion?: string;
  detailsText?: string;
  lastPrompt: string;
  lastClientMessageId?: string;
  canContinue: boolean;
}

export interface ChangedFileItem {
  filePath: string;
  relativePath: string;
  toolName: string;
}

export interface WorkspacePromptState {
  turnId: string;
  suggestedName: string;
  defaultProjectsDir: string;
  toolName: string;
  targetPath: string;
}

export interface TrustPromptState {
  turnId: string;
  workspacePath: string;
  toolName: string;
  targetPath?: string;
  command?: string;
}

export interface ProcessCardItem {
  processId: string;
  kind: 'serve' | 'command';
  label: string;
  url?: string;
  cwd: string;
  running: boolean;
}

export interface ChatUiState {
  sessionId: string;
  messages: ChatMessage[];
  turnStatus: 'idle' | 'thinking' | 'streaming';
  streamingText: string;
  activeModelLabel: string;
  interruptedMessageIds: string[];
  queuedPrompts: string[];
  error: ChatErrorState | null;
  lastPrompt: string;
  lastEventAt: number | null;
  pendingWorkspacePrompt: WorkspacePromptState | null;
  pendingTrustPrompt: TrustPromptState | null;
  filesChanged: ChangedFileItem[];
  usedSkills: Array<{ name: string; source: string; dirPath: string }>;
  processes: ProcessCardItem[];
  failoverNotices: string[];
  turnStartedAt: number | null;
  lastClientMessageId: string;
  seenClientMessageIds: string[];
}

export function createInitialChatState(sessionId = ''): ChatUiState {
  return {
    sessionId,
    messages: [],
    turnStatus: 'idle',
    streamingText: '',
    activeModelLabel: '',
    interruptedMessageIds: [],
    queuedPrompts: [],
    error: null,
    lastPrompt: '',
    lastEventAt: null,
    pendingWorkspacePrompt: null,
    pendingTrustPrompt: null,
    filesChanged: [],
    usedSkills: [],
    processes: [],
    failoverNotices: [],
    turnStartedAt: null,
    lastClientMessageId: '',
    seenClientMessageIds: [],
  };
}

export type ChatAction =
  | { type: 'loadSession'; sessionId: string; messages: ChatMessage[] }
  | { type: 'startSend'; prompt: string; modelLabel: string; clientMessageId?: string; isRetry?: boolean }
  | { type: 'enqueuePrompt'; prompt: string }
  | { type: 'removeQueuedPrompt'; index: number }
  | { type: 'shiftQueue' }
  | { type: 'engineEvent'; event: EngineEvent }
  | { type: 'sendFailure'; prompt: string; message: string }
  | { type: 'watchdogTimeout'; modelLabel: string }
  | { type: 'clearError' };

export function chatReducer(state: ChatUiState, action: ChatAction): ChatUiState {
  switch (action.type) {
    case 'loadSession':
      return {
        ...createInitialChatState(action.sessionId),
        messages: action.messages,
      };

    case 'startSend': {
      if (!action.isRetry && action.clientMessageId && state.seenClientMessageIds.includes(action.clientMessageId)) {
        return state;
      }
      const nextMessages = action.isRetry
        ? state.messages
        : [
            ...state.messages,
            {
              id: action.clientMessageId ?? `local-user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              role: 'user' as const,
              content: action.prompt,
              createdAt: Date.now(),
            },
          ];
      return {
        ...state,
        messages: nextMessages,
        turnStatus: 'thinking',
        streamingText: '',
        activeModelLabel: action.modelLabel,
        error: null,
        lastPrompt: action.prompt,
        lastClientMessageId: action.clientMessageId ?? state.lastClientMessageId,
        turnStartedAt: Date.now(),
        lastEventAt: Date.now(),
        pendingWorkspacePrompt: null,
        pendingTrustPrompt: null,
        filesChanged: [],
        usedSkills: [],
        failoverNotices: [],
        seenClientMessageIds:
          action.clientMessageId && !state.seenClientMessageIds.includes(action.clientMessageId)
            ? [...state.seenClientMessageIds, action.clientMessageId]
            : state.seenClientMessageIds,
      };
    }

    case 'enqueuePrompt':
      return {
        ...state,
        queuedPrompts: [...state.queuedPrompts, action.prompt],
      };

    case 'removeQueuedPrompt':
      return {
        ...state,
        queuedPrompts: state.queuedPrompts.filter((_, i) => i !== action.index),
      };

    case 'shiftQueue':
      return {
        ...state,
        queuedPrompts: state.queuedPrompts.slice(1),
      };

    case 'sendFailure':
      return {
        ...state,
        turnStatus: 'idle',
        streamingText: '',
        error: {
          message: action.message,
          lastPrompt: action.prompt,
          canContinue: false,
        },
      };

    case 'watchdogTimeout':
      return {
        ...state,
        turnStatus: 'idle',
        error: {
          message: `No response from ${action.modelLabel || 'the model'}.`,
          lastPrompt: state.lastPrompt,
          canContinue: state.streamingText.trim().length > 0,
        },
      };

    case 'clearError':
      return { ...state, error: null };

    case 'engineEvent': {
      const ev = action.event;
      const now = Date.now();
      if (ev.type === 'turn:start') {
        return {
          ...state,
          turnStatus: 'thinking',
          streamingText: '',
          error: null,
          pendingWorkspacePrompt: null,
          pendingTrustPrompt: null,
          filesChanged: [],
          usedSkills: [],
          lastEventAt: now,
        };
      }
      if (ev.type === 'skill:used') {
        const exists = state.usedSkills.some((s) => s.name === ev.name);
        return {
          ...state,
          usedSkills: exists
            ? state.usedSkills
            : [...state.usedSkills, { name: ev.name, source: ev.source, dirPath: ev.dirPath }],
          lastEventAt: now,
        };
      }
      if (ev.type === 'process:started') {
        const next: ProcessCardItem = {
          processId: ev.processId,
          kind: ev.kind,
          label: ev.label,
          url: ev.url,
          cwd: ev.cwd,
          running: true,
        };
        return {
          ...state,
          processes: [...state.processes.filter((p) => p.processId !== ev.processId), next],
          lastEventAt: now,
        };
      }
      if (ev.type === 'process:stopped') {
        return {
          ...state,
          processes: state.processes.map((p) =>
            p.processId === ev.processId ? { ...p, running: false } : p
          ),
          lastEventAt: now,
        };
      }
      if (ev.type === 'tool:result') {
        const nextFiles =
          ev.ok && ev.filePath
            ? [
                ...state.filesChanged.filter((f) => f.filePath !== ev.filePath),
                {
                  filePath: ev.filePath,
                  relativePath: ev.relativePath ?? ev.filePath,
                  toolName: ev.name,
                },
              ]
            : state.filesChanged;
        return {
          ...state,
          filesChanged: nextFiles,
          lastEventAt: now,
        };
      }
      if (ev.type === 'action:workspace-required') {
        return {
          ...state,
          pendingWorkspacePrompt: {
            turnId: ev.turnId,
            suggestedName: ev.suggestedName,
            defaultProjectsDir: ev.defaultProjectsDir,
            toolName: ev.toolName,
            targetPath: ev.targetPath,
          },
          lastEventAt: now,
        };
      }
      if (ev.type === 'action:trust-required') {
        return {
          ...state,
          pendingTrustPrompt: {
            turnId: ev.turnId,
            workspacePath: ev.workspacePath,
            toolName: ev.toolName,
            targetPath: ev.targetPath,
            command: ev.command,
          },
          lastEventAt: now,
        };
      }
      if (ev.type === 'action:resolved') {
        return {
          ...state,
          pendingWorkspacePrompt: ev.kind === 'workspace' ? null : state.pendingWorkspacePrompt,
          pendingTrustPrompt: ev.kind === 'trust' ? null : state.pendingTrustPrompt,
          lastEventAt: now,
        };
      }
      if (ev.type === 'model:failover') {
        return {
          ...state,
          activeModelLabel: ev.toModel,
          failoverNotices: [
            ...state.failoverNotices,
            `Switched from ${ev.fromModel} to ${ev.toModel}: ${ev.reason}`,
          ],
          lastEventAt: now,
        };
      }
      if (ev.type === 'stream:delta') {
        return {
          ...state,
          turnStatus: 'streaming',
          streamingText: state.streamingText + ev.delta,
          lastEventAt: now,
        };
      }
      if (ev.type === 'turn:end') {
        if (ev.status === 'completed') {
          const nextMessages = state.streamingText
            ? [
                ...state.messages,
                {
                  id: `assistant-${ev.turnId}`,
                  role: 'assistant' as const,
                  content: state.streamingText,
                  createdAt: now,
                },
              ]
            : state.messages;
          return {
            ...state,
            messages: nextMessages,
            turnStatus: 'idle',
            streamingText: '',
            pendingWorkspacePrompt: null,
            pendingTrustPrompt: null,
            lastEventAt: now,
          };
        }

        if (ev.status === 'cancelled') {
          const partialId = `assistant-int-${ev.turnId}`;
          const nextMessages = state.streamingText
            ? [
                ...state.messages,
                {
                  id: partialId,
                  role: 'assistant' as const,
                  content: state.streamingText,
                  createdAt: now,
                },
              ]
            : state.messages;
          return {
            ...state,
            messages: nextMessages,
            interruptedMessageIds: state.streamingText
              ? [...state.interruptedMessageIds, partialId]
              : state.interruptedMessageIds,
            turnStatus: 'idle',
            streamingText: '',
            pendingWorkspacePrompt: null,
            pendingTrustPrompt: null,
            lastEventAt: now,
          };
        }

        // error
        const hadPartial = state.streamingText.trim().length > 0;
        const partialId = `assistant-err-${ev.turnId}`;
        const nextMessages = hadPartial
          ? [
              ...state.messages,
              {
                id: partialId,
                role: 'assistant' as const,
                content: state.streamingText,
                createdAt: now,
              },
            ]
          : state.messages;
        return {
          ...state,
          messages: nextMessages,
          turnStatus: 'idle',
          streamingText: '',
          turnStartedAt: null,
          pendingWorkspacePrompt: null,
          pendingTrustPrompt: null,
          error: {
            message: ev.error || 'The turn failed unexpectedly.',
            suggestion: ev.suggestion,
            detailsText: ev.lifecycle ? formatLifecycleDetails(ev.lifecycle) : undefined,
            lastPrompt: state.lastPrompt,
            lastClientMessageId: state.lastClientMessageId,
            canContinue: ev.canContinue ?? hadPartial,
          },
          lastEventAt: now,
        };
      }
      return { ...state, lastEventAt: now };
    }
  }
}
