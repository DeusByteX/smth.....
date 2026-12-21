import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { SessionSummary, WorkspaceInfo } from '@omni/engine';
import type {
  AttachmentInfo,
  EffectsMode,
  GitBranchesResult,
  ProjectInfo,
  ProviderRecord,
  ProviderSavePayload,
  SystemInfo,
} from '../shared/desktopTypes';
import { buildHubEntries, makeModelKey, type HubModelEntry } from '../shared/modelsHub';
import { getDefaultSettings, type SettingCategory } from '../shared/settingsSchema';
import type { SettingsScope, SettingsSnapshot } from '../main/settingsManager';
import { ChatView } from './components/ChatView';
import { EditorView } from './components/EditorView';
import { HomeView } from './components/HomeView';
import { LeftSidebar, type ActiveRoute } from './components/LeftSidebar';
import { ModelsHubView } from './components/ModelsHubView';
import { ProjectsView } from './components/ProjectsView';
import { SettingsView } from './components/SettingsView';
import { TopBar } from './components/TopBar';
import { chatReducer, createInitialChatState } from './state/chatReducer';

const EMPTY_SNAPSHOT: SettingsSnapshot = {
  defaults: getDefaultSettings(),
  user: {},
  project: {},
  effective: getDefaultSettings(),
  userFilePath: '',
  projectFilePath: null,
};

const DEFAULT_SYS_INFO: SystemInfo = {
  appVersion: '0.1.0',
  electronVersion: '',
  nodeVersion: '',
  platform: '',
  arch: '',
  safeStorageAvailable: true,
};

