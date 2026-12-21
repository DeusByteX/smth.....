import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';
import {
  redactSecrets,
  type ChatMessage,
  type ProviderConfig,
  type ProviderKind,
  type SessionSummary,
  type ToolCall,
  type WorkspaceInfo,
} from '@omni/engine';
import type {
  ProviderRecord,
  ProviderSavePayload,
  ProviderStatus,
  ProviderTimeouts,
} from '../shared/desktopTypes';
import { openNodeSqliteDatabase } from './db/nodeSqlite';
import type { Database } from './db/types';

export interface StoredWorkspace extends WorkspaceInfo {
  lastOpened: number;
}

interface ProviderRow {
  id: string;
  name: string;
  kind: ProviderKind;
  base_url: string;
  model: string;
  encrypted_key: Uint8Array | null;
  enabled: number | null;
  sort_order: number | null;
  org_id: string | null;
  custom_headers: string | null;
  last_status: ProviderStatus | null;
  last_error: string | null;
  last_tested_at: number | null;
  models_json: string | null;
  updated_at: number;
}

export class LocalStore {
  private readonly db: Database;

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    const dbPath = path.join(userDataDir, 'omni-code.db');
    this.db = openNodeSqliteDatabase(dbPath);
    this.migrate();
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        base_url TEXT NOT NULL,
        model TEXT NOT NULL,
        encrypted_key BLOB,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspaces (
        root_path TEXT PRIMARY KEY,
        trusted INTEGER NOT NULL DEFAULT 0,
        last_opened INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        tool_calls TEXT,
        tool_call_id TEXT,
        tool_name TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    // Safe additive migrations for Step 2 Providers
    this.ensureColumn('providers', 'enabled', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureColumn('providers', 'sort_order', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('providers', 'org_id', 'TEXT');
    this.ensureColumn('providers', 'custom_headers', 'TEXT');
    this.ensureColumn('providers', 'last_status', "TEXT NOT NULL DEFAULT 'untested'");
    this.ensureColumn('providers', 'last_error', 'TEXT');
    this.ensureColumn('providers', 'last_tested_at', 'INTEGER');
    this.ensureColumn('providers', 'models_json', 'TEXT');
  }

  getSetting(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setSetting(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run(key, value);
  }

  private mapProviderRow(r: ProviderRow): ProviderRecord {
    let customHeaders: Record<string, string> | undefined;
    if (r.custom_headers) {
      try {
        customHeaders = JSON.parse(r.custom_headers) as Record<string, string>;
      } catch {
        customHeaders = undefined;
      }
    }
    let models: string[] = [];
    if (r.models_json) {
      try {
        const parsed = JSON.parse(r.models_json);
        if (Array.isArray(parsed)) {
          models = parsed.filter((m): m is string => typeof m === 'string');
        }
      } catch {
        models = [];
      }
    }
    if (!models.includes(r.model) && r.model) {
      models = [r.model, ...models];
    }

    let keyNeedsReentry = false;
    if (r.encrypted_key && r.encrypted_key.length > 0 && safeStorage.isEncryptionAvailable()) {
      try {
        safeStorage.decryptString(Buffer.from(r.encrypted_key));
      } catch {
        keyNeedsReentry = true;
      }
    }

    let timeouts: ProviderTimeouts | undefined;
    const rawTimeouts = this.getSetting(`provider.timeouts.${r.id}`);
    if (rawTimeouts) {
      try {
        timeouts = JSON.parse(rawTimeouts) as ProviderTimeouts;
      } catch {
        timeouts = undefined;
      }
    }

    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      baseUrl: r.base_url,
      model: r.model,
      hasKey: Boolean(r.encrypted_key && r.encrypted_key.length > 0),
      enabled: (r.enabled ?? 1) === 1,
      sortOrder: r.sort_order ?? 0,
      orgId: r.org_id ?? undefined,
      customHeaders,
      timeouts,
      lastStatus: r.last_status ?? 'untested',
      lastError: r.last_error ?? undefined,
      lastTestedAt: r.last_tested_at ?? undefined,
      keyNeedsReentry,
      models,
    };
  }

  listProviders(): ProviderRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM providers ORDER BY sort_order ASC, updated_at DESC'
      )
      .all() as unknown as ProviderRow[];
    return rows.map((r) => this.mapProviderRow(r));
  }

