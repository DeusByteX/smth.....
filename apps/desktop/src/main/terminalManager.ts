import { spawn, type ChildProcess } from 'node:child_process';
import { buildSafeCommandEnv } from '@omni/engine';

interface TerminalSession {
  id: string;
  cwd: string;
  proc: ChildProcess;
}

export class TerminalManager {
  private readonly sessions = new Map<string, TerminalSession>();
  private readonly onData: (id: string, chunk: string) => void;
  private readonly onExit: (id: string, code: number | null) => void;

  constructor(options: {
    onData: (id: string, chunk: string) => void;
    onExit: (id: string, code: number | null) => void;
  }) {
    this.onData = options.onData;
    this.onExit = options.onExit;
  }

  create(cwd: string): { id: string; cwd: string } {
    const id = `term-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const shell = process.platform === 'win32' ? 'powershell.exe' : 'sh';
    const args = process.platform === 'win32' ? ['-NoLogo', '-NoProfile'] : [];
    const proc = spawn(shell, args, {
      cwd,
      env: buildSafeCommandEnv(),
      windowsHide: true,
    });

    proc.stdout.on('data', (d: Buffer) => this.onData(id, d.toString('utf8')));
    proc.stderr.on('data', (d: Buffer) => this.onData(id, d.toString('utf8')));
    proc.on('close', (code) => {
      this.sessions.delete(id);
      this.onExit(id, code);
    });

    this.sessions.set(id, { id, cwd, proc });
    return { id, cwd };
  }

  write(id: string, data: string): boolean {
    const s = this.sessions.get(id);
    if (!s || !s.proc.stdin || !s.proc.stdin.writable) return false;
    s.proc.stdin.write(data);
    return true;
  }

  kill(id: string): boolean {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.proc.kill();
    this.sessions.delete(id);
    return true;
  }

  killAll(): void {
    for (const s of this.sessions.values()) {
      try {
        s.proc.kill();
      } catch {
        // ignore
      }
    }
    this.sessions.clear();
  }
}
