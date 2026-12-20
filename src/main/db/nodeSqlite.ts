import { DatabaseSync } from 'node:sqlite';
import type { Database, SqlValue, Statement } from './types';

export function openNodeSqliteDatabase(dbPath: string): Database {
  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA journal_mode = WAL;');
  raw.exec('PRAGMA foreign_keys = ON;');

  return {
    exec(sql: string): void {
      raw.exec(sql);
    },
    prepare(sql: string): Statement {
      const stmt = raw.prepare(sql);
      return {
        run(...params: SqlValue[]) {
          const res = stmt.run(...params);
          return {
            changes: res.changes,
            lastInsertRowid: res.lastInsertRowid,
          };
        },
        get<T = Record<string, unknown>>(...params: SqlValue[]): T | undefined {
          return stmt.get(...params) as T | undefined;
        },
        all<T = Record<string, unknown>>(...params: SqlValue[]): T[] {
          return stmt.all(...params) as T[];
        },
      };
    },
    transaction<T>(fn: () => T): () => T {
      return () => {
        raw.exec('BEGIN IMMEDIATE');
        try {
          const result = fn();
          raw.exec('COMMIT');
          return result;
        } catch (err) {
          try {
            raw.exec('ROLLBACK');
          } catch {
            // Ignore rollback error if transaction was already aborted
          }
          throw err;
        }
      };
    },
    close(): void {
      raw.close();
    },
  };
}
