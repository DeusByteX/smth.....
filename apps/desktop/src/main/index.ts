import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } from 'electron';
import { spawn } from 'node:child_process';
import {
  AgentEngine,
  OpenAiCompatibleClient,
  buildDynamicSystemPrompt,
  buildSafeCommandEnv,
  buildSkillsPromptSection,
  formatLoadedSkillPrompt,
  parseSlashSkillInvocations,
  redactSecrets,
  resolveWorkspacePath,
  type EngineEvent,
  type ProviderKind,
  type RunTurnRequest,
} from '@omni/engine';
import type {
  AttachmentInfo,
  ProjectInfo,
  ProviderSavePayload,
  SystemInfo,
} from '../shared/desktopTypes';
import type { SettingCategory } from '../shared/settingsSchema';
import { getGitBranches, switchGitBranch } from './git';
import { runDoctorChecks } from './doctor';
import { autoDetectProvider, parseProviderSnippet } from './autoDetect';
import { fetchProviderModels, sanitizeApiKey, testProviderConnection, verifyModelsAccess } from './providers';
import { mergeRegistry, parseCustomPresetJson, type RegistryPreset } from '../shared/registrySchema';
import { SettingsManager, type SettingsScope, type SettingsSnapshot } from './settingsManager';
import { ActiveProcessManager } from './processManager';
import { SkillsManager } from './skillsManager';
import { TerminalManager } from './terminalManager';
import { LocalStore } from './storage';

const ALLOWED_PROVIDER_KINDS = new Set<ProviderKind>([
  'openai',
  'anthropic',
  'openrouter',
  'nvidia',
  'groq',
  'ollama',
  'lmstudio',
  'custom',
]);

const ALLOWED_CATEGORIES = new Set<SettingCategory>([
  'general',
  'appearance',
  'agent',
  'providers',
  'skills',
  'rules',
  'permissions',
  'diagnostics',
  'about',
]);

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);

let mainWindow: BrowserWindow | null = null;
let store: LocalStore | null = null;
let settingsManager: SettingsManager | null = null;
let skillsManager: SkillsManager | null = null;
let processManager: ActiveProcessManager | null = null;
let terminalManager: TerminalManager | null = null;
let activeEngine: AgentEngine | null = null;
let activeVerifyController: AbortController | null = null;
const processedClientMessageIds = new Set<string>();
const pendingWorkspaceResolvers = new Map<string, (res: { action: 'create' | 'open' | 'cancel'; folderName?: string }) => void>();
const pendingTrustResolvers = new Map<string, (trusted: boolean) => void>();

function getTerminalManager(): TerminalManager {
  if (!terminalManager) {
    terminalManager = new TerminalManager({
      onData: (id, chunk) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('terminal:data', { id, chunk });
        }
      },
      onExit: (id, code) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('terminal:exit', { id, code });
        }
      },
    });
  }
  return terminalManager;
}

function getProcessManager(): ActiveProcessManager {
  if (!processManager) {
    processManager = new ActiveProcessManager({
      onStopped: (info) => {
        sendEngineEvent({
          type: 'process:stopped',
          processId: info.processId,
          status: info.status,
          exitCode: info.exitCode,
          reason: info.reason,
        });
      },
    });
  }
  return processManager;
}

function getSkillsManager(): SkillsManager {
  if (!skillsManager) {
    const builtinCandidates = [
      path.join(process.resourcesPath ?? '', 'skills'),
      path.join(__dirname, '../../resources/skills'),
    ];
    const builtinDir = builtinCandidates.find((d) => d && fs.existsSync(d));
    const currentWs = store?.getCurrentWorkspace() ?? null;
    skillsManager = new SkillsManager({
      userDataDir: app.getPath('userData'),
      builtinDir,
      projectRoot: currentWs?.rootPath ?? null,
      onChange: (snap) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('skills:changed', snap);
        }
      },
    });
  }
  return skillsManager;
}

function getDefaultProjectsDir(): string {
  const envDir = process.env.OMNI_DEFAULT_PROJECTS_DIR?.trim();
  if (envDir) return path.resolve(envDir);
  return path.join(app.getPath('documents'), 'OmniProjects');
}

function suggestFolderName(prompt: string): string {
  const words = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !['a', 'an', 'the', 'create', 'build', 'make', 'new', 'project', 'for', 'me', 'with'].includes(w));
  const slug = words.slice(0, 3).join('-').replace(/^-+|-+$/g, '');
  return slug || 'new-project';
}

function buildTurnSystemPrompt(params: {
  providerName: string;
  providerKind: string;
  modelId: string;
  workspace: { rootPath: string; trusted: boolean } | null;
  effective: Record<string, unknown>;
}): string {
  const ws = params.workspace;
  const trustState = !ws ? 'no-workspace' : ws.trusted ? 'trusted' : 'untrusted';
  const commandPolicy = String(params.effective['permissions.defaultCommandPolicy'] ?? 'ask');

  const enabledTools: string[] = [
    'read_file',
    'write_file',
    'edit_file',
    'list_files',
    'search_files',
    ...(commandPolicy === 'deny' ? [] : ['run_command']),
    'serve_folder',
    'check_url',
    'list_processes',
    'update_plan',
    'use_skill',
  ];
  const disabledTools: Array<{ name: string; reason: string }> =
    commandPolicy === 'deny'
      ? [{ name: 'run_command', reason: 'Denied by Tools & Permissions settings' }]
      : [];

  const rulesFiles: string[] = [];
  const ruleChunks: string[] = [];
  const loadAgentsMd = params.effective['rules.loadAgentsMd'] !== false;
  const agentsRelPath = String(params.effective['rules.agentsMdPath'] ?? 'AGENTS.md');
  if (ws && loadAgentsMd) {
    const candidate = path.resolve(ws.rootPath, agentsRelPath);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      rulesFiles.push(agentsRelPath);
      ruleChunks.push(fs.readFileSync(candidate, 'utf8').slice(0, 16_000));
    }
  }
  const globalInstructions = String(params.effective['rules.globalInstructions'] ?? '').trim();
  if (globalInstructions) {
    rulesFiles.push('global-instructions');
    ruleChunks.push(globalInstructions.slice(0, 8_000));
  }

  const shellLabel = process.platform === 'win32'
    ? path.basename(process.env.COMSPEC || 'powershell.exe')
    : path.basename(process.env.SHELL || 'sh');

  return buildDynamicSystemPrompt({
    appName: 'Omni-Code',
    providerName: params.providerName,
    providerKind: params.providerKind,
    modelId: params.modelId,
    workspaceRoot: ws?.rootPath ?? null,
    trustState,
    permissionMode: commandPolicy,
    enabledTools,
    disabledTools,
    osLabel: `${process.platform} (${os.release()})`,
    shellLabel,
    dateIso: new Date().toISOString().slice(0, 10),
    rulesFiles,
    rulesContent: ruleChunks.join('\n\n'),
  });
}

