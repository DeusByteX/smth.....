import { contextBridge, ipcRenderer } from 'electron';
import type { EngineEvent, OmniApi, SessionSummary, WorkspaceInfo } from '@omni/engine';
import type {
  AttachmentInfo,
  FetchedModelItem,
  GitBranchesResult,
  GitSwitchResult,
  ProjectInfo,
  ProviderRecord,
  ProviderSavePayload,
  ProviderTestResult,
  SystemInfo,
  VerifyAccessProgress,
  VerifyAccessResult,
} from '../shared/desktopTypes';
import type { SettingCategory } from '../shared/settingsSchema';
import type { RegistryPreset } from '../shared/registrySchema';
import type { AutoDetectResult, ParsedSnippet } from '../main/autoDetect';
import type { DoctorReport } from '../main/doctor';
import type { ActiveProcessInfo } from '../main/processManager';
import type { SettingsScope, SettingsSnapshot } from '../main/settingsManager';
import type { SkillsSnapshot } from '../main/skillsManager';

export type { EffectsMode } from '../shared/desktopTypes';

export interface DesktopOmniApi extends Omit<OmniApi, 'providers'> {
  app: {
    getInfo: () => Promise<{ version: string; safeStorageAvailable: boolean }>;
    getSystemInfo: () => Promise<SystemInfo>;
  };
  doctor: {
    run: () => Promise<DoctorReport>;
  };
  settings: {
    getState: () => Promise<SettingsSnapshot>;
    setValue: (scope: SettingsScope, key: string, value: unknown) => Promise<SettingsSnapshot>;
    resetSection: (scope: SettingsScope, category: SettingCategory) => Promise<SettingsSnapshot>;
    exportJson: () => Promise<string>;
    importJson: (rawText: string) => Promise<{ snapshot: SettingsSnapshot; skipped: string[] }>;
    openFile: () => Promise<void>;
    onChanged: (listener: (snapshot: SettingsSnapshot) => void) => () => void;
  };
  registry: {
    list: () => Promise<RegistryPreset[]>;
    importPresets: (rawText: string) => Promise<{ added: number; registry: RegistryPreset[] }>;
    checkUrls: () => Promise<Array<{ id: string; name: string; baseUrl: string; ok: boolean; message: string }>>;
  };
  providers: {
    list: () => Promise<ProviderRecord[]>;
    checkDuplicate: (input: { baseUrl: string; apiKey?: string; excludeId?: string }) => Promise<{ id: string; name: string } | null>;
    cleanupDuplicates: () => Promise<{ removed: number; remaining: number }>;
    parseSnippet: (rawText: string) => Promise<ParsedSnippet>;
    autoDetect: (input: {
      baseUrl: string;
      apiKey?: string;
      extraHeaders?: Record<string, string>;
    }) => Promise<AutoDetectResult>;
    getDefaultId: () => Promise<string>;
    setDefaultId: (id: string) => Promise<string>;
    save: (input: ProviderSavePayload) => Promise<ProviderRecord>;
    setEnabled: (id: string, enabled: boolean) => Promise<ProviderRecord | null>;
    duplicate: (id: string) => Promise<ProviderRecord | null>;
    reorder: (id: string, direction: 'up' | 'down') => Promise<ProviderRecord[]>;
    delete: (id: string) => Promise<void>;
    test: (input: {
      baseUrl: string;
      model: string;
      kind: ProviderRecord['kind'];
      apiKey?: string;
      providerId?: string;
      orgId?: string;
      customHeaders?: Record<string, string>;
      chatTimeoutMs?: number;
    }) => Promise<ProviderTestResult>;
    verifyAccess: (input: {
      baseUrl: string;
      kind: ProviderRecord['kind'];
      apiKey?: string;
      providerId?: string;
      orgId?: string;
      customHeaders?: Record<string, string>;
      models: string[];
      cap?: number;
      chatTimeoutMs?: number;
    }) => Promise<VerifyAccessResult>;
    cancelVerify: () => Promise<void>;
    onVerifyProgress: (listener: (progress: VerifyAccessProgress) => void) => () => void;
    fetchModels: (input: {
      baseUrl: string;
      kind: ProviderRecord['kind'];
      apiKey?: string;
      providerId?: string;
      orgId?: string;
      customHeaders?: Record<string, string>;
    }) => Promise<{ ok: boolean; models: string[]; items: FetchedModelItem[]; error?: string }>;
  };
  projects: {
    list: () => Promise<ProjectInfo[]>;
    select: (rootPath: string) => Promise<WorkspaceInfo>;
    remove: (rootPath: string) => Promise<void>;
  };
  git: {
    getBranches: (rootPath: string) => Promise<GitBranchesResult>;
    switchBranch: (rootPath: string, branch: string) => Promise<GitSwitchResult>;
  };
  files: {
    pickAttachments: () => Promise<AttachmentInfo[]>;
    revealInFolder: (filePath: string) => Promise<void>;
  };
  workspace: OmniApi['workspace'] & {
    untrust: (rootPath: string) => Promise<WorkspaceInfo>;
    listTree: (relPath?: string) => Promise<Array<{ name: string; relativePath: string; isDirectory: boolean }>>;
    readFile: (relPath: string) => Promise<{ relativePath: string; content: string }>;
    writeFile: (input: { relativePath: string; content: string }) => Promise<{ ok: boolean }>;
    searchFiles: (query: string) => Promise<Array<{ file: string; line: number; text: string }>>;
  };
  tests: {
    run: () => Promise<{ ok: boolean; command: string; output: string; durationMs: number }>;
  };
  terminal: {
    create: () => Promise<{ id: string; cwd: string }>;
    write: (id: string, data: string) => Promise<boolean>;
    kill: (id: string) => Promise<boolean>;
    onData: (listener: (ev: { id: string; chunk: string }) => void) => () => void;
    onExit: (listener: (ev: { id: string; code: number | null }) => void) => () => void;
  };
  processes: {
    list: () => Promise<ActiveProcessInfo[]>;
    stop: (processId: string) => Promise<boolean>;
    restart: (processId: string) => Promise<ActiveProcessInfo | null>;
    checkUrl: (url: string) => Promise<{ ok: boolean; status?: number; elapsedMs: number; error?: string }>;
    openExternal: (url: string) => Promise<void>;
  };
  skills: {
    list: () => Promise<SkillsSnapshot>;
    reload: () => Promise<SkillsSnapshot>;
    trustAndEnable: (input: { dirPath: string; name?: string }) => Promise<SkillsSnapshot>;
    setEnabled: (input: { name: string; enabled: boolean }) => Promise<SkillsSnapshot>;
    importSkill: (source: string) => Promise<{
      snapshot: SkillsSnapshot;
      skillName: string;
      destDir: string;
      compatibility: unknown;
      securityFlags: unknown[];
    }>;
    createSkill: (input: { rawMarkdown: string; target?: 'user' | 'project' }) => Promise<SkillsSnapshot>;
    duplicateSkill: (input: { sourceName: string; newName: string }) => Promise<SkillsSnapshot>;
    deleteSkill: (dirPath: string) => Promise<SkillsSnapshot>;
    exportZip: (dirPath: string) => Promise<string | null>;
    onChanged: (listener: (snapshot: SkillsSnapshot) => void) => () => void;
  };
  chat: {
    listSessions: (workspacePath?: string) => Promise<SessionSummary[]>;
    getMessages: (sessionId: string) => ReturnType<OmniApi['chat']['getMessages']>;
    createSession: (title?: string) => Promise<SessionSummary>;
    renameSession: (id: string, title: string) => Promise<SessionSummary | null>;
    deleteSession: (id: string) => Promise<void>;
    runTurn: OmniApi['chat']['runTurn'];
    cancel: OmniApi['chat']['cancel'];
    resolveWorkspaceAction: (input: { turnId: string; action: 'create' | 'open' | 'cancel'; folderName?: string }) => Promise<void>;
    resolveTrustAction: (input: { turnId: string; trusted: boolean }) => Promise<void>;
    onEvent: (listener: (event: EngineEvent) => void) => () => void;
  };
  window: {
    minimize: () => Promise<void>;
    maximize: () => Promise<boolean>;
    isMaximized: () => Promise<boolean>;
    close: () => Promise<void>;
    onMaximizedChange: (listener: (maximized: boolean) => void) => () => void;
  };
}

