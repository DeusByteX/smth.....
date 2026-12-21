import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { diagnoseProviderError } from '../src/main/diagnosis';
import {
  checkPathWritable,
  classifyClockSkew,
  computeBackoffMs,
  detectShells,
  formatLocalServerHint,
  formatProviderStatusText,
  parseRetryAfterMs,
  sanitizeDiagnosticsReport,
} from '../src/main/robustness';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Environment robustness helpers', () => {
  it('detects clock skew over 2 minutes from response Date header', () => {
    const now = Date.UTC(2026, 11, 21, 10, 0, 0);
    const skewed = new Date(now - 6 * 60 * 1000).toUTCString();
    const okDate = new Date(now - 5000).toUTCString();

    const rSkew = classifyClockSkew(skewed, now);
    expect(rSkew.skewed).toBe(true);
    expect(rSkew.message).toMatch(/clock/i);

    const rOk = classifyClockSkew(okDate, now);
    expect(rOk.skewed).toBe(false);
  });

  it('parses Retry-After (seconds and HTTP date) and computes bounded jittered backoff', () => {
    expect(parseRetryAfterMs('5')).toBe(5000);
    const future = new Date(Date.now() + 3000).toUTCString();
    const parsedDate = parseRetryAfterMs(future);
    expect(parsedDate).toBeGreaterThan(0);
    expect(parsedDate).toBeLessThanOrEqual(4000);

    const b1 = computeBackoffMs(1, '2');
    expect(b1).toBeGreaterThanOrEqual(2000);
    const b2 = computeBackoffMs(2);
    expect(b2).toBeGreaterThanOrEqual(500);
    expect(b2).toBeLessThanOrEqual(30_000);
  });

  it('formats provider status strictly as Connected. N models fetched. M verified for chat.', () => {
    expect(formatProviderStatusText(33, 3)).toBe('Connected. 33 models fetched. 3 verified for chat.');
    expect(formatProviderStatusText(33, 0)).toBe('Connected. 33 models fetched. 0 verified for chat.');
  });

  it('handles paths with spaces and Unicode cleanly', () => {
    const dir = makeTempDir('omni spaces 测试-');
    const check = checkPathWritable(dir);
    expect(check.ok).toBe(true);
  });

  it('provides actionable local server start hints for Ollama, LM Studio, llama.cpp, vLLM', () => {
    expect(formatLocalServerHint('ollama')).toMatch(/ollama serve/i);
    expect(formatLocalServerHint('lmstudio')).toMatch(/LM Studio/i);
    expect(formatLocalServerHint('llamacpp')).toMatch(/llama/i);
    expect(formatLocalServerHint('vllm')).toMatch(/vllm/i);
  });

  it('detects at least one available Windows shell', () => {
    const shells = detectShells();
    expect(shells.length).toBeGreaterThanOrEqual(1);
  });

  it('sanitizes diagnostics reports (no keys, UUIDs, account IDs, or user home paths)', () => {
    const raw = [
      'key=sk-proj-secret1234567890',
      'nvapi-abcdef1234567890',
      'Authorization: Bearer my-bearer-token',
      "Function '12345678-1234-1234-1234-123456789abc': Not found for account 'acct-999'",
      `path=C:\\Users\\alice\\project\\secret.ts`,
    ].join('\n');

    const safe = sanitizeDiagnosticsReport(raw);
    expect(safe).not.toContain('sk-proj-secret1234567890');
    expect(safe).not.toContain('nvapi-abcdef1234567890');
    expect(safe).not.toContain('my-bearer-token');
    expect(safe).not.toContain('12345678-1234-1234-1234-123456789abc');
    expect(safe).not.toContain('acct-999');
    expect(safe).not.toContain('C:\\Users\\alice');
  });
});

describe('Property test over error matrix', () => {
  it('never leaks raw JSON in main message and always supplies a next-step suggestion', () => {
    const cases = [
      { status: 400, body: '{"status":400,"detail":"DEGRADED function cannot be invoked"}' },
      { status: 401, body: '{"status":401,"detail":"Invalid JWT serialization: Missing dot delimiter(s)"}' },
      { status: 402, body: '{"error":"insufficient credits"}' },
      { status: 403, body: '{"error":"forbidden"}' },
      { status: 404, body: '{"error":"not found"}' },
      { status: 429, body: '{"error":"rate limit exceeded"}' },
      { status: 503, body: '{"error":"service unavailable"}' },
      { status: 200, body: '<html><body>Login</body></html>', contentType: 'text/html' },
      { networkError: 'getaddrinfo ENOTFOUND example.invalid' },
      { networkError: 'connect ECONNREFUSED 127.0.0.1:11434' },
      { networkError: 'DEPTH_ZERO_SELF_SIGNED_CERT' },
    ];

    for (const c of cases) {
      const diag = diagnoseProviderError({ ...c, attempts: [] });
      expect(diag.message.length).toBeGreaterThan(5);
      expect(diag.message).not.toContain('{"');
      expect(diag.suggestion.length).toBeGreaterThan(5);
    }
  });
});