  saveProvider(input: ProviderSavePayload): ProviderRecord {
    const id = input.id || crypto.randomUUID();
    const now = Date.now();
    const existing = this.db
      .prepare('SELECT * FROM providers WHERE id = ?')
      .get(id) as ProviderRow | undefined;

    let encryptedKey: Buffer | null = null;
    if (input.apiKey !== undefined && input.apiKey.trim() !== '') {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('OS encryption (safeStorage/DPAPI) is unavailable; refusing to store API key.');
      }
      encryptedKey = safeStorage.encryptString(input.apiKey.trim());
    } else if (existing?.encrypted_key) {
      encryptedKey = Buffer.from(existing.encrypted_key);
    }

    const enabled = input.enabled !== undefined ? (input.enabled ? 1 : 0) : existing?.enabled ?? 1;
    const sortOrder =
      existing?.sort_order ??
      Number(
        (this.db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM providers').get() as {
          next_order: number;
        })?.next_order ?? 0
      );
    const orgId = input.orgId !== undefined ? input.orgId.trim() || null : existing?.org_id ?? null;
    const customHeadersJson =
      input.customHeaders !== undefined
        ? JSON.stringify(input.customHeaders)
        : existing?.custom_headers ?? null;

    const modelSet = new Set<string>(input.models ?? []);
    if (existing?.models_json) {
      try {
        for (const m of JSON.parse(existing.models_json) as string[]) {
          if (typeof m === 'string' && m.trim()) modelSet.add(m.trim());
        }
      } catch {
        // Ignore corrupt JSON
      }
    }
    modelSet.add(input.model.trim());
    const modelsJson = JSON.stringify(Array.from(modelSet));

    this.db
      .prepare(
        `INSERT INTO providers (
           id, name, kind, base_url, model, encrypted_key, enabled, sort_order,
           org_id, custom_headers, last_status, last_error, last_tested_at, models_json, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           kind = excluded.kind,
           base_url = excluded.base_url,
           model = excluded.model,
           encrypted_key = excluded.encrypted_key,
           enabled = excluded.enabled,
           org_id = excluded.org_id,
           custom_headers = excluded.custom_headers,
           models_json = excluded.models_json,
           updated_at = excluded.updated_at`
      )
      .run(
        id,
        input.name.trim(),
        input.kind,
        input.baseUrl.trim(),
        input.model.trim(),
        encryptedKey,
        enabled,
        sortOrder,
        orgId,
        customHeadersJson,
        existing?.last_status ?? 'untested',
        existing?.last_error ?? null,
        existing?.last_tested_at ?? null,
        modelsJson,
        now
      );

    if (input.timeouts !== undefined) {
      this.setSetting(`provider.timeouts.${id}`, JSON.stringify(input.timeouts));
    }

    if (!this.getSetting('providers.defaultId')) {
      this.setSetting('providers.defaultId', id);
    }

    const row = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as unknown as ProviderRow;
    return this.mapProviderRow(row);
  }

  setProviderEnabled(id: string, enabled: boolean): ProviderRecord | null {
    this.db
      .prepare('UPDATE providers SET enabled = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, Date.now(), id);
    const row = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as ProviderRow | undefined;
    return row ? this.mapProviderRow(row) : null;
  }

  duplicateProvider(id: string): ProviderRecord | null {
    const existing = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as ProviderRow | undefined;
    if (!existing) return null;
    const newId = crypto.randomUUID();
    const now = Date.now();
    const nextOrder = Number(
      (this.db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM providers').get() as {
        next_order: number;
      })?.next_order ?? 0
    );
    this.db
      .prepare(
        `INSERT INTO providers (
           id, name, kind, base_url, model, encrypted_key, enabled, sort_order,
           org_id, custom_headers, last_status, last_error, last_tested_at, models_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'untested', NULL, NULL, ?, ?)`
      )
      .run(
        newId,
        `${existing.name} (Copy)`,
        existing.kind,
        existing.base_url,
        existing.model,
        existing.encrypted_key ? Buffer.from(existing.encrypted_key) : null,
        existing.enabled ?? 1,
        nextOrder,
        existing.org_id,
        existing.custom_headers,
        existing.models_json,
        now
      );
    const created = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(newId) as unknown as ProviderRow;
    return this.mapProviderRow(created);
  }

  reorderProvider(id: string, direction: 'up' | 'down'): ProviderRecord[] {
    const list = this.listProviders();
    const idx = list.findIndex((p) => p.id === id);
    if (idx === -1) return list;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= list.length) return list;
    const tmp = list[idx];
    list[idx] = list[targetIdx];
    list[targetIdx] = tmp;

    const update = this.db.prepare('UPDATE providers SET sort_order = ? WHERE id = ?');
    const tx = this.db.transaction(() => {
      list.forEach((p, i) => update.run(i, p.id));
    });
    tx();
    return this.listProviders();
  }

  recordProviderTestStatus(id: string, status: ProviderStatus, error?: string): void {
    this.db
      .prepare('UPDATE providers SET last_status = ?, last_error = ?, last_tested_at = ? WHERE id = ?')
      .run(status, error ?? null, Date.now(), id);
  }

  setProviderModels(id: string, models: string[]): void {
    const unique = Array.from(new Set(models.map((m) => m.trim()).filter(Boolean)));
    this.db
      .prepare('UPDATE providers SET models_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(unique), Date.now(), id);
  }

  getProviderSecret(id: string): {
    config: ProviderConfig;
    apiKey?: string;
    orgId?: string;
    customHeaders?: Record<string, string>;
    timeouts?: ProviderTimeouts;
  } | null {
    const row = this.db.prepare('SELECT * FROM providers WHERE id = ?').get(id) as ProviderRow | undefined;
    if (!row) return null;

    let apiKey: string | undefined;
    if (row.encrypted_key && row.encrypted_key.length > 0) {
      if (!safeStorage.isEncryptionAvailable()) {
        return {
          config: {
            id: row.id,
            name: row.name,
            kind: row.kind,
            baseUrl: row.base_url,
            model: row.model,
            hasKey: true,
          },
          apiKey: undefined,
        };
      }
      try {
        apiKey = safeStorage.decryptString(Buffer.from(row.encrypted_key));
      } catch {
        apiKey = undefined;
      }
    }

    let customHeaders: Record<string, string> | undefined;
    if (row.custom_headers) {
      try {
        customHeaders = JSON.parse(row.custom_headers) as Record<string, string>;
      } catch {
        customHeaders = undefined;
      }
    }

    let timeouts: ProviderTimeouts | undefined;
    const rawTimeouts = this.getSetting(`provider.timeouts.${row.id}`);
    if (rawTimeouts) {
      try {
        timeouts = JSON.parse(rawTimeouts) as ProviderTimeouts;
      } catch {
        timeouts = undefined;
      }
    }

    return {
      config: {
        id: row.id,
        name: row.name,
        kind: row.kind,
        baseUrl: row.base_url,
        model: row.model,
        hasKey: Boolean(apiKey),
      },
      apiKey,
      orgId: row.org_id ?? undefined,
      customHeaders,
      timeouts,
    };
  }

  deleteProvider(id: string): void {
    this.db.prepare('DELETE FROM providers WHERE id = ?').run(id);
    if (this.getSetting('providers.defaultId') === id) {
      const next = this.listProviders()[0];
      this.setSetting('providers.defaultId', next?.id ?? '');
    }
  }

  private getKeyFingerprint(encryptedOrPlain: string | Uint8Array | null): string {
    if (!encryptedOrPlain) return 'none';
    const raw =
      typeof encryptedOrPlain === 'string'
        ? Buffer.from(encryptedOrPlain, 'utf8')
        : Buffer.from(encryptedOrPlain);
    return crypto.createHash('sha256').update('omni-dup-salt:').update(raw).digest('hex').slice(0, 16);
  }

  findDuplicateProvider(baseUrl: string, apiKey: string | undefined, excludeId?: string): { id: string; name: string } | null {
    const norm = baseUrl.trim().replace(/\/+$/, '').toLowerCase();
    const targetFp = apiKey && apiKey.trim() ? this.getKeyFingerprint(apiKey.trim()) : null;
    const rows = this.db.prepare('SELECT * FROM providers').all() as unknown as ProviderRow[];
    for (const r of rows) {
      if (excludeId && r.id === excludeId) continue;
      if (r.base_url.trim().replace(/\/+$/, '').toLowerCase() !== norm) continue;
      if (!targetFp) {
        return { id: r.id, name: r.name };
      }
      if (r.encrypted_key && safeStorage.isEncryptionAvailable()) {
        try {
          const decrypted = safeStorage.decryptString(Buffer.from(r.encrypted_key));
          if (this.getKeyFingerprint(decrypted) === targetFp) {
            return { id: r.id, name: r.name };
          }
        } catch {
          // Ignore decrypt errors when checking duplicates
        }
      }
    }
    return null;
  }

  cleanupDuplicateProviders(): { removed: number; remaining: number } {
    const rows = this.db
      .prepare('SELECT * FROM providers ORDER BY CASE last_status WHEN \'connected\' THEN 0 WHEN \'untested\' THEN 1 ELSE 2 END, updated_at DESC')
      .all() as unknown as ProviderRow[];
    const seen = new Set<string>();
    const toDelete: string[] = [];

    for (const r of rows) {
      const normUrl = r.base_url.trim().replace(/\/+$/, '').toLowerCase();
      let keyFp = 'none';
      if (r.encrypted_key && r.encrypted_key.length > 0 && safeStorage.isEncryptionAvailable()) {
        try {
          keyFp = this.getKeyFingerprint(safeStorage.decryptString(Buffer.from(r.encrypted_key)));
        } catch {
          keyFp = this.getKeyFingerprint(r.encrypted_key);
        }
      }
      const sig = `${r.name.trim().toLowerCase()}|${normUrl}|${keyFp}`;
      if (seen.has(sig)) {
        toDelete.push(r.id);
      } else {
        seen.add(sig);
      }
    }

    const del = this.db.prepare('DELETE FROM providers WHERE id = ?');
    const tx = this.db.transaction(() => {
      for (const id of toDelete) del.run(id);
    });
    tx();

    const remaining = this.listProviders();
    const defId = this.getSetting('providers.defaultId');
    if (defId && !remaining.some((p) => p.id === defId)) {
      this.setSetting('providers.defaultId', remaining[0]?.id ?? '');
    }
    return { removed: toDelete.length, remaining: remaining.length };
  }

  setCurrentWorkspace(rootPath: string, trusted?: boolean): WorkspaceInfo {
    const now = Date.now();
    const existing = this.db
      .prepare('SELECT root_path, trusted FROM workspaces WHERE root_path = ?')
      .get(rootPath) as { root_path: string; trusted: number } | undefined;

    const nextTrusted = trusted !== undefined ? (trusted ? 1 : 0) : existing?.trusted ?? 0;
    this.db
      .prepare(
        `INSERT INTO workspaces (root_path, trusted, last_opened)
         VALUES (?, ?, ?)
         ON CONFLICT(root_path) DO UPDATE SET
           trusted = excluded.trusted,
           last_opened = excluded.last_opened`
      )
      .run(rootPath, nextTrusted, now);

    return { rootPath, trusted: nextTrusted === 1 };
  }

  listWorkspaces(limit = 50): StoredWorkspace[] {
    const rows = this.db
      .prepare('SELECT root_path, trusted, last_opened FROM workspaces ORDER BY last_opened DESC LIMIT ?')
      .all(limit) as Array<{ root_path: string; trusted: number; last_opened: number }>;

    return rows.map((r) => ({
      rootPath: r.root_path,
      trusted: r.trusted === 1,
      lastOpened: r.last_opened,
    }));
  }

  removeWorkspace(rootPath: string): void {
    this.db.prepare('DELETE FROM workspaces WHERE root_path = ?').run(rootPath);
  }

  getCurrentWorkspace(): WorkspaceInfo | null {
    const row = this.db
      .prepare('SELECT root_path, trusted FROM workspaces ORDER BY last_opened DESC LIMIT 1')
      .get() as { root_path: string; trusted: number } | undefined;
    if (!row) return null;
    return { rootPath: row.root_path, trusted: row.trusted === 1 };
  }

  createSession(workspacePath: string, title = 'New Chat'): SessionSummary {
    const id = crypto.randomUUID();
    const now = Date.now();
    this.db
      .prepare('INSERT INTO sessions (id, title, workspace_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, title, workspacePath, now, now);
    return { id, title, workspacePath, updatedAt: now };
  }

  listSessions(workspacePath?: string): SessionSummary[] {
    const rows = workspacePath
      ? (this.db
          .prepare('SELECT id, title, workspace_path, updated_at FROM sessions WHERE workspace_path = ? ORDER BY updated_at DESC')
          .all(workspacePath) as Array<{ id: string; title: string; workspace_path: string; updated_at: number }>)
      : (this.db
          .prepare('SELECT id, title, workspace_path, updated_at FROM sessions ORDER BY updated_at DESC LIMIT 100')
          .all() as Array<{ id: string; title: string; workspace_path: string; updated_at: number }>);

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      workspacePath: r.workspace_path,
      updatedAt: r.updated_at,
    }));
  }

  renameSession(id: string, title: string): SessionSummary | null {
    const clean = title.trim();
    if (!clean) throw new Error('Chat title cannot be empty.');
    const now = Date.now();
    this.db.prepare('UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?').run(clean, now, id);
    const row = this.db
      .prepare('SELECT id, title, workspace_path, updated_at FROM sessions WHERE id = ?')
      .get(id) as { id: string; title: string; workspace_path: string; updated_at: number } | undefined;
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      workspacePath: row.workspace_path,
      updatedAt: row.updated_at,
    };
  }

  deleteSession(id: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  getMessages(sessionId: string): ChatMessage[] {
    const rows = this.db
      .prepare(
        'SELECT id, role, content, tool_calls, tool_call_id, tool_name, created_at FROM messages WHERE session_id = ? ORDER BY created_at ASC'
      )
      .all(sessionId) as Array<{
      id: string;
      role: ChatMessage['role'];
      content: string;
      tool_calls: string | null;
      tool_call_id: string | null;
      tool_name: string | null;
      created_at: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      toolCalls: r.tool_calls ? (JSON.parse(r.tool_calls) as ToolCall[]) : undefined,
      toolCallId: r.tool_call_id ?? undefined,
      toolName: r.tool_name ?? undefined,
      createdAt: r.created_at,
    }));
  }

  appendMessages(sessionId: string, messages: ChatMessage[], extraSecrets: string[] = []): void {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO messages (id, session_id, role, content, tool_calls, tool_call_id, tool_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updateSession = this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?');

    const tx = this.db.transaction(() => {
      for (const m of messages) {
        insert.run(
          m.id,
          sessionId,
          m.role,
          redactSecrets(m.content, extraSecrets),
          m.toolCalls ? redactSecrets(JSON.stringify(m.toolCalls), extraSecrets) : null,
          m.toolCallId ?? null,
          m.toolName ?? null,
          m.createdAt
        );
      }
      updateSession.run(Date.now(), sessionId);
    });
    tx();
  }

  close(): void {
    this.db.close();
  }
}
