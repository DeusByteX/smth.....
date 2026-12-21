import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import type { GitBranchesResult, GitSwitchResult } from '../shared/desktopTypes';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 10_000;

async function runGit(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    timeout: GIT_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
  return {
    stdout: typeof stdout === 'string' ? stdout : String(stdout),
    stderr: typeof stderr === 'string' ? stderr : String(stderr),
  };
}

export async function isGitRepo(rootPath: string): Promise<boolean> {
  if (!fs.existsSync(rootPath)) return false;
  try {
    const { stdout } = await runGit(rootPath, ['rev-parse', '--is-inside-work-tree']);
    return stdout.trim() === 'true';
  } catch {
    return false;
  }
}

export async function isWorkingTreeDirty(rootPath: string): Promise<boolean> {
  const { stdout } = await runGit(rootPath, ['status', '--porcelain']);
  return stdout.trim().length > 0;
}

export async function getGitBranches(rootPath: string): Promise<GitBranchesResult> {
  if (!(await isGitRepo(rootPath))) {
    return { isRepo: false, current: null, branches: [], dirty: false };
  }

  let current: string | null = null;
  try {
    const res = await runGit(rootPath, ['symbolic-ref', '--short', 'HEAD']);
    current = res.stdout.trim() || null;
  } catch {
    try {
      const res = await runGit(rootPath, ['rev-parse', '--short', 'HEAD']);
      const sha = res.stdout.trim();
      current = sha ? `detached:${sha}` : null;
    } catch {
      current = null;
    }
  }

  let branches: string[] = [];
  try {
    const res = await runGit(rootPath, [
      'for-each-ref',
      '--format=%(refname:short)',
      'refs/heads',
    ]);
    branches = res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    branches = [];
  }

  let dirty = false;
  try {
    dirty = await isWorkingTreeDirty(rootPath);
  } catch {
    dirty = false;
  }

  return { isRepo: true, current, branches, dirty };
}

export async function switchGitBranch(rootPath: string, branch: string): Promise<GitSwitchResult> {
  const target = branch.trim();
  if (!target || target.startsWith('-') || /[\r\n\0]/.test(target)) {
    return { ok: false, error: 'Invalid branch name.' };
  }

  if (!(await isGitRepo(rootPath))) {
    return { ok: false, error: 'This folder is not a git repository.' };
  }

  const info = await getGitBranches(rootPath);
  if (info.current === target) {
    return { ok: true, branch: target };
  }
  if (!info.branches.includes(target)) {
    return { ok: false, error: `Branch "${target}" does not exist locally.` };
  }
  if (info.dirty) {
    return {
      ok: false,
      error: 'Working tree has uncommitted changes. Commit or stash your changes before switching branches.',
    };
  }

  try {
    await runGit(rootPath, ['checkout', target]);
    return { ok: true, branch: target };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Failed to switch branch: ${msg}` };
  }
}
