import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { maskSensitiveIds } from './diagnosis';

export interface ClockSkewResult {
  skewed: boolean;
  skewMs: number;
  message: string;
}

export function classifyClockSkew(dateHeader: string | null | undefined, nowMs = Date.now()): ClockSkewResult {
  if (!dateHeader) {
    return { skewed: false, skewMs: 0, message: 'No server Date header returned.' };
  }
  const serverMs = Date.parse(dateHeader);
  if (Number.isNaN(serverMs)) {
    return { skewed: false, skewMs: 0, message: 'Could not parse server Date header.' };
  }
  const skewMs = Math.abs(nowMs - serverMs);
  const skewed = skewMs > 2 * 60 * 1000;
  return {
    skewed,
    skewMs,
    message: skewed
      ? `System clock is skewed by ${Math.round(skewMs / 60000)} minute(s). Signed requests (e.g., AWS Bedrock) and tokens may fail.`
      : 'System clock matches server time.',
  };
}

export function parseRetryAfterMs(headerVal: string | null | undefined): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(60_000, Number(trimmed) * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, Math.min(60_000, parsedDate - Date.now()));
  }
  return null;
}

export function computeBackoffMs(attempt: number, retryAfterHeader?: string | null): number {
  const fromHeader = parseRetryAfterMs(retryAfterHeader);
  if (fromHeader !== null && fromHeader > 0) {
    return fromHeader;
  }
  const base = Math.min(30_000, 500 * Math.pow(2, Math.max(0, attempt - 1)));
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(30_000, base + jitter);
}

export function formatProviderStatusText(modelsFetched: number, verifiedForChat: number): string {
  return `Connected. ${modelsFetched} models fetched. ${verifiedForChat} verified for chat.`;
}

export function checkPathWritable(dirPath: string): { ok: boolean; error?: string } {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.omni-write-check-${Date.now()}.tmp`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return { ok: true };
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    const msg =
      code === 'EACCES' || code === 'EPERM' || code === 'EROFS'
        ? `Folder is read-only or lacks write permission (${code}).`
        : err instanceof Error
          ? err.message
          : String(err);
    return { ok: false, error: msg };
  }
}

export function formatLocalServerHint(presetIdOrUrl: string): string {
  const lower = presetIdOrUrl.toLowerCase();
  if (lower.includes('ollama') || lower.includes(':11434')) {
    return 'Ollama is not running. Start it with `ollama serve` (or launch the Ollama desktop app).';
  }
  if (lower.includes('lmstudio') || lower.includes(':1234')) {
    return 'LM Studio server is not running. Open LM Studio and click Start Local Server.';
  }
  if (lower.includes('llamacpp') || lower.includes('llama')) {
    return 'llama.cpp server is not running. Start `llama-server -m <model.gguf>` on the configured port.';
  }
  if (lower.includes('vllm') || lower.includes(':8000')) {
    return 'vLLM server is not running. Start `vllm serve <model>` on the configured port.';
  }
  return 'Local model server is not reachable. Make sure it is running on the configured host and port.';
}

export interface DetectedShell {
  id: string;
  label: string;
  command: string;
}

function commandExists(cmd: string): boolean {
  try {
    execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', [cmd], {
      windowsHide: true,
      stdio: 'ignore',
      timeout: 3000,
    });
    return true;
  } catch {
    return false;
  }
}

export function detectShells(): DetectedShell[] {
  const found: DetectedShell[] = [];
  if (process.platform === 'win32') {
    if (commandExists('powershell.exe')) {
      found.push({ id: 'powershell5', label: 'Windows PowerShell 5.1', command: 'powershell.exe' });
    }
    if (commandExists('pwsh.exe')) {
      found.push({ id: 'pwsh', label: 'PowerShell 7+', command: 'pwsh.exe' });
    }
    if (commandExists('cmd.exe')) {
      found.push({ id: 'cmd', label: 'Command Prompt', command: 'cmd.exe' });
    }
    const gitBash = 'C:\\Program Files\\Git\\bin\\bash.exe';
    if (fs.existsSync(gitBash)) {
      found.push({ id: 'git-bash', label: 'Git Bash', command: gitBash });
    }
    if (commandExists('wsl.exe')) {
      found.push({ id: 'wsl', label: 'WSL', command: 'wsl.exe' });
    }
  } else {
    found.push({ id: 'sh', label: 'Shell', command: process.env.SHELL || '/bin/sh' });
  }
  return found;
}

export function detectGit(): { ok: boolean; version?: string } {
  try {
    const out = execFileSync('git', ['--version'], {
      windowsHide: true,
      encoding: 'utf8',
      timeout: 3000,
    }).trim();
    return { ok: true, version: out };
  } catch {
    return { ok: false };
  }
}

export function sanitizeDiagnosticsReport(text: string): string {
  return maskSensitiveIds(text)
    .replace(/(Bearer\s+)[A-Za-z0-9._\-+/=]+/gi, '$1<masked>')
    .replace(/\b(sk-ant-|sk-or-|sk-proj-|sk-|nvapi-|gsk_|AIza|hf_|github_pat_|ghp_)[A-Za-z0-9_\-]{6,}/gi, '$1<masked>')
    .replace(/([A-Za-z]:\\Users\\)[^\\/\r\n]+/gi, '$1<user>')
    .replace(/(\/Users\/)[^/\r\n]+/g, '$1<user>')
    .replace(/(\/home\/)[^/\r\n]+/g, '$1<user>');
}
