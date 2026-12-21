import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getGitBranches, isGitRepo, switchGitBranch } from '../src/main/git';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): void {
  execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe' });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('git branch helper', () => {
  it('handles non-git directories cleanly', async () => {
    const dir = makeTempDir('omni-nogit-');
    expect(await isGitRepo(dir)).toBe(false);
    const info = await getGitBranches(dir);
    expect(info).toEqual({ isRepo: false, current: null, branches: [], dirty: false });
    const sw = await switchGitBranch(dir, 'main');
    expect(sw.ok).toBe(false);
    expect(sw.error).toMatch(/not a git repository/i);
  });

  it('lists branches, switches when clean, and blocks switch when dirty', async () => {
    const dir = makeTempDir('omni-git-');
    git(dir, ['init', '-b', 'main']);
    git(dir, ['config', 'user.email', 'test@omni.local']);
    git(dir, ['config', 'user.name', 'Omni Test']);
    fs.writeFileSync(path.join(dir, 'README.md'), 'hello\n', 'utf8');
    git(dir, ['add', 'README.md']);
    git(dir, ['commit', '-m', 'init']);
    git(dir, ['checkout', '-b', 'feature/step2']);
    git(dir, ['checkout', 'main']);

    const cleanInfo = await getGitBranches(dir);
    expect(cleanInfo.isRepo).toBe(true);
    expect(cleanInfo.current).toBe('main');
    expect(cleanInfo.dirty).toBe(false);
    expect(cleanInfo.branches).toContain('main');
    expect(cleanInfo.branches).toContain('feature/step2');

    // Switch succeeds when clean
    const okSwitch = await switchGitBranch(dir, 'feature/step2');
    expect(okSwitch).toEqual({ ok: true, branch: 'feature/step2' });
    expect((await getGitBranches(dir)).current).toBe('feature/step2');

    // Dirty tree blocks branch switch with clear error
    fs.writeFileSync(path.join(dir, 'README.md'), 'modified\n', 'utf8');
    const blocked = await switchGitBranch(dir, 'main');
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/uncommitted changes/i);
  });

  it('rejects invalid branch names', async () => {
    const dir = makeTempDir('omni-git-invalid-');
    git(dir, ['init', '-b', 'main']);
    const res = await switchGitBranch(dir, '--help');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/invalid branch/i);
  });
});
