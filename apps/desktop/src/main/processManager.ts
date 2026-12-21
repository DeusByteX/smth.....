import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { buildSafeCommandEnv, resolveWorkspacePath } from '@omni/engine';

export interface ActiveProcessInfo {
  id: string;
  kind: 'serve' | 'command';
  label: string;
  cwd: string;
  url?: string;
  port?: number;
  pid?: number;
  startedAt: number;
  running: boolean;
  status: 'running' | 'stopped' | 'failed';
  exitCode?: number | null;
  exitReason?: string;
  logTail: string;
}

interface InternalProcessEntry extends ActiveProcessInfo {
  server?: http.Server;
  child?: ChildProcess;
  relativePath?: string;
  command?: string;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const LOCAL_URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):(\d+)(?:\/[^\s"'<>]*)?/i;

export class ActiveProcessManager {
  private readonly entries = new Map<string, InternalProcessEntry>();
  private readonly onStopped?: (info: {
    processId: string;
    status: 'stopped' | 'failed';
    exitCode?: number | null;
    reason?: string;
  }) => void;

  constructor(options?: {
    onStopped?: (info: {
      processId: string;
      status: 'stopped' | 'failed';
      exitCode?: number | null;
      reason?: string;
    }) => void;
  }) {
    this.onStopped = options?.onStopped;
  }

  list(): ActiveProcessInfo[] {
    return Array.from(this.entries.values()).map(
      ({ server: _s, child: _c, relativePath: _r, command: _cmd, ...info }) => info
    );
  }

  async startStaticServer(workspaceRoot: string, relativePath = '.'): Promise<ActiveProcessInfo> {
    const rootDir = resolveWorkspacePath(workspaceRoot, relativePath);
    if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
      throw new Error(`Directory not found: ${relativePath}`);
    }

    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const decoded = decodeURIComponent(reqPath);
      const safeRel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
      let target = path.resolve(rootDir, safeRel);
      if (target !== rootDir && !target.startsWith(rootDir + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
        target = path.join(target, 'index.html');
      }
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
      fs.createReadStream(target).pipe(res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = server.address();
    if (!addr || typeof addr !== 'object') {
      server.close();
      throw new Error('Failed to bind static server port.');
    }

    const id = `srv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const url = `http://127.0.0.1:${addr.port}`;
    const entry: InternalProcessEntry = {
      id,
      kind: 'serve',
      label: `Static server (${relativePath})`,
      cwd: rootDir,
      relativePath,
      url,
      port: addr.port,
      pid: process.pid,
      startedAt: Date.now(),
      running: true,
      status: 'running',
      server,
      logTail: `Serving ${rootDir} at ${url}`,
    };
    this.entries.set(id, entry);
    server.on('close', () => {
      if (entry.running) {
        entry.running = false;
        entry.status = 'stopped';
        entry.exitCode = 0;
        entry.exitReason = 'Server closed';
        this.onStopped?.({
          processId: id,
          status: 'stopped',
          exitCode: 0,
          reason: entry.exitReason,
        });
      }
    });

    const { server: _s, child: _c, relativePath: _r, command: _cmd, ...info } = entry;
    return info;
  }

  async startBackgroundCommand(command: string, cwd: string): Promise<{ info: ActiveProcessInfo; output: string }> {
    const shell = process.platform === 'win32' ? 'powershell.exe' : 'sh';
    const shellArgs = process.platform === 'win32' ? ['-NoProfile', '-Command', command] : ['-c', command];
    const child = spawn(shell, shellArgs, {
      cwd,
      env: buildSafeCommandEnv(),
      windowsHide: true,
    });

    const id = `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const entry: InternalProcessEntry = {
      id,
      kind: 'command',
      label: command.slice(0, 80),
      command,
      cwd,
      pid: child.pid,
      startedAt: Date.now(),
      running: true,
      status: 'running',
      child,
      logTail: '',
    };
    this.entries.set(id, entry);

    const capture = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      entry.logTail = (entry.logTail + text).slice(-8000);
      if (!entry.url) {
        const match = entry.logTail.match(LOCAL_URL_RE);
        if (match) {
          entry.url = match[0].replace('0.0.0.0', '127.0.0.1');
          entry.port = Number(match[1]);
        }
      }
    };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.on('close', (code) => {
      if (entry.running) {
        entry.running = false;
        entry.exitCode = code;
        entry.status = code === 0 || code === null ? 'stopped' : 'failed';
        entry.exitReason = code === 0 || code === null ? 'Process exited' : `Exited with code ${code}`;
        this.onStopped?.({
          processId: id,
          status: entry.status,
          exitCode: code,
          reason: entry.exitReason,
        });
      }
    });

    await new Promise<void>((resolve) => {
      const start = Date.now();
      const poll = setInterval(() => {
        if (entry.url || !entry.running || Date.now() - start >= 1500) {
          clearInterval(poll);
          resolve();
        }
      }, 100);
    });

    const { server: _s, child: _c, relativePath: _r, command: _cmd, ...info } = entry;
    return { info, output: entry.logTail || `Started background process ${id}` };
  }

  async stop(processId: string): Promise<boolean> {
    const entry = this.entries.get(processId);
    if (!entry) return false;
    entry.running = false;
    entry.status = 'stopped';
    entry.exitCode = 0;
    entry.exitReason = 'Stopped by user';
    if (entry.server) {
      entry.server.closeAllConnections?.();
      await new Promise<void>((resolve) => entry.server!.close(() => resolve()));
    }
    if (entry.child && !entry.child.killed) {
      entry.child.kill();
    }
    this.onStopped?.({
      processId,
      status: 'stopped',
      exitCode: 0,
      reason: 'Stopped by user',
    });
    return true;
  }

  async restart(processId: string): Promise<ActiveProcessInfo | null> {
    const entry = this.entries.get(processId);
    if (!entry) return null;
    await this.stop(processId);
    if (entry.kind === 'serve') {
      return await this.startStaticServer(entry.cwd, '.');
    }
    if (entry.command) {
      const res = await this.startBackgroundCommand(entry.command, entry.cwd);
      return res.info;
    }
    return null;
  }

  stopAll(): void {
    for (const entry of this.entries.values()) {
      entry.running = false;
      try {
        entry.server?.closeAllConnections?.();
        entry.server?.close();
      } catch {
        // ignore
      }
      try {
        if (entry.child && !entry.child.killed) {
          entry.child.kill();
        }
      } catch {
        // ignore
      }
    }
    this.entries.clear();
  }
}