const api: DesktopOmniApi = {
  app: {
    getInfo: () => ipcRenderer.invoke('app:getInfo'),
    getSystemInfo: () => ipcRenderer.invoke('app:getSystemInfo'),
  },
  doctor: {
    run: () => ipcRenderer.invoke('doctor:run'),
  },
  settings: {
    getState: () => ipcRenderer.invoke('settings:getState'),
    setValue: (scope, key, value) => ipcRenderer.invoke('settings:setValue', { scope, key, value }),
    resetSection: (scope, category) => ipcRenderer.invoke('settings:resetSection', { scope, category }),
    exportJson: () => ipcRenderer.invoke('settings:export'),
    importJson: (rawText) => ipcRenderer.invoke('settings:import', rawText),
    openFile: () => ipcRenderer.invoke('settings:openFile'),
    onChanged: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, snap: SettingsSnapshot) => listener(snap);
      ipcRenderer.on('settings:changed', handler);
      return () => ipcRenderer.removeListener('settings:changed', handler);
    },
  },
  registry: {
    list: () => ipcRenderer.invoke('registry:list'),
    importPresets: (rawText) => ipcRenderer.invoke('registry:importPresets', rawText),
    checkUrls: () => ipcRenderer.invoke('registry:checkUrls'),
  },
  providers: {
    list: () => ipcRenderer.invoke('providers:list'),
    checkDuplicate: (input) => ipcRenderer.invoke('providers:checkDuplicate', input),
    cleanupDuplicates: () => ipcRenderer.invoke('providers:cleanupDuplicates'),
    parseSnippet: (rawText) => ipcRenderer.invoke('providers:parseSnippet', rawText),
    autoDetect: (input) => ipcRenderer.invoke('providers:autoDetect', input),
    getDefaultId: () => ipcRenderer.invoke('providers:getDefaultId'),
    setDefaultId: (id) => ipcRenderer.invoke('providers:setDefaultId', id),
    save: (input) => ipcRenderer.invoke('providers:save', input),
    setEnabled: (id, enabled) => ipcRenderer.invoke('providers:setEnabled', { id, enabled }),
    duplicate: (id) => ipcRenderer.invoke('providers:duplicate', id),
    reorder: (id, direction) => ipcRenderer.invoke('providers:reorder', { id, direction }),
    delete: (id) => ipcRenderer.invoke('providers:delete', id),
    test: (input) => ipcRenderer.invoke('providers:test', input),
    verifyAccess: (input) => ipcRenderer.invoke('providers:verifyAccess', input),
    cancelVerify: () => ipcRenderer.invoke('providers:cancelVerify'),
    onVerifyProgress: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, progress: VerifyAccessProgress) => listener(progress);
      ipcRenderer.on('providers:verifyProgress', handler);
      return () => ipcRenderer.removeListener('providers:verifyProgress', handler);
    },
    fetchModels: (input) => ipcRenderer.invoke('providers:fetchModels', input),
  },
  projects: {
    list: () => ipcRenderer.invoke('projects:list'),
    select: (rootPath) => ipcRenderer.invoke('projects:select', rootPath),
    remove: (rootPath) => ipcRenderer.invoke('projects:remove', rootPath),
  },
  git: {
    getBranches: (rootPath) => ipcRenderer.invoke('git:getBranches', rootPath),
    switchBranch: (rootPath, branch) => ipcRenderer.invoke('git:switchBranch', { rootPath, branch }),
  },
  files: {
    pickAttachments: () => ipcRenderer.invoke('files:pickAttachments'),
    revealInFolder: (filePath: string) => ipcRenderer.invoke('files:revealInFolder', filePath),
  },
  skills: {
    list: () => ipcRenderer.invoke('skills:list'),
    reload: () => ipcRenderer.invoke('skills:reload'),
    trustAndEnable: (input) => ipcRenderer.invoke('skills:trustAndEnable', input),
    setEnabled: (input) => ipcRenderer.invoke('skills:setEnabled', input),
    importSkill: (source) => ipcRenderer.invoke('skills:import', source),
    createSkill: (input) => ipcRenderer.invoke('skills:create', input),
    duplicateSkill: (input) => ipcRenderer.invoke('skills:duplicate', input),
    deleteSkill: (dirPath) => ipcRenderer.invoke('skills:delete', dirPath),
    exportZip: (dirPath) => ipcRenderer.invoke('skills:exportZip', dirPath),
    onChanged: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, snap: SkillsSnapshot) => listener(snap);
      ipcRenderer.on('skills:changed', handler);
      return () => ipcRenderer.removeListener('skills:changed', handler);
    },
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    close: () => ipcRenderer.invoke('window:close'),
    onMaximizedChange: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, maximized: boolean) => listener(maximized);
      ipcRenderer.on('window:maximized', handler);
      return () => ipcRenderer.removeListener('window:maximized', handler);
    },
  },
  workspace: {
    openDialog: () => ipcRenderer.invoke('workspace:openDialog'),
    getCurrent: () => ipcRenderer.invoke('workspace:getCurrent'),
    trust: (rootPath) => ipcRenderer.invoke('workspace:trust', rootPath),
    untrust: (rootPath) => ipcRenderer.invoke('workspace:untrust', rootPath),
    listTree: (relPath) => ipcRenderer.invoke('workspace:listTree', relPath),
    readFile: (relPath) => ipcRenderer.invoke('workspace:readFile', relPath),
    writeFile: (input) => ipcRenderer.invoke('workspace:writeFile', input),
    searchFiles: (query) => ipcRenderer.invoke('workspace:searchFiles', query),
  },
  tests: {
    run: () => ipcRenderer.invoke('tests:run'),
  },
  terminal: {
    create: () => ipcRenderer.invoke('terminal:create'),
    write: (id, data) => ipcRenderer.invoke('terminal:write', { id, data }),
    kill: (id) => ipcRenderer.invoke('terminal:kill', id),
    onData: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: { id: string; chunk: string }) => listener(payload);
      ipcRenderer.on('terminal:data', handler);
      return () => ipcRenderer.removeListener('terminal:data', handler);
    },
    onExit: (listener) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: { id: string; code: number | null }) => listener(payload);
      ipcRenderer.on('terminal:exit', handler);
      return () => ipcRenderer.removeListener('terminal:exit', handler);
    },
  },
  processes: {
    list: () => ipcRenderer.invoke('processes:list'),
    stop: (processId) => ipcRenderer.invoke('processes:stop', processId),
    restart: (processId) => ipcRenderer.invoke('processes:restart', processId),
    checkUrl: (url) => ipcRenderer.invoke('processes:checkUrl', url),
    openExternal: (url) => ipcRenderer.invoke('processes:openExternal', url),
  },
  chat: {
    listSessions: (workspacePath) => ipcRenderer.invoke('chat:listSessions', workspacePath),
    getMessages: (sessionId) => ipcRenderer.invoke('chat:getMessages', sessionId),
    createSession: (title) => ipcRenderer.invoke('chat:createSession', title),
    renameSession: (id, title) => ipcRenderer.invoke('chat:renameSession', { id, title }),
    deleteSession: (id) => ipcRenderer.invoke('chat:deleteSession', id),
    runTurn: (req) => ipcRenderer.invoke('chat:runTurn', req),
    cancel: () => ipcRenderer.invoke('chat:cancel'),
    resolveWorkspaceAction: (input) => ipcRenderer.invoke('chat:resolveWorkspaceAction', input),
    resolveTrustAction: (input) => ipcRenderer.invoke('chat:resolveTrustAction', input),
    onEvent: (listener: (event: EngineEvent) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: EngineEvent) => listener(payload);
      ipcRenderer.on('chat:event', handler);
      return () => ipcRenderer.removeListener('chat:event', handler);
    },
  },
};

contextBridge.exposeInMainWorld('omni', api);