function basename(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

export function App() {
  const [route, setRoute] = useState<ActiveRoute>('home');
  const [systemInfo, setSystemInfo] = useState<SystemInfo>(DEFAULT_SYS_INFO);
  const [snapshot, setSnapshot] = useState<SettingsSnapshot>(EMPTY_SNAPSHOT);
  const [maximized, setMaximized] = useState(false);

  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [gitInfo, setGitInfo] = useState<GitBranchesResult | null>(null);
  const [gitError, setGitError] = useState<string | null>(null);

  const [providers, setProviders] = useState<ProviderRecord[]>([]);
  const [defaultProviderId, setDefaultProviderId] = useState('');
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState('');
  const [chatState, dispatchChat] = useReducer(chatReducer, undefined, () => createInitialChatState(''));

  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<AttachmentInfo[]>([]);
  const [switcherOpenExternal, setSwitcherOpenExternal] = useState(false);
  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('omni.models.favorites');
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  });
  const [recentModelKeys, setRecentModelKeys] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('omni.models.recent');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const chordRef = useRef(false);

  const eff = snapshot.effective;
  const effectsMode = (eff['appearance.effectsMode'] === 'calm' ? 'calm' : 'full') as EffectsMode;
  const theme = String(eff['appearance.theme'] ?? 'emerald-dark');
  const accentColor = String(eff['appearance.accentColor'] ?? '#10b981');
  const uiFontSize = Number(eff['appearance.uiFontSize'] ?? 13);
  const uiDensity = String(eff['appearance.uiDensity'] ?? 'comfortable');
  const reducedMotion = String(eff['appearance.reducedMotion'] ?? 'system');
  const profileName = String(eff['general.profileName'] ?? '');

  // Live-apply appearance settings to document root
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-effects', effectsMode);
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-density', uiDensity);
    root.setAttribute('data-reduced-motion', reducedMotion);
    root.style.setProperty('--accent', accentColor);
    root.style.setProperty('--font-size-ui', `${uiFontSize}px`);
  }, [effectsMode, theme, accentColor, uiFontSize, uiDensity, reducedMotion]);

  const refreshGit = useCallback(async (rootPath: string | null) => {
    if (!rootPath) {
      setGitInfo(null);
      return;
    }
    const info = await window.omni.git.getBranches(rootPath);
    setGitInfo(info);
  }, []);

  const refreshSessions = useCallback(async (rootPath?: string) => {
    const list = await window.omni.chat.listSessions(rootPath);
    setSessions(list);
    return list;
  }, []);

  const refreshProjects = useCallback(async () => {
    const list = await window.omni.projects.list();
    setProjects(list);
    return list;
  }, []);

  const refreshProviders = useCallback(async () => {
    const [list, defId] = await Promise.all([
      window.omni.providers.list(),
      window.omni.providers.getDefaultId(),
    ]);
    setProviders(list);
    setDefaultProviderId(defId);
  }, []);

  useEffect(() => {
    let disposed = false;
    void (async () => {
      const [sys, snap, isMax, ws, projList, provList, defId, sessList] = await Promise.all([
        window.omni.app.getSystemInfo(),
        window.omni.settings.getState(),
        window.omni.window.isMaximized(),
        window.omni.workspace.getCurrent(),
        window.omni.projects.list(),
        window.omni.providers.list(),
        window.omni.providers.getDefaultId(),
        window.omni.chat.listSessions(),
      ]);
      if (disposed) return;
      setSystemInfo(sys);
      setSnapshot(snap);
      setMaximized(isMax);
      setWorkspace(ws);
      setProjects(projList);
      setProviders(provList);
      setDefaultProviderId(defId);
      setSessions(sessList);
      if (ws?.rootPath) {
        const g = await window.omni.git.getBranches(ws.rootPath);
        if (!disposed) setGitInfo(g);
      }
    })();

    const unsubMax = window.omni.window.onMaximizedChange((m) => setMaximized(m));
    const unsubSettings = window.omni.settings.onChanged((next) => setSnapshot(next));
    const onProvidersChanged = () => {
      void refreshProviders();
    };
    window.addEventListener('omni:providers-changed', onProvidersChanged);
    return () => {
      disposed = true;
      unsubMax();
      unsubSettings();
      window.removeEventListener('omni:providers-changed', onProvidersChanged);
    };
  }, [refreshProviders]);

  const handleNewChat = useCallback(async () => {
    const created = await window.omni.chat.createSession('New Chat');
    setActiveSessionId(created.id);
    setPrompt('');
    setAttachments([]);
    setRoute('home');
    await refreshSessions(workspace?.rootPath);
  }, [refreshSessions, workspace?.rootPath]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void handleNewChat();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        chordRef.current = true;
        setTimeout(() => {
          chordRef.current = false;
        }, 1200);
        return;
      }
      if (chordRef.current && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        chordRef.current = false;
        setSwitcherOpenExternal(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleNewChat]);

  const handleSetSetting = async (scope: SettingsScope, key: string, value: unknown) => {
    const next = await window.omni.settings.setValue(scope, key, value);
    setSnapshot(next);
    if (key === 'general.recentProjectsLimit') {
      await refreshProjects();
    }
  };

  const handleResetSection = async (scope: SettingsScope, category: SettingCategory) => {
    const next = await window.omni.settings.resetSection(scope, category);
    setSnapshot(next);
  };

  useEffect(() => {
    if (route === 'projects') {
      void refreshProjects();
    }
  }, [route, refreshProjects]);

  const handleOpenProject = async () => {
    const ws = await window.omni.workspace.openDialog();
    if (!ws) return;
    setWorkspace(ws);
    setGitError(null);
    const [nextSnap] = await Promise.all([
      window.omni.settings.getState(),
      refreshProjects(),
      refreshGit(ws.rootPath),
      refreshSessions(ws.rootPath),
    ]);
    setSnapshot(nextSnap);
  };

  const handleSelectProject = async (rootPath: string) => {
    const ws = await window.omni.projects.select(rootPath);
    setWorkspace(ws);
    setGitError(null);
    const [nextSnap] = await Promise.all([
      window.omni.settings.getState(),
      refreshProjects(),
      refreshGit(ws.rootPath),
      refreshSessions(ws.rootPath),
    ]);
    setSnapshot(nextSnap);
  };

  const handleRemoveProject = async (rootPath: string) => {
    await window.omni.projects.remove(rootPath);
    const updated = await refreshProjects();
    if (workspace?.rootPath === rootPath) {
      const fallback = updated[0]
        ? { rootPath: updated[0].rootPath, trusted: updated[0].trusted }
        : null;
      setWorkspace(fallback);
      const [nextSnap] = await Promise.all([
        window.omni.settings.getState(),
        refreshGit(fallback?.rootPath ?? null),
        refreshSessions(fallback?.rootPath),
      ]);
      setSnapshot(nextSnap);
    }
  };

  const handleTrustProject = async (rootPath: string) => {
    const updated = await window.omni.workspace.trust(rootPath);
    if (workspace?.rootPath === rootPath) setWorkspace(updated);
    await refreshProjects();
  };

  const handleSwitchBranch = async (branch: string) => {
    if (!workspace?.rootPath) return;
    setGitError(null);
    const res = await window.omni.git.switchBranch(workspace.rootPath, branch);
    if (!res.ok) {
      setGitError(res.error ?? 'Failed to switch branch.');
      return;
    }
    await Promise.all([refreshGit(workspace.rootPath), refreshProjects()]);
  };

  const handleSaveProvider = async (input: ProviderSavePayload) => {
    const saved = await window.omni.providers.save(input);
    await refreshProviders();
    return saved;
  };

  const handleSetProviderEnabled = async (id: string, enabled: boolean) => {
    await window.omni.providers.setEnabled(id, enabled);
    await refreshProviders();
  };

  const handleDuplicateProvider = async (id: string) => {
    await window.omni.providers.duplicate(id);
    await refreshProviders();
  };

  const handleReorderProvider = async (id: string, direction: 'up' | 'down') => {
    const updated = await window.omni.providers.reorder(id, direction);
    setProviders(updated);
  };

  const handleDeleteProvider = async (id: string) => {
    await window.omni.providers.delete(id);
    await refreshProviders();
  };

  const handleSetDefaultProvider = async (id: string) => {
    const defId = await window.omni.providers.setDefaultId(id);
    setDefaultProviderId(defId);
  };

  const handleTestProvider = async (input: {
    baseUrl: string;
    model: string;
    kind: ProviderRecord['kind'];
    apiKey?: string;
    providerId?: string;
    orgId?: string;
    customHeaders?: Record<string, string>;
  }) => {
    const res = await window.omni.providers.test(input);
    await refreshProviders();
    return res;
  };

  const handleFetchModels = async (input: {
    baseUrl: string;
    kind: ProviderRecord['kind'];
    apiKey?: string;
    providerId?: string;
    orgId?: string;
    customHeaders?: Record<string, string>;
  }) => {
    const res = await window.omni.providers.fetchModels(input);
    await refreshProviders();
    return res;
  };

  const handleAttachFiles = async () => {
    const picked = await window.omni.files.pickAttachments();
    if (picked.length === 0) return;
    setAttachments((prev) => {
      const seen = new Set(prev.map((a) => a.path));
      return [...prev, ...picked.filter((p) => !seen.has(p.path))];
    });
  };

  const homeSubmittingRef = useRef(false);

  const handleSubmitPrompt = async () => {
    const text = prompt.trim();
    if (!text || homeSubmittingRef.current) return;
    homeSubmittingRef.current = true;
    setPrompt('');
    setAttachments([]);
    try {
      const enabled = providers.filter((p) => p.enabled);
      const targetProvider =
        enabled.find((p) => p.id === defaultProviderId) ?? enabled[0] ?? null;

      const title = text.split(/\s+/).slice(0, 6).join(' ').slice(0, 48) || 'New Chat';
      const created = await window.omni.chat.createSession(title);
      setActiveSessionId(created.id);
      dispatchChat({ type: 'loadSession', sessionId: created.id, messages: [] });
      setRoute('chat');
      await refreshSessions(workspace?.rootPath);

      if (!targetProvider) {
        dispatchChat({
          type: 'sendFailure',
          prompt: text,
          message: 'No model configured. Choose a provider in Models or Settings.',
        });
        return;
      }

      const clientMessageId = crypto.randomUUID();
      dispatchChat({
        type: 'startSend',
        prompt: text,
        modelLabel: targetProvider.model,
        clientMessageId,
      });
      try {
        await window.omni.chat.runTurn({
          sessionId: created.id,
          prompt: text,
          providerId: targetProvider.id,
          clientMessageId,
        });
      } catch (err) {
        dispatchChat({
          type: 'sendFailure',
          prompt: text,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      homeSubmittingRef.current = false;
    }
  };

  const dispatchChatTurn = useCallback(
    async (
      sessionId: string,
      text: string,
      opts?: { clientMessageId?: string; isRetry?: boolean; toolChoice?: 'auto' | 'required' }
    ) => {
      const enabled = providers.filter((p) => p.enabled);
      const targetProvider =
        enabled.find((p) => p.id === defaultProviderId) ?? enabled[0] ?? null;
      if (!targetProvider) {
        dispatchChat({
          type: 'sendFailure',
          prompt: text,
          message: 'No model configured. Choose a provider in Models or Settings.',
        });
        return;
      }
      const clientMessageId = opts?.clientMessageId || crypto.randomUUID();
      dispatchChat({
        type: 'startSend',
        prompt: text,
        modelLabel: targetProvider.model,
        clientMessageId,
        isRetry: opts?.isRetry,
      });
      try {
        await window.omni.chat.runTurn({
          sessionId,
          prompt: text,
          providerId: targetProvider.id,
          clientMessageId,
          isRetry: opts?.isRetry,
          toolChoice: opts?.toolChoice,
        });
      } catch (err) {
        dispatchChat({
          type: 'sendFailure',
          prompt: text,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [providers, defaultProviderId]
  );

  const handleChatSend = (text: string) => {
    const clean = text.trim();
    if (!clean || !activeSessionId) return;
    if (chatState.turnStatus !== 'idle') {
      dispatchChat({ type: 'enqueuePrompt', prompt: clean });
      return;
    }
    void dispatchChatTurn(activeSessionId, clean);
  };

  const handleSelectRecentSession = async (sessionId: string) => {
    setActiveSessionId(sessionId);
    const msgs = await window.omni.chat.getMessages(sessionId);
    dispatchChat({ type: 'loadSession', sessionId, messages: msgs });
    setRoute('chat');
  };

  useEffect(() => {
    const unsub = window.omni.chat.onEvent((event) => {
      dispatchChat({ type: 'engineEvent', event });
      if (event.type === 'action:resolved') {
        void window.omni.workspace.getCurrent().then((ws) => {
          setWorkspace(ws);
          if (ws?.rootPath) {
            void refreshProjects();
            void refreshGit(ws.rootPath);
            void refreshSessions(ws.rootPath);
          }
        });
      }
    });
    return () => unsub();
  }, [refreshProjects, refreshGit, refreshSessions]);

  // Automatically drain queued messages once the current turn becomes idle without errors
  useEffect(() => {
    if (
      chatState.turnStatus === 'idle' &&
      !chatState.error &&
      chatState.queuedPrompts.length > 0 &&
      activeSessionId
    ) {
      const next = chatState.queuedPrompts[0];
      dispatchChat({ type: 'shiftQueue' });
      void dispatchChatTurn(activeSessionId, next);
    }
  }, [chatState.turnStatus, chatState.error, chatState.queuedPrompts, activeSessionId, dispatchChatTurn]);

  // Last-resort dead-IPC watchdog (300s) — engine phase timeouts handle normal stalls with full lifecycle metrics
  useEffect(() => {
    if (chatState.turnStatus === 'idle') return;
    const timer = setInterval(() => {
      if (chatState.lastEventAt && Date.now() - chatState.lastEventAt > 300_000) {
        void window.omni.chat.cancel();
        dispatchChat({ type: 'watchdogTimeout', modelLabel: chatState.activeModelLabel });
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [chatState.turnStatus, chatState.lastEventAt, chatState.activeModelLabel]);

  const handleRenameSession = async (id: string, title: string) => {
    await window.omni.chat.renameSession(id, title);
    await refreshSessions(workspace?.rootPath);
  };

  const handleDeleteSession = async (id: string) => {
    await window.omni.chat.deleteSession(id);
    if (activeSessionId === id) setActiveSessionId('');
    await refreshSessions(workspace?.rootPath);
  };

  const enabledProviders = providers.filter((p) => p.enabled);
  const selectedProvider =
    enabledProviders.find((p) => p.id === defaultProviderId) ?? enabledProviders[0] ?? null;

  const hubEntries = useMemo(
    () => buildHubEntries(providers, favorites, defaultProviderId),
    [providers, favorites, defaultProviderId]
  );

  const activeFailoverEntry = useMemo(() => {
    if (!chatState.failoverActive?.toModel) return null;
    return (
      hubEntries.find(
        (e) =>
          e.id === chatState.failoverActive!.toModel ||
          e.displayName === chatState.failoverActive!.toModel
      ) ?? null
    );
  }, [chatState.failoverActive, hubEntries]);

  const activeModelKey = activeFailoverEntry
    ? activeFailoverEntry.key
    : selectedProvider
      ? makeModelKey(selectedProvider.id, selectedProvider.model)
      : '';

  const handleToggleFavorite = (key: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      localStorage.setItem('omni.models.favorites', JSON.stringify(Array.from(next)));
      return next;
    });
  };

  const handleSelectModelEntry = async (entry: HubModelEntry) => {
    const prov = providers.find((p) => p.id === entry.providerId);
    if (!prov) return;
    await window.omni.providers.save({
      id: prov.id,
      name: prov.name,
      kind: prov.kind,
      baseUrl: prov.baseUrl,
      model: entry.id,
      orgId: prov.orgId,
      customHeaders: prov.customHeaders,
      models: prov.models,
    });
    await handleSetDefaultProvider(prov.id);
    await refreshProviders();
    setRecentModelKeys((prev) => {
      const next = [entry.key, ...prev.filter((k) => k !== entry.key)].slice(0, 10);
      localStorage.setItem('omni.models.recent', JSON.stringify(next));
      return next;
    });
  };

  const runtimeHealthy = enabledProviders.length > 0 && systemInfo.safeStorageAvailable;
  const runtimeLabel = selectedProvider
    ? `Ready · ${selectedProvider.name}`
    : 'Add a model in Settings';
  const runtimeSub = workspace
    ? `${basename(workspace.rootPath)}${workspace.trusted ? ' · trusted' : ' · untrusted'}`
    : 'No project open';

  return (
    <div className="app-shell">
      <TopBar
        projects={projects}
        activeProjectPath={workspace?.rootPath ?? null}
        activeProjectName={workspace ? basename(workspace.rootPath) : null}
        gitInfo={gitInfo}
        gitError={gitError}
        onDismissGitError={() => setGitError(null)}
        hubEntries={hubEntries}
        activeModelKey={activeModelKey}
        recentModelKeys={recentModelKeys}
        switcherOpenExternal={switcherOpenExternal}
        agentStatusText={
          chatState.turnStatus === 'thinking'
            ? 'Omni Agent · Thinking'
            : chatState.turnStatus === 'streaming'
              ? 'Omni Agent · Streaming'
              : 'Omni Agent · Ready'
        }
        agentBusy={chatState.turnStatus !== 'idle'}
        onSwitcherExternalClose={() => setSwitcherOpenExternal(false)}
        onSelectModelEntry={(entry) => void handleSelectModelEntry(entry)}
        onOpenModelsHub={() => setRoute('models')}
        effectsMode={effectsMode}
        maximized={maximized}
        onSelectProject={(rootPath) => void handleSelectProject(rootPath)}
        onOpenProject={() => void handleOpenProject()}
        onRemoveProject={(rootPath) => void handleRemoveProject(rootPath)}
        onSwitchBranch={(branch) => void handleSwitchBranch(branch)}
        onOpenSettings={() => setRoute('settings')}
        onEffectsChange={(mode) => void handleSetSetting('user', 'appearance.effectsMode', mode)}
        onMinimize={() => void window.omni.window.minimize()}
        onMaximize={() => void window.omni.window.maximize()}
        onClose={() => void window.omni.window.close()}
      />

      <main className="workbench">
        <LeftSidebar
          route={route}
          onNavigate={setRoute}
          sessions={sessions}
          activeSessionId={activeSessionId}
          onNewChat={() => void handleNewChat()}
          onSelectSession={(id) => void handleSelectRecentSession(id)}
          onRenameSession={(id, title) => void handleRenameSession(id, title)}
          onDeleteSession={(id) => void handleDeleteSession(id)}
          runtimeLabel={runtimeLabel}
          runtimeSub={runtimeSub}
          runtimeHealthy={runtimeHealthy}
        />

        {route === 'chat' && (
          <ChatView
            sessionTitle={sessions.find((s) => s.id === activeSessionId)?.title ?? 'New Chat'}
            state={chatState}
            workspaceName={workspace ? basename(workspace.rootPath) : null}
            hubEntries={hubEntries}
            activeModelKey={activeModelKey}
            recentModelKeys={recentModelKeys}
            onSend={handleChatSend}
            onStop={() => void window.omni.chat.cancel()}
            onRetry={() => {
              if (chatState.error?.lastPrompt && activeSessionId) {
                void dispatchChatTurn(activeSessionId, chatState.error.lastPrompt, {
                  clientMessageId: chatState.error.lastClientMessageId || chatState.lastClientMessageId,
                  isRetry: true,
                });
              }
            }}
            onContinue={() => {
              if (activeSessionId) {
                void dispatchChatTurn(activeSessionId, 'Continue from where you left off.');
              }
            }}
            onRemoveQueued={(idx) => dispatchChat({ type: 'removeQueuedPrompt', index: idx })}
            onSelectModelEntry={(entry) => void handleSelectModelEntry(entry)}
            onOpenModelsHub={() => setRoute('models')}
            onOpenSettings={() => setRoute('settings')}
            onSwitchModel={() => setSwitcherOpenExternal(true)}
            onResolveWorkspaceAction={(input) => void window.omni.chat.resolveWorkspaceAction(input)}
            onResolveTrustAction={(input) => void window.omni.chat.resolveTrustAction(input)}
            onRevealFile={(filePath) => void window.omni.files.revealInFolder(filePath)}
            onStopProcess={(processId) => void window.omni.processes.stop(processId)}
            onRestartProcess={(processId) => {
              void window.omni.processes.restart(processId).then(async () => {
                const list = await window.omni.processes.list();
                dispatchChat({ type: 'syncProcesses', processes: list });
              });
            }}
            onCheckUrl={(url) => window.omni.processes.checkUrl(url)}
            onResolveFailover={(choice) => {
              if (choice === 'stay' && activeFailoverEntry) {
                void handleSelectModelEntry(activeFailoverEntry);
              }
              dispatchChat({ type: 'resolveFailover', choice });
            }}
            onOpenExternalUrl={(url) => void window.omni.processes.openExternal(url)}
            onRetryWithToolsRequired={() => {
              if (chatState.lastPrompt && activeSessionId) {
                void dispatchChatTurn(activeSessionId, chatState.lastPrompt, {
                  clientMessageId: chatState.lastClientMessageId,
                  isRetry: true,
                  toolChoice: 'required',
                });
              }
            }}
          />
        )}

        {route === 'editor' && (
          <EditorView
            workspaceRoot={workspace?.rootPath ?? null}
            filesChanged={chatState.filesChanged}
            onOpenProject={() => void handleOpenProject()}
          />
        )}

        {route === 'home' && (
          <HomeView
            profileName={profileName}
            workspace={workspace}
            hubEntries={hubEntries}
            activeModelKey={activeModelKey}
            recentModelKeys={recentModelKeys}
            prompt={prompt}
            attachments={attachments}
            onPromptChange={setPrompt}
            onAttachFiles={() => void handleAttachFiles()}
            onRemoveAttachment={(filePath) =>
              setAttachments((prev) => prev.filter((a) => a.path !== filePath))
            }
            onOpenProject={() => void handleOpenProject()}
            onTrustWorkspace={() => {
              if (workspace) void handleTrustProject(workspace.rootPath);
            }}
            onSelectModelEntry={(entry) => void handleSelectModelEntry(entry)}
            onOpenModelsHub={() => setRoute('models')}
            onOpenSettings={() => setRoute('settings')}
            onSubmit={() => void handleSubmitPrompt()}
          />
        )}

        {route === 'models' && (
          <ModelsHubView
            providers={providers}
            entries={hubEntries}
            activeKey={activeModelKey}
            onSelectModel={(entry) => void handleSelectModelEntry(entry)}
            onToggleFavorite={handleToggleFavorite}
            onAddProvider={() => setRoute('settings')}
            onSyncProvider={async (prov) => {
              await window.omni.providers.fetchModels({
                baseUrl: prov.baseUrl,
                kind: prov.kind,
                providerId: prov.id,
                orgId: prov.orgId,
                customHeaders: prov.customHeaders,
              });
              await refreshProviders();
            }}
            onTestModel={(entry) => {
              const prov = providers.find((p) => p.id === entry.providerId);
              return window.omni.providers.test({
                baseUrl: prov?.baseUrl ?? '',
                model: entry.id,
                kind: entry.providerKind,
                providerId: entry.providerId,
              });
            }}
          />
        )}

        {route === 'projects' && (
          <ProjectsView
            projects={projects}
            activeProjectPath={workspace?.rootPath ?? null}
            onOpenProject={() => void handleOpenProject()}
            onSelectProject={(rootPath) => {
              void handleSelectProject(rootPath);
              setRoute('home');
            }}
            onTrustProject={(rootPath) => void handleTrustProject(rootPath)}
            onRemoveProject={(rootPath) => void handleRemoveProject(rootPath)}
          />
        )}

        {route === 'settings' && (
          <SettingsView
            snapshot={snapshot}
            hasProject={Boolean(workspace?.rootPath)}
            systemInfo={systemInfo}
            providers={providers}
            defaultProviderId={defaultProviderId}
            onSetValue={handleSetSetting}
            onResetSection={handleResetSection}
            onExport={() => window.omni.settings.exportJson()}
            onImport={async (raw) => {
              const res = await window.omni.settings.importJson(raw);
              setSnapshot(res.snapshot);
              return { skipped: res.skipped };
            }}
            onOpenSettingsFile={() => window.omni.settings.openFile()}
            onSetDefaultProvider={handleSetDefaultProvider}
            onSaveProvider={handleSaveProvider}
            onSetProviderEnabled={handleSetProviderEnabled}
            onDuplicateProvider={handleDuplicateProvider}
            onReorderProvider={handleReorderProvider}
            onDeleteProvider={handleDeleteProvider}
            onTestProvider={handleTestProvider}
            onFetchModels={handleFetchModels}
          />
        )}
      </main>
    </div>
  );
}
