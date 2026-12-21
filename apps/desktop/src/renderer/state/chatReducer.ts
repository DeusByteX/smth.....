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
  status: 'running' | 'stopped' | 'failed';
  port?: number;
  pid?: number;
  startedAt?: number;
  exitCode?: number | null;
  exitReason?: string;
  logTail?: string;
}

export interface FailoverActiveState {
  fromModel: string;
  toModel: string;
  reason: string;
  at: number;
}

export interface SystemNoticeItem {
  id: string;
  kind: 'failover' | 'process-exit';
  text: string;
  at: number;
  fromModel?: string;
  toModel?: string;
  reason?: string;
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
  verifiedUrls: string[];
  failoverActive: FailoverActiveState | null;
  failoverNotices: string[];
  systemNotices: SystemNoticeItem[];
  turnStartedAt: number | null;
  lastClientMessageId: string;
  lastTurnMissedTools: boolean;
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
    verifiedUrls: [],
    failoverActive: null,
    failoverNotices: [],
    systemNotices: [],
    turnStartedAt: null,
    lastClientMessageId: '',
    lastTurnMissedTools: false,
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
  | { type: 'resolveFailover'; choice: 'stay' | 'switch-back' }
  | {
      type: 'syncProcesses';
      processes: Array<{
        id: string;
        kind: 'serve' | 'command';
        label: string;
        url?: string;
        cwd: string;
        status: 'running' | 'stopped' | 'failed';
        port?: number;
        pid?: number;
        startedAt: number;
        exitCode?: number | null;
        exitReason?: string;
        logTail?: string;
      }>;
    }
  | { type: 'clearError' };

function extractLocalUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[^\s)"'<>]*)?/gi);
  return matches ? matches.map((u) => u.replace(/[.,;!?]+$/, '')) : [];
}

export function chatReducer(state: ChatUiState, action: ChatAction): ChatUiState {
  switch (action.type) {
    case 'loadSession':
      return {
        ...createInitialChatState(action.sessionId),
        messages: action.messages,
        processes: state.processes,
        verifiedUrls: state.verifiedUrls,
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
        lastTurnMissedTools: false,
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

    case 'resolveFailover': {
      if (!state.failoverActive) return state;
      const nextModel =
        action.choice === 'switch-back' ? state.failoverActive.fromModel : state.failoverActive.toModel;
      return {
        ...state,
        activeModelLabel: nextModel || state.activeModelLabel,
        failoverActive: null,
      };
    }

    case 'syncProcesses': {
      const mapped: ProcessCardItem[] = action.processes.map((p) => ({
        processId: p.id,
        kind: p.kind,
        label: p.label,
        url: p.url,
        cwd: p.cwd,
        running: p.status === 'running',
        status: p.status,
        port: p.port,
        pid: p.pid,
        startedAt: p.startedAt,
        exitCode: p.exitCode,
        exitReason: p.exitReason,
        logTail: p.logTail,
      }));
      const nextVerified = new Set(state.verifiedUrls);
      for (const p of mapped) {
        if (p.url) nextVerified.add(p.url);
      }
      return {
        ...state,
        processes: mapped,
        verifiedUrls: Array.from(nextVerified),
      };
    }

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
          status: 'running',
          port: ev.port,
          pid: ev.pid,
          startedAt: ev.startedAt ?? now,
          logTail: ev.logTail,
        };
        const nextVerified =
          ev.url && !state.verifiedUrls.includes(ev.url)
            ? [...state.verifiedUrls, ev.url]
            : state.verifiedUrls;
        return {
          ...state,
          processes: [...state.processes.filter((p) => p.processId !== ev.processId), next],
          verifiedUrls: nextVerified,
          lastEventAt: now,
        };
      }
      if (ev.type === 'process:stopped') {
        const nextStatus = ev.status ?? 'stopped';
        const target = state.processes.find((p) => p.processId === ev.processId);
        const exitDetail =
          ev.reason ?? (typeof ev.exitCode === 'number' ? `exit code ${ev.exitCode}` : 'stopped');
        const exitNotice: SystemNoticeItem | null = target
          ? {
              id: `proc-exit-${ev.processId}-${now}`,
              kind: 'process-exit',
              text: `Process "${target.label}" ${nextStatus} (${exitDetail}).`,
              at: now,
              reason: exitDetail,
            }
          : null;
        return {
          ...state,
          processes: state.processes.map((p) =>
            p.processId === ev.processId
              ? {
                  ...p,
                  running: false,
                  status: nextStatus,
                  exitCode: ev.exitCode,
                  exitReason: ev.reason,
                }
              : p
          ),
          systemNotices: exitNotice ? [...state.systemNotices, exitNotice] : state.systemNotices,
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
        const foundUrls = ev.output ? extractLocalUrls(ev.output) : [];
        const nextVerified =
          foundUrls.length > 0
            ? Array.from(new Set([...state.verifiedUrls, ...foundUrls]))
            : state.verifiedUrls;
        return {
          ...state,
          filesChanged: nextFiles,
          verifiedUrls: nextVerified,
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
        const noticeText = `Switched from ${ev.fromModel} to ${ev.toModel}: ${ev.reason}`;
        return {
          ...state,
          activeModelLabel: ev.toModel,
          failoverActive: {
            fromModel: ev.fromModel,
            toModel: ev.toModel,
            reason: ev.reason,
            at: now,
          },
          failoverNotices: [...state.failoverNotices, noticeText],
          systemNotices: [
            ...state.systemNotices,
            {
              id: `failover-${now}-${Math.random().toString(36).slice(2, 6)}`,
              kind: 'failover',
              text: noticeText,
              at: now,
              fromModel: ev.fromModel,
              toModel: ev.toModel,
              reason: ev.reason,
            },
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
          const isTaskPrompt = /\b(create|build|write|edit|fix|run|serve|refactor|make|add|update|delete|test|install)\b/i.test(
            state.lastPrompt
          );
          const missedTools = isTaskPrompt && (ev.toolCallsCount ?? 0) === 0;
          return {
            ...state,
            messages: nextMessages,
            turnStatus: 'idle',
            streamingText: '',
            turnStartedAt: null,
            lastTurnMissedTools: missedTools,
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
