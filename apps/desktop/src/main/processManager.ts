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
  startedAt: number;
  running: boolean;
}

interface InternalProcessEntry extends ActiveProcessInfo {
  server?: http.Server;
  child?: ChildProcess;
  outputTail: string;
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

const LOCAL_URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d+(?:\/[^\s"'<>]*)?/i;

export class ActiveProcessManager {
  private readonly entries = new Map<string, InternalProcessEntry>();
  private readonly onStopped?: (processId: string) => void;

  constructor(options?: { onStopped?: (processId: string) => void }) {
    this.onStopped = options?.onStopped;
  }

  list(): ActiveProcessInfo[] {
    return Array.from(this.entries.values()).map(({ server: _s, child: _c, outputTail: _o, ...info }) => info);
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
      url,
      startedAt: Date.now(),
      running: true,
      server,
      outputTail: `Serving ${rootDir} at ${url}`,
    };
    this.entries.set(id, entry);
    server.on('close', () => {
      entry.running = false;
      this.onStopped?.(id);
    });

    const { server: _s, child: _c, outputTail: _o, ...info } = entry;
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
      label: command.slice(0, 60),
      cwd,
      startedAt: Date.now(),
      running: true,
      child,
      outputTail: '',
    };
    this.entries.set(id, entry);

    const capture = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      entry.outputTail = (entry.outputTail + text).slice(-8000);
      if (!entry.url) {
        const match = entry.outputTail.match(LOCAL_URL_RE);
        if (match) {
          entry.url = match[0].replace('0.0.0.0', '127.0.0.1');
        }
      }
    };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.on('close', () => {
      entry.running = false;
      this.onStopped?.(id);
    });

    // Wait briefly (up to 1500ms) for a dev server URL to appear in output
    await new Promise<void>((resolve) => {
      const start = Date.now();
      const poll = setInterval(() => {
        if (entry.url || !entry.running || Date.now() - start >= 1500) {
          clearInterval(poll);
          resolve();
        }
      }, 100);
    });

    const { server: _s, child: _c, outputTail, ...info } = entry;
    return { info, output: outputTail || `Started background process ${id}` };
  }

  async stop(processId: string): Promise<boolean> {
    const entry = this.entries.get(processId);
    if (!entry) return false;
    entry.running = false;
    if (entry.server) {
      entry.server.closeAllConnections?.();
      await new Promise<void>((resolve) => entry.server!.close(() => resolve()));
    }
    if (entry.child && !entry.child.killed) {
      entry.child.kill();
    }
    this.onStopped?.(processId);
    return true;
  }

  stopAll(): void {
    for (const id of Array.from(this.entries.keys())) {
      const entry = this.entries.get(id);
      if (!entry) continue;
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
