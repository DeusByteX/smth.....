import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  Copy,
  Cpu,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderOpen,
  FolderPlus,
  Globe,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { HubModelEntry } from '../../shared/modelsHub';
import type { ChatUiState } from '../state/chatReducer';
import { MarkdownText } from './MarkdownText';
import { ModelQuickSwitcher } from './ModelQuickSwitcher';
import { PreviewPanel } from './PreviewPanel';

interface ChatViewProps {
  sessionTitle: string;
  state: ChatUiState;
  workspaceName: string | null;
  hubEntries: HubModelEntry[];
  activeModelKey: string;
  recentModelKeys: string[];
  onSend: (prompt: string) => void;
  onStop: () => void;
  onRetry: () => void;
  onContinue: () => void;
  onRemoveQueued: (index: number) => void;
  onSelectModelEntry: (entry: HubModelEntry) => void;
  onOpenModelsHub: () => void;
  onOpenSettings: () => void;
  onSwitchModel: () => void;
  onResolveWorkspaceAction: (input: { turnId: string; action: 'create' | 'open' | 'cancel'; folderName?: string }) => void;
  onResolveTrustAction: (input: { turnId: string; trusted: boolean }) => void;
  onRevealFile: (filePath: string) => void;
  onStopProcess: (processId: string) => void;
  onRestartProcess: (processId: string) => void;
  onCheckUrl: (url: string) => Promise<{ ok: boolean; status?: number; elapsedMs: number; error?: string }>;
  onResolveFailover: (choice: 'stay' | 'switch-back') => void;
  onOpenExternalUrl: (url: string) => void;
  onRetryWithToolsRequired: () => void;
}

function formatMsgTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatUptime(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem}s`;
}

export function ChatView(props: ChatViewProps) {
  const [draft, setDraft] = useState('');
  const [folderNameDraft, setFolderNameDraft] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandedLogs, setExpandedLogs] = useState<Record<string, boolean>>({});
  const [copiedUrlId, setCopiedUrlId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const hasRunningProcess = props.state.processes.some((p) => p.status === 'running' || p.running);
  useEffect(() => {
    if (!hasRunningProcess) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [hasRunningProcess]);

  useEffect(() => {
    if (props.state.turnStatus !== 'thinking' || !props.state.turnStartedAt) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - props.state.turnStartedAt!) / 1000)));
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [props.state.turnStatus, props.state.turnStartedAt]);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastSubmitRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  const isRunning = props.state.turnStatus !== 'idle';

  useEffect(() => {
    if (props.state.pendingWorkspacePrompt) {
      setFolderNameDraft(props.state.pendingWorkspacePrompt.suggestedName);
    }
  }, [props.state.pendingWorkspacePrompt]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [
    props.state.messages,
    props.state.streamingText,
    props.state.turnStatus,
    props.state.error,
    props.state.pendingWorkspacePrompt,
    props.state.pendingTrustPrompt,
    props.state.filesChanged,
  ]);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && isRunning) {
        e.preventDefault();
        props.onStop();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isRunning, props]);

  const submitDraft = () => {
    const text = draft.trim();
    if (!text) return;
    const now = Date.now();
    if (lastSubmitRef.current.text === text && now - lastSubmitRef.current.at < 350) {
      return;
    }
    lastSubmitRef.current = { text, at: now };
    setDraft('');
    props.onSend(text);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitDraft();
    }
  };

  return (
    <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }}>
    <section className="chat-stage" aria-label="Chat" data-testid="chat-view" style={{ flex: 1, minWidth: 0 }}>
      {/* Chat Header */}
      <header className="chat-header">
        <div className="chat-header-left">
          <Sparkles size={15} className="accent-text" />
          <h2 className="chat-title">{props.sessionTitle || 'New Chat'}</h2>
          <span className="pill-neutral">
            <FolderOpen size={11} />
            {props.workspaceName ?? 'No project'}
          </span>
        </div>
        <div className="chat-header-right">
          <ModelQuickSwitcher
            entries={props.hubEntries}
            activeKey={props.activeModelKey}
            recentKeys={props.recentModelKeys}
            onSelect={props.onSelectModelEntry}
            onOpenHub={props.onOpenModelsHub}
            onAddProvider={props.onOpenSettings}
            variant="prompt"
            align="right"
          />
        </div>
      </header>

      {/* Messages Feed */}
      <div className="chat-scroll" data-testid="chat-messages">
        {props.state.usedSkills.length > 0 && (
          <div className="chat-using-skills" data-testid="chat-using-skill" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {props.state.usedSkills.map((sk) => (
              <button
                key={sk.name}
                type="button"
                className="pill-ok"
                onClick={props.onOpenSettings}
                title={`Skill source: ${sk.source} (${sk.dirPath})`}
                style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <Sparkles size={12} />
                <span>Using skill: {sk.name}</span>
              </button>
            ))}
          </div>
        )}
        {props.state.messages.map((msg) => {
          const isUser = msg.role === 'user';
          const isInterrupted = props.state.interruptedMessageIds.includes(msg.id);
          return (
            <article
              key={msg.id}
              className={`chat-msg ${isUser ? 'user' : 'assistant'}`}
              data-testid={`chat-msg-${msg.role}`}
            >
              <div className="chat-msg-meta">
                <span className="chat-msg-role">{isUser ? 'You' : 'Omni Agent'}</span>
                {!isUser && props.state.activeModelLabel && (
                  <span className="pill-neutral mono">{props.state.activeModelLabel}</span>
                )}
                {isInterrupted && <span className="pill-warn">interrupted</span>}
                <span className="chat-msg-time">{formatMsgTime(msg.createdAt)}</span>
              </div>
              <div className="chat-msg-body">
                {isUser ? (
                  msg.content
                ) : (
                  <MarkdownText
                    text={msg.content}
                    verifiedUrls={props.state.verifiedUrls}
                    onOpenPreview={(url) => setPreviewUrl(url)}
                    onOpenExternal={props.onOpenExternalUrl}
                  />
                )}
              </div>
            </article>
          );
        })}

        {props.state.failoverActive && (
          <div className="chat-files-summary" data-testid="chat-fallback-badge" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span className="pill-warn">Fallback active</span>
              <span className="muted" style={{ fontSize: '12px' }}>
                Using <strong className="mono">{props.state.failoverActive.toModel}</strong> (from{' '}
                <span className="mono">{props.state.failoverActive.fromModel}</span>: {props.state.failoverActive.reason})
              </span>
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => props.onResolveFailover('stay')}
              >
                Stay
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => props.onResolveFailover('switch-back')}
              >
                Switch back
              </button>
            </div>
          </div>
        )}

        {props.state.systemNotices.map((notice) => (
          <div
            key={notice.id}
            className="muted"
            data-testid={notice.kind === 'failover' ? 'chat-failover-notice' : 'chat-system-notice'}
            style={{ fontSize: '12px', padding: '4px 8px', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <AlertTriangle size={13} />
            <span className="mono">{formatMsgTime(notice.at)}</span>
            <span>{notice.text}</span>
          </div>
        ))}

        {props.state.turnStatus === 'thinking' && (
          <div className="chat-msg assistant" data-testid="chat-thinking">
            <div className="chat-msg-meta" style={{ justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span className="chat-msg-role">Omni Agent</span>
                <span className="pill-ok" data-testid="chat-waiting-timer">
                  Waiting for {props.state.activeModelLabel || 'model'}… {elapsedSec} s
                </span>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={props.onStop}
                data-testid="chat-wait-cancel-btn"
              >
                Cancel
              </button>
            </div>
            <div className="chat-msg-body muted">
              Thinking…
              {elapsedSec >= 20 && (
                <div style={{ marginTop: '6px' }} data-testid="chat-slow-hint">
                  This model can be slow;{' '}
                  <button type="button" className="btn-secondary" onClick={props.onSwitchModel}>
                    switch model
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {props.state.turnStatus === 'streaming' && (
          <article className="chat-msg assistant" data-testid="chat-streaming">
            <div className="chat-msg-meta">
              <span className="chat-msg-role">Omni Agent</span>
              {props.state.activeModelLabel && (
                <span className="pill-neutral mono">{props.state.activeModelLabel}</span>
              )}
              <span className="pill-ok">streaming</span>
            </div>
            <div className="chat-msg-body">
              <MarkdownText
                text={props.state.streamingText}
                verifiedUrls={props.state.verifiedUrls}
                onOpenPreview={(url) => setPreviewUrl(url)}
                onOpenExternal={props.onOpenExternalUrl}
              />
              <span className="stream-cursor" aria-hidden="true" />
            </div>
          </article>
        )}

        {props.state.pendingWorkspacePrompt && (
          <div className="chat-action-card" role="region" aria-label="Workspace required" data-testid="chat-workspace-prompt">
            <div className="chat-error-top">
              <FolderPlus size={16} />
              <strong>Choose a folder for this project</strong>
            </div>
            <p className="muted" style={{ margin: '4px 0 8px', fontSize: '12.5px' }}>
              Omni Agent wants to write <code>{props.state.pendingWorkspacePrompt.targetPath}</code>. Pick or create a project folder first:
            </p>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' }}>
              <input
                type="text"
                className="settings-input"
                value={folderNameDraft}
                onChange={(e) => setFolderNameDraft(e.target.value)}
                aria-label="New folder name"
                data-testid="chat-folder-name-input"
                style={{ maxWidth: '220px' }}
              />
              <span className="muted mono" style={{ fontSize: '11.5px' }}>
                in {props.state.pendingWorkspacePrompt.defaultProjectsDir}
              </span>
            </div>
            <div className="chat-error-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() =>
                  props.onResolveWorkspaceAction({
                    turnId: props.state.pendingWorkspacePrompt!.turnId,
                    action: 'create',
                    folderName: folderNameDraft.trim() || props.state.pendingWorkspacePrompt!.suggestedName,
                  })
                }
                data-testid="chat-create-folder-btn"
              >
                <FolderPlus size={13} />
                <span>Create new folder</span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  props.onResolveWorkspaceAction({
                    turnId: props.state.pendingWorkspacePrompt!.turnId,
                    action: 'open',
                  })
                }
                data-testid="chat-open-folder-btn"
              >
                <FolderOpen size={13} />
                <span>Open existing folder</span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  props.onResolveWorkspaceAction({
                    turnId: props.state.pendingWorkspacePrompt!.turnId,
                    action: 'cancel',
                  })
                }
              >
                <span>Cancel</span>
              </button>
            </div>
          </div>
        )}

        {props.state.pendingTrustPrompt && (
          <div className="chat-action-card" role="region" aria-label="Trust required" data-testid="chat-trust-prompt">
            <div className="chat-error-top">
              <ShieldAlert size={16} />
              <strong>This folder is not trusted. Trust it to let Omni Agent write files and run commands.</strong>
            </div>
            <p className="muted mono" style={{ margin: '4px 0 10px', fontSize: '12px' }}>
              {props.state.pendingTrustPrompt.workspacePath}
            </p>
            <div className="chat-error-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() =>
                  props.onResolveTrustAction({
                    turnId: props.state.pendingTrustPrompt!.turnId,
                    trusted: true,
                  })
                }
                data-testid="chat-trust-approve-btn"
              >
                <span>Trust</span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  props.onResolveTrustAction({
                    turnId: props.state.pendingTrustPrompt!.turnId,
                    trusted: false,
                  })
                }
                data-testid="chat-trust-deny-btn"
              >
                <span>Keep read-only</span>
              </button>
            </div>
          </div>
        )}

        {props.state.turnStatus === 'idle' && props.state.filesChanged.length > 0 && (
          <div className="chat-files-summary" data-testid="chat-files-changed">
            <div className="chat-error-top" style={{ marginBottom: '6px' }}>
              <FileCheck2 size={15} className="accent-text" />
              <strong>
                Files changed ({props.state.filesChanged.length})
                {props.workspaceName ? ` · ${props.workspaceName}` : ''}
              </strong>
            </div>
            <div className="chat-files-list">
              {props.state.filesChanged.map((file) => (
                <button
                  key={file.filePath}
                  type="button"
                  className="chat-file-link mono"
                  onClick={() => props.onRevealFile(file.filePath)}
                  title="Reveal in Explorer"
                >
                  <span>{file.toolName === 'edit_file' ? 'edited' : 'written'}</span>
                  <span>{file.filePath}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {props.state.processes.map((proc) => {
          const procStatus = proc.status ?? (proc.running ? 'running' : 'stopped');
          const statusCls =
            procStatus === 'running' ? 'pill-ok' : procStatus === 'failed' ? 'pill-danger' : 'pill-neutral';
          const statusLabel =
            procStatus === 'running' ? 'Running' : procStatus === 'failed' ? 'Failed' : 'Stopped';
          const showLogs = Boolean(expandedLogs[proc.processId]);
          return (
            <div key={proc.processId} className="chat-files-summary" data-testid="chat-server-card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', color: 'var(--text-primary)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <Globe size={15} className="accent-text" />
                  <span className="mono" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                    {proc.label}
                  </span>
                  <span className={statusCls} data-testid="chat-server-status">
                    {statusLabel}
                  </span>
                  {typeof proc.port === 'number' && (
                    <span className="muted mono" style={{ fontSize: '11.5px' }}>
                      port {proc.port}
                    </span>
                  )}
                  {procStatus === 'running' && typeof proc.startedAt === 'number' && (
                    <span className="muted mono" style={{ fontSize: '11.5px' }}>
                      up {formatUptime(nowMs - proc.startedAt)}
                    </span>
                  )}
                  {procStatus !== 'running' && proc.exitReason && (
                    <span className="muted" style={{ fontSize: '11.5px' }}>
                      ({proc.exitReason})
                    </span>
                  )}
                </div>
                {proc.url && (
                  <button
                    type="button"
                    className="link-btn mono"
                    data-testid="chat-server-url"
                    style={{ fontSize: '12px' }}
                    onClick={() => setPreviewUrl(proc.url!)}
                  >
                    {proc.url}
                  </button>
                )}
              </div>
              <div className="chat-error-actions" style={{ marginTop: '8px', flexWrap: 'wrap' }}>
                {proc.url && procStatus === 'running' && (
                  <>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => setPreviewUrl(proc.url!)}
                      data-testid="chat-server-preview-btn"
                    >
                      <Globe size={13} />
                      <span>Open Preview</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => props.onOpenExternalUrl(proc.url!)}
                    >
                      <ExternalLink size={13} />
                      <span>Open in Browser</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      data-testid="chat-server-copy-btn"
                      onClick={() => {
                        void navigator.clipboard.writeText(proc.url!);
                        setCopiedUrlId(proc.processId);
                        setTimeout(() => setCopiedUrlId((c) => (c === proc.processId ? null : c)), 1500);
                      }}
                    >
                      {copiedUrlId === proc.processId ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copiedUrlId === proc.processId ? 'Copied' : 'Copy URL'}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="btn-secondary"
                  data-testid="chat-server-logs-btn"
                  onClick={() =>
                    setExpandedLogs((prev) => ({ ...prev, [proc.processId]: !prev[proc.processId] }))
                  }
                >
                  <FileText size={13} />
                  <span>{showLogs ? 'Hide Logs' : 'Logs'}</span>
                </button>
                {procStatus === 'running' && (
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => props.onStopProcess(proc.processId)}
                    data-testid="chat-server-stop-btn"
                  >
                    <Square size={12} fill="currentColor" />
                    <span>Stop</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => props.onRestartProcess(proc.processId)}
                  data-testid="chat-server-restart-btn"
                >
                  <RefreshCw size={12} />
                  <span>Restart</span>
                </button>
              </div>
              {showLogs && (
                <pre
                  className="mono"
                  data-testid="chat-server-logs"
                  style={{
                    marginTop: '8px',
                    padding: '8px',
                    borderRadius: '6px',
                    background: 'var(--bg-elevated, rgba(0,0,0,0.25))',
                    fontSize: '11.5px',
                    maxHeight: '140px',
                    overflow: 'auto',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {proc.logTail?.trim() || 'No log output yet.'}
                </pre>
              )}
            </div>
          );
        })}

        {props.state.turnStatus === 'idle' && !props.state.error && props.state.lastTurnMissedTools && (
          <div
            className="chat-action-card"
            data-testid="chat-no-tools-hint"
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px' }}
          >
            <span className="muted" style={{ fontSize: '12.5px' }}>
              This model didn&apos;t use tools.
            </span>
            <button
              type="button"
              className="btn-secondary"
              onClick={props.onRetryWithToolsRequired}
              data-testid="chat-retry-tools-btn"
            >
              Retry with tools required
            </button>
          </div>
        )}

        {props.state.error && (
          <div className="chat-error-card" role="alert" data-testid="chat-error-card">
            <div className="chat-error-top">
              <AlertTriangle size={15} />
              <strong>{props.state.error.message}</strong>
            </div>
            {props.state.error.suggestion && (
              <div className="muted" style={{ fontSize: '12.5px' }}>
                {props.state.error.suggestion}
              </div>
            )}
            {props.state.error.detailsText && (
              <details data-testid="chat-error-details" style={{ marginTop: '4px', fontSize: '12px' }}>
                <summary style={{ cursor: 'pointer' }}>Details</summary>
                <pre className="mono" style={{ whiteSpace: 'pre-wrap', marginTop: '6px', opacity: 0.9 }}>
                  {props.state.error.detailsText}
                </pre>
              </details>
            )}
            <div className="chat-error-actions">
              {props.state.error.canContinue && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={props.onContinue}
                  data-testid="chat-continue-btn"
                >
                  Continue
                </button>
              )}
              <button
                type="button"
                className="btn-secondary"
                onClick={props.onRetry}
                data-testid="chat-retry-btn"
              >
                <RotateCcw size={13} />
                <span>Retry</span>
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={props.onSwitchModel}
                data-testid="chat-switch-model-btn"
              >
                <Cpu size={13} />
                <span>Switch model</span>
              </button>
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Queued Prompts Banner */}
      {props.state.queuedPrompts.length > 0 && (
        <div className="queued-strip" data-testid="chat-queued-list">
          {props.state.queuedPrompts.map((q, idx) => (
            <span key={`${idx}-${q.slice(0, 12)}`} className="queued-chip">
              <span className="pill-neutral">queued</span>
              <span className="queued-text">{q}</span>
              <button
                type="button"
                className="icon-btn"
                aria-label="Remove queued message"
                onClick={() => props.onRemoveQueued(idx)}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Bottom Input Bar */}
      <div className="chat-composer-wrap">
        <div className="chat-composer-card">
          <textarea
            ref={inputRef}
            className="chat-input"
            placeholder={
              isRunning
                ? 'Type a follow-up to queue it, or press Esc to stop…'
                : 'Message Omni Agent… (Enter to send, Shift+Enter for newline)'
            }
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            data-testid="chat-input"
          />

          <div className="chat-composer-footer">
            <span className="muted" style={{ fontSize: '11.5px' }}>
              {props.workspaceName ? `Project: ${props.workspaceName}` : 'No project'} ·{' '}
              {isRunning ? 'Running (Esc to interrupt)' : 'Ready'}
            </span>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              {isRunning && (
                <button
                  type="button"
                  className="btn-danger"
                  onClick={props.onStop}
                  data-testid="chat-stop-btn"
                >
                  <Square size={12} fill="currentColor" />
                  <span>Stop</span>
                </button>
              )}
              <button
                type="button"
                className="send-btn"
                disabled={!draft.trim()}
                onClick={submitDraft}
                aria-label={isRunning ? 'Queue message' : 'Send message'}
                data-testid="chat-send-btn"
              >
                <ArrowUp size={16} strokeWidth={2.4} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
    {previewUrl && (
      <PreviewPanel
        url={previewUrl}
        onOpenExternal={props.onOpenExternalUrl}
        onClose={() => setPreviewUrl(null)}
      />
    )}
    </div>
  );
}