function readAppVersion(): string {
  if (app.isPackaged) return app.getVersion();
  try {
    const pkgPath = path.join(__dirname, '../../package.json');
    const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    if (typeof parsed.version === 'string' && parsed.version.trim()) {
      return parsed.version.trim();
    }
  } catch {
    // Fallback below
  }
  return '0.1.0';
}

function ensureString(value: unknown, field: string, maxLen = 200_000): string {
  if (typeof value !== 'string') {
    throw new Error(`Invalid IPC argument: ${field} must be a string.`);
  }
  if (value.length > maxLen) {
    throw new Error(`Invalid IPC argument: ${field} exceeds maximum length.`);
  }
  return value;
}

function ensureOptionalString(value: unknown, field: string, maxLen = 200_000): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return ensureString(value, field, maxLen);
}

function ensureProviderKind(value: unknown): ProviderKind {
  if (typeof value !== 'string' || !ALLOWED_PROVIDER_KINDS.has(value as ProviderKind)) {
    throw new Error('Invalid provider kind.');
  }
  return value as ProviderKind;
}

function ensureHttpUrl(value: unknown, field: string): string {
  const raw = ensureString(value, field, 2048).trim();
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid ${field}: must be a valid URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${field}: only http and https URLs are allowed.`);
  }
  return raw.replace(/\/+$/, '');
}

function ensureScope(value: unknown): SettingsScope {
  if (value !== 'user' && value !== 'project') {
    throw new Error('Invalid settings scope: must be "user" or "project".');
  }
  return value;
}

function ensureHeaders(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Custom headers must be an object.');
  }
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v !== 'string') continue;
    const key = k.trim();
    if (!key || /[\r\n]/.test(key) || /[\r\n]/.test(v)) continue;
    clean[key] = v.slice(0, 1024);
  }
  return clean;
}

function getStore(): LocalStore {
  if (!store) {
    store = new LocalStore(app.getPath('userData'));
  }
  return store;
}

function getSettingsManager(): SettingsManager {
  if (!settingsManager) {
    settingsManager = new SettingsManager(getStore(), app.getPath('userData'), (snapshot: SettingsSnapshot) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('settings:changed', snapshot);
      }
    });
    const current = getStore().getCurrentWorkspace();
    settingsManager.setActiveProject(current?.rootPath ?? null);
  }
  return settingsManager;
}

function sendEngineEvent(event: EngineEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('chat:event', event);
  }
}

function resolveRipgrepPath(): void {
  if (process.env.OMNI_RG_PATH) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rg = require('@vscode/ripgrep') as { rgPath?: string };
    if (rg?.rgPath && fs.existsSync(rg.rgPath)) {
      process.env.OMNI_RG_PATH = rg.rgPath;
    }
  } catch {
    // Optional until search_files is invoked
  }
}

function installCsp(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const csp = isDev
      ? [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' http://127.0.0.1:5174 http://localhost:5174",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data:",
          "font-src 'self' data:",
          "connect-src 'self' ws://127.0.0.1:5174 ws://localhost:5174 http://127.0.0.1:5174 http://localhost:5174",
          "frame-src 'self' http://127.0.0.1:* http://localhost:*",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'none'",
        ].join('; ')
      : [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data:",
          "font-src 'self' data:",
          "connect-src 'none'",
          "frame-src 'self' http://127.0.0.1:* http://localhost:*",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'none'",
          "frame-ancestors 'none'",
        ].join('; ');

    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });
}

function createWindow(): void {
  const preloadPath = path.join(__dirname, '../preload/index.js');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    frame: false,
    show: false,
    backgroundColor: '#070B09',
    title: 'Omni-Code',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && targetUrl.startsWith(devUrl)) return;
    if (targetUrl.startsWith('file://')) return;
    event.preventDefault();
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximized', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximized', false);
  });
  mainWindow.on('close', (event) => {
    const confirmOnQuit = Boolean(getSettingsManager().getSnapshot().effective['general.confirmOnQuit']);
    if (confirmOnQuit && activeEngine && mainWindow) {
      const choice = dialog.showMessageBoxSync(mainWindow, {
        type: 'question',
        buttons: ['Cancel', 'Quit'],
        defaultId: 0,
        cancelId: 0,
        title: 'Quit Omni-Code',
        message: 'Omni Agent is currently running a task. Quit anyway?',
      });
      if (choice === 0) {
        event.preventDefault();
      }
    }
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }
}

async function hydrateProjects(): Promise<ProjectInfo[]> {
  const limit = Number(getSettingsManager().getSnapshot().effective['general.recentProjectsLimit'] ?? 12);
  const rows = getStore().listWorkspaces(limit);
  const results: ProjectInfo[] = [];
  for (const r of rows) {
    const git = await getGitBranches(r.rootPath);
    results.push({
      rootPath: r.rootPath,
      trusted: r.trusted,
      name: path.basename(r.rootPath) || r.rootPath,
      lastOpened: r.lastOpened,
      isGitRepo: git.isRepo,
      branch: git.current,
    });
  }
  return results;
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:getInfo', () => ({
    version: readAppVersion(),
    safeStorageAvailable: safeStorage.isEncryptionAvailable(),
  }));

  ipcMain.handle('app:getSystemInfo', (): SystemInfo => ({
    appVersion: readAppVersion(),
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    platform: `${os.platform()} ${os.release()}`,
    arch: os.arch(),
    safeStorageAvailable: safeStorage.isEncryptionAvailable(),
  }));

  ipcMain.handle('doctor:run', () =>
    runDoctorChecks({
      appVersion: readAppVersion(),
      userDataDir: app.getPath('userData'),
      providers: getStore().listProviders(),
    })
  );

  ipcMain.handle('settings:getState', () => getSettingsManager().getSnapshot());

  ipcMain.handle('settings:setValue', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid setValue payload.');
    const obj = raw as Record<string, unknown>;
    const scope = ensureScope(obj.scope);
    const key = ensureString(obj.key, 'key', 120);
    return getSettingsManager().setValue(scope, key, obj.value);
  });

  ipcMain.handle('settings:resetSection', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid resetSection payload.');
    const obj = raw as Record<string, unknown>;
    const scope = ensureScope(obj.scope);
    const category = ensureString(obj.category, 'category', 64) as SettingCategory;
    if (!ALLOWED_CATEGORIES.has(category)) throw new Error('Unknown settings category.');
    return getSettingsManager().resetSection(scope, category);
  });

  ipcMain.handle('settings:export', () => getSettingsManager().exportUserSettings());

  ipcMain.handle('settings:import', (_event, rawText: unknown) => {
    return getSettingsManager().importUserSettings(ensureString(rawText, 'rawText', 500_000));
  });

  ipcMain.handle('settings:openFile', async () => {
    const filePath = getSettingsManager().getUserFilePath();
    await shell.openPath(filePath);
  });

  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false);

  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('providers:list', () => getStore().listProviders());

  ipcMain.handle('providers:checkDuplicate', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const baseUrl = ensureString(obj.baseUrl, 'baseUrl', 2048);
    const apiKey = sanitizeApiKey(ensureOptionalString(obj.apiKey, 'apiKey', 4096));
    const excludeId = ensureOptionalString(obj.excludeId, 'excludeId', 128);
    return getStore().findDuplicateProvider(baseUrl, apiKey, excludeId);
  });

  ipcMain.handle('providers:cleanupDuplicates', () => {
    return getStore().cleanupDuplicateProviders();
  });

  ipcMain.handle('registry:list', () => {
    const raw = getStore().getSetting('providers.customPresets');
    let custom: RegistryPreset[] = [];
    if (raw) {
      const parsed = parseCustomPresetJson(raw);
      if (parsed.ok) custom = parsed.presets;
    }
    return mergeRegistry(custom);
  });

  ipcMain.handle('registry:importPresets', (_event, rawText: unknown) => {
    const parsed = parseCustomPresetJson(ensureString(rawText, 'rawText', 200_000));
    if (!parsed.ok) throw new Error(parsed.error);
    const existingRaw = getStore().getSetting('providers.customPresets');
    let existing: RegistryPreset[] = [];
    if (existingRaw) {
      const ex = parseCustomPresetJson(existingRaw);
      if (ex.ok) existing = ex.presets;
    }
    const mergedMap = new Map<string, RegistryPreset>();
    for (const p of existing) mergedMap.set(p.id, p);
    for (const p of parsed.presets) mergedMap.set(p.id, p);
    const savedCustom = Array.from(mergedMap.values());
    getStore().setSetting('providers.customPresets', JSON.stringify(savedCustom));
    return { added: parsed.presets.length, registry: mergeRegistry(savedCustom) };
  });

  ipcMain.handle('registry:checkUrls', async () => {
    const list = getStore().listProviders();
    const results: Array<{ id: string; name: string; baseUrl: string; ok: boolean; message: string }> = [];
    for (const p of list) {
      const secret = getStore().getProviderSecret(p.id);
      const res = await fetchProviderModels({
        baseUrl: p.baseUrl,
        kind: p.kind,
        apiKey: secret?.apiKey,
        orgId: secret?.orgId,
        customHeaders: secret?.customHeaders,
      });
      results.push({
        id: p.id,
        name: p.name,
        baseUrl: p.baseUrl,
        ok: res.ok,
        message: res.ok ? `OK (${res.models.length} models)` : res.error ?? 'Failed',
      });
    }
    return results;
  });

  ipcMain.handle('providers:parseSnippet', (_event, rawText: unknown) => {
    return parseProviderSnippet(ensureString(rawText, 'rawText', 32_000));
  });

  ipcMain.handle('providers:autoDetect', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid autoDetect payload.');
    const obj = raw as Record<string, unknown>;
    return autoDetectProvider({
      baseUrl: ensureString(obj.baseUrl, 'baseUrl', 2048),
      apiKey: ensureOptionalString(obj.apiKey, 'apiKey', 4096),
      extraHeaders: ensureHeaders(obj.extraHeaders),
    });
  });

  ipcMain.handle('providers:getDefaultId', () => getStore().getSetting('providers.defaultId') ?? '');

  ipcMain.handle('providers:setDefaultId', (_event, id: unknown) => {
    const clean = ensureString(id, 'id', 128);
    getStore().setSetting('providers.defaultId', clean);
    return clean;
  });

  ipcMain.handle('providers:save', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid provider payload.');
    const obj = raw as Record<string, unknown>;
    const input: ProviderSavePayload = {
      id: ensureOptionalString(obj.id, 'id', 128),
      name: ensureString(obj.name, 'name', 120).trim(),
      kind: ensureProviderKind(obj.kind),
      baseUrl: ensureHttpUrl(obj.baseUrl, 'baseUrl'),
      model: ensureString(obj.model, 'model', 200).trim(),
      apiKey: sanitizeApiKey(ensureOptionalString(obj.apiKey, 'apiKey', 4096)),
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : undefined,
      orgId: ensureOptionalString(obj.orgId, 'orgId', 200),
      customHeaders: ensureHeaders(obj.customHeaders),
      timeouts:
        obj.timeouts && typeof obj.timeouts === 'object'
          ? {
              firstByteMs: Number((obj.timeouts as Record<string, unknown>).firstByteMs) || undefined,
              firstTokenMs: Number((obj.timeouts as Record<string, unknown>).firstTokenMs) || undefined,
              idleGapMs: Number((obj.timeouts as Record<string, unknown>).idleGapMs) || undefined,
            }
          : undefined,
      models: Array.isArray(obj.models)
        ? obj.models.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
        : undefined,
    };
    if (!input.name) throw new Error('Provider name is required.');
    if (!input.model) throw new Error('Model name is required.');
    return getStore().saveProvider(input);
  });

  ipcMain.handle('providers:setEnabled', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid payload.');
    const obj = raw as Record<string, unknown>;
    const id = ensureString(obj.id, 'id', 128);
    if (typeof obj.enabled !== 'boolean') throw new Error('enabled must be a boolean.');
    return getStore().setProviderEnabled(id, obj.enabled);
  });

  ipcMain.handle('providers:duplicate', (_event, id: unknown) => {
    return getStore().duplicateProvider(ensureString(id, 'id', 128));
  });

  ipcMain.handle('providers:reorder', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid payload.');
    const obj = raw as Record<string, unknown>;
    const id = ensureString(obj.id, 'id', 128);
    if (obj.direction !== 'up' && obj.direction !== 'down') throw new Error('Invalid direction.');
    return getStore().reorderProvider(id, obj.direction);
  });

  ipcMain.handle('providers:delete', (_event, id: unknown) => {
    getStore().deleteProvider(ensureString(id, 'id', 128));
  });

  ipcMain.handle('providers:test', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid provider test payload.');
    const obj = raw as Record<string, unknown>;
    const kind = ensureProviderKind(obj.kind);
    const baseUrl = ensureHttpUrl(obj.baseUrl, 'baseUrl');
    const model = ensureString(obj.model, 'model', 200).trim();
    if (!model) throw new Error('Model name is required.');

    let apiKey = ensureOptionalString(obj.apiKey, 'apiKey', 4096);
    const providerId = ensureOptionalString(obj.providerId, 'providerId', 128);
    const secret = providerId ? getStore().getProviderSecret(providerId) : null;
    if (!apiKey && secret?.apiKey) apiKey = secret.apiKey;

    const result = await testProviderConnection({
      baseUrl,
      model,
      kind,
      apiKey,
      orgId: ensureOptionalString(obj.orgId, 'orgId', 200) ?? secret?.orgId,
      customHeaders: ensureHeaders(obj.customHeaders) ?? secret?.customHeaders,
      chatTimeoutMs: typeof obj.chatTimeoutMs === 'number' && obj.chatTimeoutMs >= 1000 ? obj.chatTimeoutMs : undefined,
    });
    if (providerId) {
      getStore().recordProviderTestStatus(providerId, result.ok ? 'connected' : 'error', result.ok ? undefined : result.message);
    }
    return result;
  });

  ipcMain.handle('providers:cancelVerify', () => {
    activeVerifyController?.abort();
    activeVerifyController = null;
  });

  ipcMain.handle('providers:verifyAccess', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid verifyAccess payload.');
    const obj = raw as Record<string, unknown>;
    const kind = ensureProviderKind(obj.kind);
    const baseUrl = ensureHttpUrl(obj.baseUrl, 'baseUrl');
    const providerId = ensureOptionalString(obj.providerId, 'providerId', 128);
    let apiKey = sanitizeApiKey(ensureOptionalString(obj.apiKey, 'apiKey', 4096));
    const secret = providerId ? getStore().getProviderSecret(providerId) : null;
    if (!apiKey && secret?.apiKey) apiKey = secret.apiKey;
    const models = Array.isArray(obj.models)
      ? obj.models.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
      : [];
    const cap = typeof obj.cap === 'number' && obj.cap >= 1 ? Math.min(200, Math.floor(obj.cap)) : 50;
    const timeoutMs =
      typeof obj.chatTimeoutMs === 'number' && obj.chatTimeoutMs >= 200
        ? obj.chatTimeoutMs
        : undefined;

    activeVerifyController?.abort();
    const controller = new AbortController();
    activeVerifyController = controller;
    try {
      return await verifyModelsAccess({
        baseUrl,
        kind,
        apiKey,
        orgId: ensureOptionalString(obj.orgId, 'orgId', 200) ?? secret?.orgId,
        customHeaders: ensureHeaders(obj.customHeaders) ?? secret?.customHeaders,
        models,
        cap,
        concurrency: 2,
        timeoutMs,
        signal: controller.signal,
        onProgress: (progress) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('providers:verifyProgress', progress);
          }
        },
      });
    } finally {
      if (activeVerifyController === controller) activeVerifyController = null;
    }
  });

  ipcMain.handle('providers:fetchModels', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid fetchModels payload.');
    const obj = raw as Record<string, unknown>;
    const kind = ensureProviderKind(obj.kind);
    const baseUrl = ensureHttpUrl(obj.baseUrl, 'baseUrl');
    const providerId = ensureOptionalString(obj.providerId, 'providerId', 128);
    let apiKey = ensureOptionalString(obj.apiKey, 'apiKey', 4096);
    const secret = providerId ? getStore().getProviderSecret(providerId) : null;
    if (!apiKey && secret?.apiKey) apiKey = secret.apiKey;

    const res = await fetchProviderModels({
      baseUrl,
      kind,
      apiKey,
      orgId: ensureOptionalString(obj.orgId, 'orgId', 200) ?? secret?.orgId,
      customHeaders: ensureHeaders(obj.customHeaders) ?? secret?.customHeaders,
    });
    if (res.ok && providerId) {
      getStore().setProviderModels(providerId, res.models);
    }
    return res;
  });

  ipcMain.handle('workspace:openDialog', async () => {
    const win = mainWindow ?? undefined;
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (res.canceled || res.filePaths.length === 0) return null;
    const selected = path.resolve(res.filePaths[0]);
    const info = getStore().setCurrentWorkspace(selected);
    getSettingsManager().setActiveProject(info.rootPath);
    getSkillsManager().setProjectRoot(info.rootPath);
    return info;
  });

  ipcMain.handle('workspace:getCurrent', () => {
    const startup = getSettingsManager().getSnapshot().effective['general.startupBehavior'];
    if (startup === 'home') return null;
    return getStore().getCurrentWorkspace();
  });

  ipcMain.handle('workspace:trust', (_event, rawPath: unknown) => {
    const rootPath = path.resolve(ensureString(rawPath, 'rootPath', 4096));
    if (!fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) {
      throw new Error('Workspace path does not exist or is not a directory.');
    }
    return getStore().setCurrentWorkspace(rootPath, true);
  });

  ipcMain.handle('workspace:untrust', (_event, rawPath: unknown) => {
    const rootPath = path.resolve(ensureString(rawPath, 'rootPath', 4096));
    return getStore().setCurrentWorkspace(rootPath, false);
  });

  ipcMain.handle('workspace:listTree', (_event, rawRel?: unknown) => {
    const ws = getStore().getCurrentWorkspace();
    if (!ws) return [];
    const rel = rawRel ? ensureString(rawRel, 'relPath', 1024) : '.';
    const target = resolveWorkspacePath(ws.rootPath, rel);
    return fs
      .readdirSync(target, { withFileTypes: true })
      .filter((e) => e.name !== 'node_modules' && e.name !== '.git')
      .map((e) => ({
        name: e.name,
        relativePath: path.relative(ws.rootPath, path.join(target, e.name)).replace(/\\/g, '/'),
        isDirectory: e.isDirectory(),
      }))
      .sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
  });

  ipcMain.handle('workspace:readFile', (_event, rawRel: unknown) => {
    const ws = getStore().getCurrentWorkspace();
    if (!ws) throw new Error('No workspace folder is open.');
    const rel = ensureString(rawRel, 'relPath', 1024);
    const full = resolveWorkspacePath(ws.rootPath, rel);
    return { relativePath: rel, content: fs.readFileSync(full, 'utf8') };
  });

  ipcMain.handle('workspace:writeFile', (_event, raw: unknown) => {
    const ws = getStore().getCurrentWorkspace();
    if (!ws) throw new Error('No workspace folder is open.');
    if (!ws.trusted) throw new Error('Workspace is untrusted.');
    if (!raw || typeof raw !== 'object') throw new Error('Invalid writeFile payload.');
    const obj = raw as Record<string, unknown>;
    const rel = ensureString(obj.relativePath, 'relativePath', 1024);
    const content = ensureString(obj.content, 'content', 2_000_000);
    const full = resolveWorkspacePath(ws.rootPath, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
    return { ok: true };
  });

  ipcMain.handle('workspace:searchFiles', async (_event, rawQuery: unknown) => {
    const ws = getStore().getCurrentWorkspace();
    if (!ws) return [];
    const query = ensureString(rawQuery, 'query', 500).trim();
    if (!query) return [];
    const rg = process.env.OMNI_RG_PATH;
    if (!rg || !fs.existsSync(rg)) return [];
    return await new Promise<Array<{ file: string; line: number; text: string }>>((resolve) => {
      const proc = spawn(
        rg,
        ['--line-number', '--no-heading', '--color', 'never', '--max-count', '50', '--fixed-strings', query, ws.rootPath],
        { cwd: ws.rootPath, env: buildSafeCommandEnv() }
      );
      let out = '';
      proc.stdout.on('data', (d: Buffer) => { out += d.toString('utf8'); });
      proc.on('close', () => {
        const hits: Array<{ file: string; line: number; text: string }> = [];
        for (const row of out.trim().split(/\r?\n/)) {
          const m = row.match(/^(.+?):(\d+):(.*)$/);
          if (m) {
            hits.push({
              file: path.relative(ws.rootPath, m[1]).replace(/\\/g, '/'),
              line: Number(m[2]),
              text: m[3].trim(),
            });
          }
        }
        resolve(hits);
      });
    });
  });

  ipcMain.handle('tests:run', async () => {
    const ws = getStore().getCurrentWorkspace();
    if (!ws) return { ok: false, command: 'none', output: 'No project open.', durationMs: 0 };
    if (!ws.trusted) return { ok: false, command: 'none', output: 'Workspace is untrusted.', durationMs: 0 };
    let cmd = '';
    if (fs.existsSync(path.join(ws.rootPath, 'package.json'))) cmd = 'npm test';
    else if (fs.existsSync(path.join(ws.rootPath, 'pyproject.toml')) || fs.existsSync(path.join(ws.rootPath, 'pytest.ini'))) cmd = 'pytest';
    else if (fs.existsSync(path.join(ws.rootPath, 'go.mod'))) cmd = 'go test ./...';
    else if (fs.existsSync(path.join(ws.rootPath, 'Cargo.toml'))) cmd = 'cargo test';
    if (!cmd) return { ok: false, command: 'none', output: 'No test command found in this project.', durationMs: 0 };

    const t0 = Date.now();
    return await new Promise((resolve) => {
      const shellBin = process.platform === 'win32' ? 'powershell.exe' : 'sh';
      const shellArgs = process.platform === 'win32' ? ['-NoProfile', '-Command', cmd] : ['-c', cmd];
      const proc = spawn(shellBin, shellArgs, { cwd: ws.rootPath, env: buildSafeCommandEnv(), windowsHide: true });
      let output = '';
      proc.stdout.on('data', (d: Buffer) => { output += d.toString('utf8'); });
      proc.stderr.on('data', (d: Buffer) => { output += d.toString('utf8'); });
      proc.on('close', (code) => {
        resolve({ ok: code === 0, command: cmd, output: output.slice(-12_000), durationMs: Date.now() - t0 });
      });
    });
  });

  ipcMain.handle('terminal:create', () => {
    const ws = getStore().getCurrentWorkspace();
    const cwd = ws?.rootPath ?? os.homedir();
    return getTerminalManager().create(cwd);
  });

  ipcMain.handle('terminal:write', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid terminal write payload.');
    const obj = raw as Record<string, unknown>;
    return getTerminalManager().write(ensureString(obj.id, 'id', 128), ensureString(obj.data, 'data', 16_000));
  });

  ipcMain.handle('terminal:kill', (_event, id: unknown) => {
    return getTerminalManager().kill(ensureString(id, 'id', 128));
  });

  ipcMain.handle('processes:list', () => getProcessManager().list());

  ipcMain.handle('processes:stop', async (_event, processId: unknown) => {
    return getProcessManager().stop(ensureString(processId, 'processId', 128));
  });

  ipcMain.handle('processes:restart', async (_event, processId: unknown) => {
    return getProcessManager().restart(ensureString(processId, 'processId', 128));
  });

  ipcMain.handle('processes:checkUrl', async (_event, rawUrl: unknown) => {
    const url = ensureHttpUrl(rawUrl, 'url');
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, { method: 'GET', signal: controller.signal });
      return { ok: res.ok, status: res.status, elapsedMs: Date.now() - started };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        elapsedMs: Date.now() - started,
      };
    } finally {
      clearTimeout(timer);
    }
  });

  ipcMain.handle('processes:openExternal', async (_event, rawUrl: unknown) => {
    const url = ensureHttpUrl(rawUrl, 'url');
    await shell.openExternal(url);
  });

  ipcMain.handle('projects:list', () => hydrateProjects());

  ipcMain.handle('projects:select', (_event, rawPath: unknown) => {
    const rootPath = path.resolve(ensureString(rawPath, 'rootPath', 4096));
    if (!fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) {
      throw new Error('Selected project folder no longer exists.');
    }
    const info = getStore().setCurrentWorkspace(rootPath);
    getSettingsManager().setActiveProject(info.rootPath);
    getSkillsManager().setProjectRoot(info.rootPath);
    return info;
  });

  ipcMain.handle('projects:remove', (_event, rawPath: unknown) => {
    const rootPath = path.resolve(ensureString(rawPath, 'rootPath', 4096));
    getStore().removeWorkspace(rootPath);
    const next = getStore().getCurrentWorkspace();
    getSettingsManager().setActiveProject(next?.rootPath ?? null);
  });

  ipcMain.handle('git:getBranches', async (_event, rawPath: unknown) => {
    const rootPath = path.resolve(ensureString(rawPath, 'rootPath', 4096));
    return getGitBranches(rootPath);
  });

  ipcMain.handle('git:switchBranch', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid git switch payload.');
    const obj = raw as Record<string, unknown>;
    const rootPath = path.resolve(ensureString(obj.rootPath, 'rootPath', 4096));
    const branch = ensureString(obj.branch, 'branch', 255);
    return switchGitBranch(rootPath, branch);
  });

  ipcMain.handle('files:pickAttachments', async () => {
    const win = mainWindow ?? undefined;
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] })
      : await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] });
    if (res.canceled || res.filePaths.length === 0) return [];
    const items: AttachmentInfo[] = [];
    for (const filePath of res.filePaths) {
      try {
        const stat = fs.statSync(filePath);
        if (stat.isFile()) {
          items.push({ path: filePath, name: path.basename(filePath), size: stat.size });
        }
      } catch {
        // Skip unreadable entries
      }
    }
    return items;
  });

  ipcMain.handle('chat:listSessions', (_event, workspacePath: unknown) => {
    const scoped = ensureOptionalString(workspacePath, 'workspacePath', 4096);
    if (scoped) return getStore().listSessions(path.resolve(scoped));
    const ws = getStore().getCurrentWorkspace();
    return getStore().listSessions(ws?.rootPath);
  });

  ipcMain.handle('chat:getMessages', (_event, sessionId: unknown) => {
    return getStore().getMessages(ensureString(sessionId, 'sessionId', 128));
  });

  ipcMain.handle('chat:createSession', (_event, title: unknown) => {
    const ws = getStore().getCurrentWorkspace();
    const rootPath = ws?.rootPath ?? '__global__';
    const cleanTitle = ensureOptionalString(title, 'title', 160)?.trim() || 'New Chat';
    return getStore().createSession(rootPath, cleanTitle);
  });

  ipcMain.handle('chat:renameSession', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid renameSession payload.');
    const obj = raw as Record<string, unknown>;
    return getStore().renameSession(ensureString(obj.id, 'id', 128), ensureString(obj.title, 'title', 160));
  });

  ipcMain.handle('chat:deleteSession', (_event, id: unknown) => {
    getStore().deleteSession(ensureString(id, 'id', 128));
  });

  ipcMain.handle('skills:list', () => getSkillsManager().getSnapshot());

  ipcMain.handle('skills:reload', () => getSkillsManager().reload());

  ipcMain.handle('skills:trustAndEnable', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid trustAndEnable payload.');
    const obj = raw as Record<string, unknown>;
    return getSkillsManager().trustAndEnable(
      ensureString(obj.dirPath, 'dirPath', 4096),
      ensureOptionalString(obj.name, 'name', 120)
    );
  });

  ipcMain.handle('skills:setEnabled', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid setEnabled payload.');
    const obj = raw as Record<string, unknown>;
    return getSkillsManager().setEnabled(
      ensureString(obj.name, 'name', 120),
      Boolean(obj.enabled)
    );
  });

  ipcMain.handle('skills:import', async (_event, source: unknown) => {
    return await getSkillsManager().importSkill(ensureString(source, 'source', 4096));
  });

  ipcMain.handle('skills:create', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid create skill payload.');
    const obj = raw as Record<string, unknown>;
    const target = obj.target === 'project' ? 'project' : 'user';
    return getSkillsManager().createOrSaveSkill(ensureString(obj.rawMarkdown, 'rawMarkdown', 250_000), target);
  });

  ipcMain.handle('skills:duplicate', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid duplicate skill payload.');
    const obj = raw as Record<string, unknown>;
    return getSkillsManager().duplicateSkill(
      ensureString(obj.sourceName, 'sourceName', 120),
      ensureString(obj.newName, 'newName', 60)
    );
  });

  ipcMain.handle('skills:delete', (_event, dirPath: unknown) => {
    return getSkillsManager().deleteSkill(ensureString(dirPath, 'dirPath', 4096));
  });

  ipcMain.handle('skills:exportZip', async (_event, dirPath: unknown) => {
    const resolved = ensureString(dirPath, 'dirPath', 4096);
    const win = mainWindow ?? undefined;
    const res = win
      ? await dialog.showSaveDialog(win, { defaultPath: `${path.basename(resolved)}.zip`, filters: [{ name: 'Zip', extensions: ['zip'] }] })
      : await dialog.showSaveDialog({ defaultPath: `${path.basename(resolved)}.zip`, filters: [{ name: 'Zip', extensions: ['zip'] }] });
    if (res.canceled || !res.filePath) return null;
    getSkillsManager().exportZip(resolved, res.filePath);
    return res.filePath;
  });

  ipcMain.handle('files:revealInFolder', (_event, rawPath: unknown) => {
    const target = path.resolve(ensureString(rawPath, 'filePath', 4096));
    if (fs.existsSync(target)) {
      shell.showItemInFolder(target);
    }
  });

  ipcMain.handle('chat:cancel', () => {
    for (const [tid, resolve] of pendingWorkspaceResolvers.entries()) {
      pendingWorkspaceResolvers.delete(tid);
      resolve({ action: 'cancel' });
    }
    for (const [tid, resolve] of pendingTrustResolvers.entries()) {
      pendingTrustResolvers.delete(tid);
      resolve(false);
    }
    activeEngine?.cancel();
  });

  ipcMain.handle('chat:resolveWorkspaceAction', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid workspace action payload.');
    const obj = raw as Record<string, unknown>;
    const turnId = ensureString(obj.turnId, 'turnId', 128);
    const action = obj.action === 'create' || obj.action === 'open' ? obj.action : 'cancel';
    const folderName = ensureOptionalString(obj.folderName, 'folderName', 120);
    const resolver = pendingWorkspaceResolvers.get(turnId);
    if (resolver) {
      pendingWorkspaceResolvers.delete(turnId);
      resolver({ action, folderName });
    }
  });

  ipcMain.handle('chat:resolveTrustAction', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid trust action payload.');
    const obj = raw as Record<string, unknown>;
    const turnId = ensureString(obj.turnId, 'turnId', 128);
    const trusted = Boolean(obj.trusted);
    const resolver = pendingTrustResolvers.get(turnId);
    if (resolver) {
      pendingTrustResolvers.delete(turnId);
      resolver(trusted);
    }
  });

  ipcMain.handle('chat:runTurn', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid runTurn payload.');
    const obj = raw as Record<string, unknown>;
    const clientMessageId = ensureOptionalString(obj.clientMessageId, 'clientMessageId', 128);
    const req: RunTurnRequest = {
      sessionId: ensureString(obj.sessionId, 'sessionId', 128),
      prompt: ensureString(obj.prompt, 'prompt', 200_000).trim(),
      providerId: ensureString(obj.providerId, 'providerId', 128),
      clientMessageId,
      isRetry: Boolean(obj.isRetry),
      toolChoice: obj.toolChoice === 'required' ? 'required' : 'auto',
    };
    if (!req.prompt) throw new Error('Prompt cannot be empty.');

    const localStore = getStore();
    const existingMessages = localStore.getMessages(req.sessionId);
    const alreadySavedUserMsg = Boolean(
      clientMessageId && existingMessages.some((m) => m.id === clientMessageId)
    );
    if (clientMessageId && !req.isRetry) {
      const dedupeKey = `${req.sessionId}:${clientMessageId}`;
      if (processedClientMessageIds.has(dedupeKey) || alreadySavedUserMsg) {
        return { turnId: 'deduplicated', deduplicated: true };
      }
      processedClientMessageIds.add(dedupeKey);
    }

    const provider = localStore.getProviderSecret(req.providerId);
    if (!provider) {
      throw new Error('Selected provider was not found. Open Models or Settings to choose one.');
    }

    const effective = getSettingsManager().getSnapshot().effective;
    const ws = localStore.getCurrentWorkspace();
    const workspaceRoot = ws?.rootPath ?? os.tmpdir();
    const history = existingMessages;
    const secrets = provider.apiKey ? [provider.apiKey] : [];

    // Persist user message immediately unless this is an idempotent Retry of an existing user message
    if (!(req.isRetry && alreadySavedUserMsg)) {
      const userMsg = {
        id: clientMessageId || `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'user' as const,
        content: req.prompt,
        createdAt: Date.now(),
      };
      localStore.appendMessages(req.sessionId, [userMsg], secrets);
    }

    activeEngine?.cancel();

    const llm = new OpenAiCompatibleClient({
      kind: provider.config.kind,
      baseUrl: provider.config.baseUrl,
      model: provider.config.model,
      apiKey: provider.apiKey,
      timeouts: provider.timeouts,
    });

    const fallbackClients = localStore
      .listProviders()
      .filter((p) => p.enabled && (p.id !== provider.config.id || p.model !== provider.config.model))
      .slice(0, 3)
      .map((p) => {
        const sec = localStore.getProviderSecret(p.id);
        return {
          model: p.model,
          providerId: p.id,
          llm: new OpenAiCompatibleClient({
            kind: p.kind,
            baseUrl: p.baseUrl,
            model: p.model,
            apiKey: sec?.apiKey,
            timeouts: sec?.timeouts,
          }),
        };
      });

    const commandPolicy = String(effective['permissions.defaultCommandPolicy'] ?? 'ask');
    const skillsMgr = getSkillsManager();
    const skillsSnap = skillsMgr.getSnapshot();
    const slashParsed = parseSlashSkillInvocations(req.prompt, skillsSnap.skills);

    if (slashParsed.kind === 'reload') {
      const reloaded = skillsMgr.reload();
      const turnId = `skills-reload-${Date.now()}`;
      sendEngineEvent({ type: 'turn:start', turnId, timestamp: Date.now() });
      const msg = `Reloaded ${reloaded.skills.filter((s) => s.active).length} active skills (${reloaded.errors.length} errors).`;
      sendEngineEvent({ type: 'stream:delta', turnId, delta: msg });
      sendEngineEvent({ type: 'turn:end', turnId, status: 'completed', durationMs: 1, steps: 0 });
      localStore.appendMessages(req.sessionId, [{ id: `assistant-${turnId}`, role: 'assistant', content: msg, createdAt: Date.now() }], secrets);
      return { turnId };
    }

    if (slashParsed.kind === 'manage') {
      const turnId = `skills-cmd-${Date.now()}`;
      let msg = '';
      if (slashParsed.action === 'enable' && slashParsed.target) {
        const found = skillsMgr.getSkillByName(slashParsed.target);
        if (!found) {
          msg = `Skill "${slashParsed.target}" not found.`;
        } else if (!found.trusted) {
          msg = `Skill "${slashParsed.target}" is untrusted. Open Settings > Skills to review and enable it.`;
        } else {
          skillsMgr.setEnabled(found.name, true);
          msg = `Enabled skill "${found.name}".`;
        }
      } else if (slashParsed.action === 'disable' && slashParsed.target) {
        skillsMgr.setEnabled(slashParsed.target, false);
        msg = `Disabled skill "${slashParsed.target}".`;
      } else {
        const active = skillsSnap.skills.filter((s) => s.active);
        msg = active.length
          ? active.map((s) => `- ${s.name} [${s.source}] (${s.trusted ? (s.enabled ? 'enabled' : 'disabled') : 'needs review'}): ${s.description}`).join('\n')
          : 'No skills loaded.';
      }
      sendEngineEvent({ type: 'turn:start', turnId, timestamp: Date.now() });
      sendEngineEvent({ type: 'stream:delta', turnId, delta: msg });
      sendEngineEvent({ type: 'turn:end', turnId, status: 'completed', durationMs: 1, steps: 0 });
      localStore.appendMessages(req.sessionId, [{ id: `assistant-${turnId}`, role: 'assistant', content: msg, createdAt: Date.now() }], secrets);
      return { turnId };
    }

    const skillsPrompt = buildSkillsPromptSection(skillsSnap.skills).prompt;
    const baseSystemPrompt = buildTurnSystemPrompt({
      providerName: provider.config.name,
      providerKind: provider.config.kind,
      modelId: provider.config.model,
      workspace: ws,
      effective,
    });
    const systemPrompt = skillsPrompt ? `${baseSystemPrompt}\n\n${skillsPrompt}` : baseSystemPrompt;

    const allowedSkillDirs: string[] = [];
    let effectivePrompt = req.prompt;
    if (slashParsed.kind === 'run') {
      const skillBlocks = slashParsed.invokedSkills.map((s) => {
        allowedSkillDirs.push(s.dirPath);
        skillsMgr.recordUsage(s.name);
        return formatLoadedSkillPrompt(s, slashParsed.remainingPrompt);
      });
      effectivePrompt = [
        ...skillBlocks,
        slashParsed.remainingPrompt || `Apply the invoked skill(s): ${slashParsed.invokedSkills.map((s) => s.name).join(', ')}.`,
      ].join('\n\n');
    }

    const ensureTrustedWorkspace = async (
      turnId: string,
      toolName: string,
      details: { targetPath?: string; command?: string },
      signal: AbortSignal
    ): Promise<{ allowed: boolean; reason?: string; workspaceRoot?: string }> => {
      const currentWs = localStore.getCurrentWorkspace();
      if (!currentWs) {
        return { allowed: false, reason: 'No workspace folder is open.' };
      }
      if (currentWs.trusted) {
        return { allowed: true, workspaceRoot: currentWs.rootPath };
      }
      sendEngineEvent({
        type: 'action:trust-required',
        turnId,
        workspacePath: currentWs.rootPath,
        toolName,
        targetPath: details.targetPath,
        command: details.command,
      });
      const userTrusted = await new Promise<boolean>((resolve) => {
        if (signal.aborted) {
          resolve(false);
          return;
        }
        const onAbort = () => {
          pendingTrustResolvers.delete(turnId);
          resolve(false);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        pendingTrustResolvers.set(turnId, (val) => {
          signal.removeEventListener('abort', onAbort);
          resolve(val);
        });
      });
      if (!userTrusted) {
        return { allowed: false, reason: 'Workspace is untrusted (read-only mode).' };
      }
      localStore.setCurrentWorkspace(currentWs.rootPath, true);
      sendEngineEvent({ type: 'action:resolved', turnId, kind: 'trust' });
      return { allowed: true, workspaceRoot: currentWs.rootPath };
    };

    const ensureWorkspacePresent = async (
      turnId: string,
      toolName: string,
      targetPath: string,
      signal: AbortSignal
    ): Promise<{ allowed: boolean; reason?: string; workspaceRoot?: string }> => {
      let currentWs = localStore.getCurrentWorkspace();
      if (!currentWs) {
        const defaultProjectsDir = getDefaultProjectsDir();
        const suggestedName = suggestFolderName(req.prompt);
        sendEngineEvent({
          type: 'action:workspace-required',
          turnId,
          suggestedName,
          defaultProjectsDir,
          toolName,
          targetPath,
        });
        const choice = await new Promise<{ action: 'create' | 'open' | 'cancel'; folderName?: string }>((resolve) => {
          if (signal.aborted) {
            resolve({ action: 'cancel' });
            return;
          }
          const onAbort = () => {
            pendingWorkspaceResolvers.delete(turnId);
            resolve({ action: 'cancel' });
          };
          signal.addEventListener('abort', onAbort, { once: true });
          pendingWorkspaceResolvers.set(turnId, (res) => {
            signal.removeEventListener('abort', onAbort);
            resolve(res);
          });
        });
        if (choice.action === 'cancel') {
          return { allowed: false, reason: 'No workspace folder selected.' };
        }
        if (choice.action === 'create') {
          const safeName = (choice.folderName || suggestedName).replace(/[<>:"/\\|?*]+/g, '-').trim() || 'new-project';
          const newRoot = path.join(defaultProjectsDir, safeName);
          fs.mkdirSync(newRoot, { recursive: true });
          currentWs = localStore.setCurrentWorkspace(newRoot, true);
          getSettingsManager().setActiveProject(newRoot);
          getSkillsManager().setProjectRoot(newRoot);
        } else if (choice.action === 'open') {
          const win = mainWindow ?? undefined;
          const res = win
            ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
            : await dialog.showOpenDialog({ properties: ['openDirectory'] });
          if (res.canceled || res.filePaths.length === 0) {
            return { allowed: false, reason: 'No workspace folder selected.' };
          }
          const selected = path.resolve(res.filePaths[0]);
          currentWs = localStore.setCurrentWorkspace(selected);
          getSettingsManager().setActiveProject(selected);
          getSkillsManager().setProjectRoot(selected);
        }
        sendEngineEvent({ type: 'action:resolved', turnId, kind: 'workspace' });
      }
      return { allowed: true, workspaceRoot: currentWs?.rootPath };
    };

    const engine = new AgentEngine({
      llm,
      modelName: provider.config.model,
      fallbackClients,
      onModelSlow: (slowModel) => {
        localStore.setSetting(`provider.modelStatus.${provider.config.id}.${slowModel}`, 'slow');
      },
      workspaceRoot,
      systemPrompt,
      maxSteps: Number(effective['agent.maxSteps'] ?? 12),
      secretsToRedact: secrets,
      allowedSkillDirs,
      onUseSkill: async (skillName) => {
        const found = skillsMgr.getSkillByName(skillName);
        if (!found) {
          return { ok: false, output: `Skill "${skillName}" was not found.` };
        }
        if (!found.trusted || !found.enabled) {
          return { ok: false, output: `Skill "${skillName}" is untrusted or disabled.` };
        }
        skillsMgr.recordUsage(found.name);
        return { ok: true, output: formatLoadedSkillPrompt(found), skill: found };
      },
      onBeforeWrite: async (turnId, writeReq) => {
        const wsCheck = await ensureWorkspacePresent(turnId, writeReq.toolName, writeReq.relativePath, writeReq.signal);
        if (!wsCheck.allowed) return wsCheck;
        return ensureTrustedWorkspace(turnId, writeReq.toolName, { targetPath: writeReq.relativePath }, writeReq.signal);
      },
      onBeforeCommand: async (turnId, command, cwd, signal) => {
        const wsCheck = await ensureWorkspacePresent(turnId, 'run_command', command, signal);
        if (!wsCheck.allowed) return wsCheck;
        const trustGate = await ensureTrustedWorkspace(turnId, 'run_command', { command }, signal);
        if (!trustGate.allowed) return trustGate;
        if (commandPolicy === 'deny') {
          return { allowed: false, reason: 'Command execution is denied by Tools & Permissions settings.' };
        }
        const isStaticServerCmd = /\b(?:python3?|py)\s+-m\s+http\.server\b|\bnpx\s+(?:--yes\s+)?serve\b|\bhttp-server\b/i.test(
          command
        );
        if (isStaticServerCmd) {
          const checkDir = cwd || wsCheck.workspaceRoot || '';
          const hasIndex = checkDir ? fs.existsSync(path.join(checkDir, 'index.html')) : false;
          const hasPkg = checkDir ? fs.existsSync(path.join(checkDir, 'package.json')) : false;
          if (hasIndex && !hasPkg) {
            return {
              allowed: false,
              reason:
                'Use the built-in serve_folder tool instead of python -m http.server or static server CLI for static sites.',
            };
          }
        }
        return { allowed: true };
      },
      onRunBackgroundCommand: async (turnId, bgReq) => {
        const { info, output } = await getProcessManager().startBackgroundCommand(bgReq.command, bgReq.cwd);
        sendEngineEvent({
          type: 'process:started',
          turnId,
          processId: info.id,
          kind: 'command',
          label: info.label,
          url: info.url,
          cwd: info.cwd,
          port: info.port,
          pid: info.pid,
          startedAt: info.startedAt,
          logTail: info.logTail,
        });
        return {
          ok: true,
          output: info.url ? `Running in background at ${info.url}\n${output}` : output,
          url: info.url,
          processId: info.id,
        };
      },
      onServeFolder: async (turnId, serveReq) => {
        const wsCheck = await ensureWorkspacePresent(turnId, 'serve_folder', serveReq.relativePath, serveReq.signal);
        if (!wsCheck.allowed || !wsCheck.workspaceRoot) {
          return { ok: false, output: wsCheck.reason ?? 'No workspace folder is open.' };
        }
        const trustGate = await ensureTrustedWorkspace(
          turnId,
          'serve_folder',
          { targetPath: serveReq.relativePath },
          serveReq.signal
        );
        if (!trustGate.allowed) {
          return { ok: false, output: trustGate.reason ?? 'Workspace is untrusted.' };
        }
        const info = await getProcessManager().startStaticServer(wsCheck.workspaceRoot, serveReq.relativePath);
        sendEngineEvent({
          type: 'process:started',
          turnId,
          processId: info.id,
          kind: 'serve',
          label: info.label,
          url: info.url,
          cwd: info.cwd,
          port: info.port,
          pid: info.pid,
          startedAt: info.startedAt,
          logTail: info.logTail,
        });
        return {
          ok: true,
          output: `Serving ${serveReq.relativePath} at ${info.url} (process ${info.id})`,
          url: info.url,
          processId: info.id,
        };
      },
      onListProcesses: async () => {
        const now = Date.now();
        return getProcessManager()
          .list()
          .map((p) => ({
            id: p.id,
            kind: p.kind,
            label: p.label,
            port: p.port,
            url: p.url,
            status: p.status,
            uptimeMs: Math.max(0, now - p.startedAt),
            logTail: p.logTail,
          }));
      },
    });
    activeEngine = engine;
    let partialStream = '';
    const unsubscribe = engine.on((event) => {
      if (event.type === 'turn:start' && slashParsed.kind === 'run') {
        sendEngineEvent(event);
        for (const s of slashParsed.invokedSkills) {
          sendEngineEvent({
            type: 'skill:used',
            turnId: event.turnId,
            name: s.name,
            source: s.source,
            dirPath: s.dirPath,
          });
        }
        return;
      }
      if (event.type === 'stream:delta') partialStream += event.delta;
      sendEngineEvent(event);
    });

    void (async () => {
      try {
        const result = await engine.runTurn({
          history,
          prompt: effectivePrompt,
          toolChoice: req.toolChoice,
        });
        const existingIds = new Set(history.map((m) => m.id));
        const added = result.messages.filter(
          (m) => m.role !== 'system' && m.role !== 'user' && !existingIds.has(m.id)
        );
        if (added.length > 0) {
          localStore.appendMessages(req.sessionId, added, secrets);
        } else if ((result.status === 'cancelled' || result.status === 'error') && partialStream.trim()) {
          localStore.appendMessages(
            req.sessionId,
            [
              {
                id: `assistant-partial-${result.turnId}`,
                role: 'assistant',
                content: partialStream,
                createdAt: Date.now(),
              },
            ],
            secrets
          );
        }
      } catch (err) {
        if (partialStream.trim()) {
          localStore.appendMessages(
            req.sessionId,
            [
              {
                id: `assistant-partial-${Date.now()}`,
                role: 'assistant',
                content: partialStream,
                createdAt: Date.now(),
              },
            ],
            secrets
          );
        }
        sendEngineEvent({
          type: 'turn:end',
          turnId: 'error',
          status: 'error',
          error: redactSecrets(err instanceof Error ? err.message : String(err), secrets),
          durationMs: 0,
          steps: 0,
        });
      } finally {
        unsubscribe();
        if (activeEngine === engine) activeEngine = null;
      }
    })();

    return { turnId: 'pending' };
  });
}

app.whenReady().then(() => {
  resolveRipgrepPath();
  installCsp();
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  activeEngine?.cancel();
  terminalManager?.killAll();
  terminalManager = null;
  processManager?.stopAll();
  processManager = null;
  skillsManager?.dispose();
  skillsManager = null;
  settingsManager?.dispose();
  settingsManager = null;
  store?.close();
  store = null;
  if (process.platform !== 'darwin') app.quit();
});
