import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { safeStorage } from 'electron';
import { redactSecrets } from '@shared/redact';
import type {
  ChatMessage,
  ProviderConfig,
  ProviderKind,
  ProviderSaveInput,
  SessionSummary,
  ToolCall,
  WorkspaceInfo,
} from '@shared/types';
import { openNodeSqliteDatabase } from './db/nodeSqlite';
import type { Database } from './db/types';

export class LocalStore {
  private readonly db: Database;

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    const dbPath = path.join(userDataDir, 'omni-code.db');
    this.db = openNodeSqliteDatabase(dbPath);
    this.migrate();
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
    `);
  }

  listProviders(): ProviderConfig[] {
    const rows = this.db
      .prepare('SELECT id, name, kind, base_url, model, encrypted_key FROM providers ORDER BY updated_at DESC')
      .all() as Array<{
      id: string;
      name: string;
      kind: ProviderKind;
      base_url: string;
      model: string;
      encrypted_key: Uint8Array | null;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      baseUrl: r.base_url,
      model: r.model,
      hasKey: Boolean(r.encrypted_key && r.encrypted_key.length > 0),
    }));
  }

  saveProvider(input: ProviderSaveInput): ProviderConfig {
    const id = input.id || crypto.randomUUID();
    const now = Date.now();

    let encryptedKey: Buffer | null = null;
    if (input.apiKey !== undefined && input.apiKey.trim() !== '') {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('OS encryption (safeStorage/DPAPI) is unavailable; refusing to store API key.');
      }
      encryptedKey = safeStorage.encryptString(input.apiKey.trim());
    } else if (input.id) {
      const existing = this.db
        .prepare('SELECT encrypted_key FROM providers WHERE id = ?')
        .get(input.id) as { encrypted_key: Uint8Array | null } | undefined;
      encryptedKey = existing?.encrypted_key ? Buffer.from(existing.encrypted_key) : null;
    }

    this.db
      .prepare(
        `INSERT INTO providers (id, name, kind, base_url, model, encrypted_key, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           kind = excluded.kind,
           base_url = excluded.base_url,
           model = excluded.model,
           encrypted_key = excluded.encrypted_key,
           updated_at = excluded.updated_at`
      )
      .run(id, input.name.trim(), input.kind, input.baseUrl.trim(), input.model.trim(), encryptedKey, now);

    return {
      id,
      name: input.name.trim(),
      kind: input.kind,
      baseUrl: input.baseUrl.trim(),
      model: input.model.trim(),
      hasKey: Boolean(encryptedKey && encryptedKey.length > 0),
    };
  }

  getProviderSecret(id: string): { config: ProviderConfig; apiKey?: string } | null {
    const row = this.db
      .prepare('SELECT id, name, kind, base_url, model, encrypted_key FROM providers WHERE id = ?')
      .get(id) as
      | {
          id: string;
          name: string;
          kind: ProviderKind;
          base_url: string;
          model: string;
          encrypted_key: Uint8Array | null;
        }
      | undefined;

    if (!row) return null;

    let apiKey: string | undefined;
    if (row.encrypted_key && row.encrypted_key.length > 0) {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('OS encryption (safeStorage/DPAPI) is unavailable.');
      }
      apiKey = safeStorage.decryptString(Buffer.from(row.encrypted_key));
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
    };
  }

  deleteProvider(id: string): void {
    this.db.prepare('DELETE FROM providers WHERE id = ?').run(id);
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
          .prepare('SELECT id, title, workspace_path, updated_at FROM sessions ORDER BY updated_at DESC LIMIT 50')
          .all() as Array<{ id: string; title: string; workspace_path: string; updated_at: number }>);

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      workspacePath: r.workspace_path,
      updatedAt: r.updated_at,
    }));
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
