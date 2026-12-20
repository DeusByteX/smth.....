import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, safeStorage, session } from 'electron';
import { AgentEngine } from '@engine/agentEngine';
import { OpenAiCompatibleClient } from '@engine/llmClient';
import { redactSecrets } from '@shared/redact';
import type { EngineEvent, ProviderKind, ProviderSaveInput, RunTurnRequest } from '@shared/types';
import { LocalStore } from './storage';

let mainWindow: BrowserWindow | null = null;
let store: LocalStore | null = null;
let activeEngine: AgentEngine | null = null;

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function isValidProviderKind(v: unknown): v is ProviderKind {
  return (
    typeof v === 'string' &&
    ['openai', 'anthropic', 'openrouter', 'nvidia', 'groq', 'ollama', 'lmstudio', 'custom'].includes(v)
  );
}

function appendEngineLog(line: string): void {
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'engine.log'), `${new Date().toISOString()} ${redactSecrets(line)}\n`, 'utf8');
  } catch {
    // Non-fatal logging failure
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0f1117',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && url.startsWith(devUrl)) return;
    if (url.startsWith('file://')) return;
    event.preventDefault();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }
}

function setupCsp(): void {
  const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
  const csp = isDev
    ? "default-src 'self' http://localhost:5173; script-src 'self' 'unsafe-inline' http://localhost:5173; style-src 'self' 'unsafe-inline' http://localhost:5173; connect-src 'self' http://localhost:5173 ws://localhost:5173; img-src 'self' data:;"
    : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self';";

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });
}

function registerIpc(): void {
  ipcMain.handle('app:getInfo', () => ({
    version: app.getVersion(),
    safeStorageAvailable: safeStorage.isEncryptionAvailable(),
  }));

  ipcMain.handle('providers:list', () => {
    return store!.listProviders();
  });

  ipcMain.handle('providers:save', (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid provider payload.');
    const input = raw as ProviderSaveInput;
    if (!isNonEmptyString(input.name) || !isValidProviderKind(input.kind) || !isNonEmptyString(input.baseUrl) || !isNonEmptyString(input.model)) {
      throw new Error('Provider name, kind, baseUrl, and model are required.');
    }
    return store!.saveProvider(input);
  });

  ipcMain.handle('providers:delete', (_event, id: unknown) => {
    if (!isNonEmptyString(id)) throw new Error('Invalid provider id.');
    store!.deleteProvider(id);
  });

  ipcMain.handle('providers:test', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid test payload.');
    const input = raw as { baseUrl: string; model: string; kind: ProviderKind; apiKey?: string; providerId?: string };
    if (!isNonEmptyString(input.baseUrl) || !isNonEmptyString(input.model) || !isValidProviderKind(input.kind)) {
      throw new Error('baseUrl, model, and kind are required.');
    }
    let key = input.apiKey?.trim();
    if (!key && input.providerId) {
      key = store!.getProviderSecret(input.providerId)?.apiKey;
    }

    const start = Date.now();
    const client = new OpenAiCompatibleClient({
      kind: input.kind,
      baseUrl: input.baseUrl.trim(),
      model: input.model.trim(),
      apiKey: key,
    });

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      await client.streamChat({
        messages: [{ id: 'test', role: 'user', content: 'Reply with OK.', createdAt: Date.now() }],
        tools: [],
        signal: ctrl.signal,
        onDelta: () => {},
      });
      clearTimeout(timer);
      return { ok: true, message: 'Connection succeeded.', latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        message: redactSecrets(err instanceof Error ? err.message : String(err), key ? [key] : []),
        latencyMs: Date.now() - start,
      };
    }
  });

  ipcMain.handle('workspace:openDialog', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Open Workspace Folder',
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return store!.setCurrentWorkspace(res.filePaths[0]);
  });

  ipcMain.handle('workspace:getCurrent', () => {
    return store!.getCurrentWorkspace();
  });

  ipcMain.handle('workspace:trust', (_event, rootPath: unknown) => {
    if (!isNonEmptyString(rootPath)) throw new Error('Invalid workspace path.');
    return store!.setCurrentWorkspace(rootPath, true);
  });

  ipcMain.handle('chat:listSessions', () => {
    const ws = store!.getCurrentWorkspace();
    return store!.listSessions(ws?.rootPath);
  });

  ipcMain.handle('chat:getMessages', (_event, sessionId: unknown) => {
    if (!isNonEmptyString(sessionId)) throw new Error('Invalid sessionId.');
    return store!.getMessages(sessionId);
  });

  ipcMain.handle('chat:createSession', (_event, title: unknown) => {
    const ws = store!.getCurrentWorkspace();
    if (!ws) throw new Error('Open a workspace folder first.');
    const safeTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'New Chat';
    return store!.createSession(ws.rootPath, safeTitle);
  });

  ipcMain.handle('chat:runTurn', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid runTurn payload.');
    const req = raw as RunTurnRequest;
    if (!isNonEmptyString(req.sessionId) || !isNonEmptyString(req.prompt) || !isNonEmptyString(req.providerId)) {
      throw new Error('sessionId, prompt, and providerId are required.');
    }

    const ws = store!.getCurrentWorkspace();
    if (!ws) throw new Error('No workspace folder is open.');
    if (!ws.trusted) throw new Error('Workspace must be trusted before running the agent.');

    const provider = store!.getProviderSecret(req.providerId);
    if (!provider) throw new Error('Selected provider not found.');

    const llm = new OpenAiCompatibleClient({
      kind: provider.config.kind,
      baseUrl: provider.config.baseUrl,
      model: provider.config.model,
      apiKey: provider.apiKey,
    });

    const secrets = provider.apiKey ? [provider.apiKey] : [];
    const engine = new AgentEngine({
      llm,
      workspaceRoot: ws.rootPath,
      secretsToRedact: secrets,
    });
    activeEngine = engine;

    const history = store!.getMessages(req.sessionId);
    engine.on((event: EngineEvent) => {
      mainWindow?.webContents.send('chat:event', event);
      if (event.type === 'turn:end') {
        appendEngineLog(
          `turn=${event.turnId} status=${event.status} steps=${event.steps} firstTokenMs=${event.firstTokenMs ?? -1} durationMs=${event.durationMs}`
        );
      }
    });

    const result = await engine.runTurn({ history, prompt: req.prompt });
    store!.appendMessages(req.sessionId, result.messages, secrets);
    return { turnId: result.turnId };
  });

  ipcMain.handle('chat:cancel', () => {
    activeEngine?.cancel();
  });
}

app.whenReady().then(() => {
  store = new LocalStore(app.getPath('userData'));
  setupCsp();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  store?.close();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
