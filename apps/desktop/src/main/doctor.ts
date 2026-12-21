import os from 'node:os';
import { safeStorage } from 'electron';
import type { ProviderRecord } from '../shared/desktopTypes';
import {
  checkPathWritable,
  classifyClockSkew,
  detectGit,
  detectShells,
  sanitizeDiagnosticsReport,
} from './robustness';

export interface DoctorCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  summary: string;
  suggestion?: string;
}

export interface DoctorReport {
  ranAt: number;
  checks: DoctorCheck[];
  reportText: string;
}

export async function runDoctorChecks(input: {
  appVersion: string;
  userDataDir: string;
  providers: ProviderRecord[];
}): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];

  // 1. User-data folder write access
  const writable = checkPathWritable(input.userDataDir);
  checks.push({
    id: 'userdata-write',
    label: 'User-data folder write access',
    status: writable.ok ? 'pass' : 'fail',
    summary: writable.ok ? 'Writable' : writable.error ?? 'Not writable',
    suggestion: writable.ok
      ? undefined
      : 'Check folder permissions or antivirus controlled folder access.',
  });

  // 2. Secure storage (safeStorage / DPAPI)
  const ssOk = safeStorage.isEncryptionAvailable();
  checks.push({
    id: 'secure-storage',
    label: 'OS Keychain (safeStorage)',
    status: ssOk ? 'pass' : 'warn',
    summary: ssOk ? 'Available (Windows DPAPI)' : 'Unavailable',
    suggestion: ssOk
      ? undefined
      : 'API keys cannot be encrypted right now; verify your Windows user profile.',
  });

  // 3. Git presence
  const git = detectGit();
  checks.push({
    id: 'git',
    label: 'Git CLI',
    status: git.ok ? 'pass' : 'warn',
    summary: git.ok ? git.version ?? 'Installed' : 'git not found on PATH',
    suggestion: git.ok
      ? undefined
      : 'Install Git for Windows (https://git-scm.com/download/win) for branch & worktree features.',
  });

  // 4. Bundled ripgrep
  const rgPath = process.env.OMNI_RG_PATH;
  checks.push({
    id: 'ripgrep',
    label: 'Ripgrep search binary',
    status: rgPath ? 'pass' : 'warn',
    summary: rgPath ? 'Bundled ripgrep resolved' : 'OMNI_RG_PATH not set',
    suggestion: rgPath ? undefined : 'Project search will fall back or reinstall @vscode/ripgrep.',
  });

  // 5. Shell detection
  const shells = detectShells();
  checks.push({
    id: 'shells',
    label: 'Available shells',
    status: shells.length > 0 ? 'pass' : 'fail',
    summary: shells.length > 0 ? shells.map((s) => s.label).join(', ') : 'No shell detected',
    suggestion: shells.length > 0 ? undefined : 'Verify PowerShell or cmd.exe is accessible.',
  });

  // 6. Internet reachability & clock skew (using a fast public HEAD/GET Date header check)
  let netStatus: DoctorCheck = {
    id: 'network',
    label: 'Internet & clock check',
    status: 'warn',
    summary: 'Could not reach probe host (offline or behind proxy)',
    suggestion: 'Check network/proxy settings if you use cloud providers.',
  };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch('https://openrouter.ai/api/v1/models', {
        method: 'GET',
        signal: controller.signal,
      });
      const skew = classifyClockSkew(res.headers.get('date'));
      netStatus = {
        id: 'network',
        label: 'Internet & clock check',
        status: skew.skewed ? 'warn' : 'pass',
        summary: skew.skewed
          ? `Reachable (HTTP ${res.status}), ${skew.message}`
          : `Reachable (HTTP ${res.status}). ${skew.message}`,
        suggestion: skew.skewed
          ? 'Sync Windows Date & Time in System Settings.'
          : undefined,
      };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Keep warning status above
  }
  checks.push(netStatus);

  // 7. Configured providers summary
  if (input.providers.length === 0) {
    checks.push({
      id: 'providers',
      label: 'Configured providers',
      status: 'warn',
      summary: 'No providers configured yet',
      suggestion: 'Open Settings > Models & Providers to add a provider.',
    });
  } else {
    for (const p of input.providers) {
      checks.push({
        id: `provider-${p.id}`,
        label: `Provider: ${p.name}`,
        status: p.lastStatus === 'connected' ? 'pass' : p.lastStatus === 'error' ? 'warn' : 'warn',
        summary:
          p.lastStatus === 'connected'
            ? `Connected (${p.models.length} models)`
            : p.lastStatus === 'error'
              ? `Last test failed (${p.lastError ?? 'see Details'})`
              : `Not tested yet (${p.models.length} models)`,
        suggestion:
          p.lastStatus === 'connected'
            ? undefined
            : 'Open Models & Providers and click Test Connection.',
      });
    }
  }

  const lines = [
    `Omni-Code Diagnostics Report`,
    `App: ${input.appVersion}`,
    `Platform: ${os.platform()} ${os.release()} (${os.arch()})`,
    `Electron: ${process.versions.electron}`,
    `Node: ${process.versions.node}`,
    `Generated: ${new Date().toISOString()}`,
    '',
    ...checks.map((c) => `[${c.status.toUpperCase()}] ${c.label}: ${c.summary}`),
  ].join('\n');

  return {
    ranAt: Date.now(),
    checks,
    reportText: sanitizeDiagnosticsReport(lines),
  };
}
