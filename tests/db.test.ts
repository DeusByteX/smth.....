import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openNodeSqliteDatabase } from '../src/main/db/nodeSqlite';

describe('Database (node:sqlite)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-db-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('opens with WAL mode, runs queries, and supports transactions', () => {
    const dbPath = path.join(tmpDir, 'test.db');
    const db = openNodeSqliteDatabase(dbPath);

    const mode = db.prepare('PRAGMA journal_mode;').get<{ journal_mode: string }>();
    expect(mode?.journal_mode?.toLowerCase()).toBe('wal');

    db.exec('CREATE TABLE items (id TEXT PRIMARY KEY, val TEXT NOT NULL);');
    const tx = db.transaction(() => {
      db.prepare('INSERT INTO items (id, val) VALUES (?, ?)').run('1', 'alpha');
      db.prepare('INSERT INTO items (id, val) VALUES (?, ?)').run('2', 'beta');
    });
    tx();

    const row = db.prepare('SELECT id, val FROM items WHERE id = ?').get<{ id: string; val: string }>('2');
    expect(row).toEqual({ id: '2', val: 'beta' });

    const all = db.prepare('SELECT id, val FROM items ORDER BY id').all<{ id: string; val: string }>();
    expect(all).toHaveLength(2);

    db.close();
  });

  it('creates, writes, and reads a DB file inside Electron Node runtime', () => {
    const electronExe = path.resolve(
      __dirname,
      '..',
      'node_modules',
      'electron',
      'dist',
      process.platform === 'win32' ? 'electron.exe' : 'electron'
    );
    expect(fs.existsSync(electronExe)).toBe(true);

    const dbPath = path.join(tmpDir, 'electron-runtime.db');
    const script = `
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(${JSON.stringify(dbPath)});
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);');
      db.prepare('INSERT INTO kv (k, v) VALUES (?, ?)').run('hello', 'electron-sqlite');
      const row = db.prepare('SELECT v FROM kv WHERE k = ?').get('hello');
      db.close();
      if (!row || row.v !== 'electron-sqlite') process.exit(2);
      console.log(JSON.stringify(row));
    `;

    const stdout = execFileSync(electronExe, ['-e', script], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
    });

    expect(stdout).toContain('electron-sqlite');
    expect(fs.existsSync(dbPath)).toBe(true);
  });
});
