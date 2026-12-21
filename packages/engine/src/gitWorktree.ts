import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const DEFAULT_GIT_TIMEOUT_MS = 15_000;

export interface GitCommandResult {
	ok: boolean;
	stdout: string;
	stderr: string;
}

export interface SessionWorktreeInfo {
	isolated: boolean;
	shortId: string;
	branch: string;
	commit: string;
	worktreePath: string;
}

export interface WorktreeStatus {
	dirty: boolean;
	unmergedCommits: number;
}

/**
 * Single safe git command runner: argument arrays only (no shell string concatenation),
 * explicit timeout, hidden window on Windows.
 */
export function runGit(cwd: string, args: string[], timeoutMs = DEFAULT_GIT_TIMEOUT_MS): GitCommandResult {
	try {
		const stdout = execFileSync('git', args, {
			cwd,
			encoding: 'utf8',
			timeout: timeoutMs,
			stdio: ['ignore', 'pipe', 'pipe'],
			windowsHide: true,
		});
		return { ok: true, stdout: stdout.trim(), stderr: '' };
	} catch (err: unknown) {
		const e = err as { stdout?: Buffer | string; stderr?: Buffer | string; message?: string };
		return {
			ok: false,
			stdout: String(e.stdout ?? '').trim(),
			stderr: String(e.stderr ?? e.message ?? '').trim(),
		};
	}
}

export function isGitRepo(projectPath: string): boolean {
	return runGit(projectPath, ['rev-parse', '--is-inside-work-tree']).stdout === 'true';
}

export function listBranches(projectPath: string): string[] {
	const res = runGit(projectPath, ['branch', '--format=%(refname:short)']);
	if (!res.ok || !res.stdout) return [];
	return res.stdout.split(/\r?\n/).map((b) => b.trim()).filter(Boolean);
}

export function sanitizeBranchSegment(name: string): string {
	const cleaned = name
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 32);
	return cleaned || 'session';
}

/**
 * Ensures `.omni/` is listed in `.git/info/exclude` (never modifying the project's `.gitignore`).
 */
export function ensureOmniExcluded(projectPath: string): void {
	const gitDirRes = runGit(projectPath, ['rev-parse', '--git-common-dir']);
	if (!gitDirRes.ok || !gitDirRes.stdout) return;
	const gitDir = path.isAbsolute(gitDirRes.stdout)
		? gitDirRes.stdout
		: path.resolve(projectPath, gitDirRes.stdout);
	const infoDir = path.join(gitDir, 'info');
	const excludeFile = path.join(infoDir, 'exclude');
	fs.mkdirSync(infoDir, { recursive: true });
	const existing = fs.existsSync(excludeFile) ? fs.readFileSync(excludeFile, 'utf8') : '';
	if (!existing.split(/\r?\n/).some((l) => l.trim() === '.omni/' || l.trim() === '.omni')) {
		const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
		fs.writeFileSync(excludeFile, `${existing}${prefix}.omni/\n`, 'utf8');
	}
}

/**
 * Creates an isolated git worktree under `<project>\.omni\sessions\<short-id>`
 * on branch `omni/<session-name>-<short-id>`.
 * For non-git folders, returns `isolated: false` pointing at `projectPath`.
 */
export function createSessionWorktree(params: {
	projectPath: string;
	sessionName: string;
	shortId: string;
	baseBranch?: string;
	linkDependencies?: boolean;
}): SessionWorktreeInfo {
	if (!isGitRepo(params.projectPath)) {
		return {
			isolated: false,
			shortId: params.shortId,
			branch: 'no isolation',
			commit: '-------',
			worktreePath: params.projectPath,
		};
	}

	ensureOmniExcluded(params.projectPath);

	const branch = `omni/${sanitizeBranchSegment(params.sessionName)}-${params.shortId}`;
	const worktreePath = path.join(params.projectPath, '.omni', 'sessions', params.shortId);
	fs.mkdirSync(path.dirname(worktreePath), { recursive: true });

	const startPoint = params.baseBranch?.trim() || 'HEAD';
	const addRes = runGit(params.projectPath, ['worktree', 'add', '-b', branch, worktreePath, startPoint]);
	if (!addRes.ok) {
		throw new Error(`Failed to create git worktree: ${addRes.stderr || addRes.stdout}`);
	}

	if (params.linkDependencies) {
		const srcNodeModules = path.join(params.projectPath, 'node_modules');
		const dstNodeModules = path.join(worktreePath, 'node_modules');
		if (fs.existsSync(srcNodeModules) && !fs.existsSync(dstNodeModules)) {
			try {
				fs.symlinkSync(srcNodeModules, dstNodeModules, process.platform === 'win32' ? 'junction' : 'dir');
			} catch {
				// Non-fatal; user can install locally in worktree
			}
		}
	}

	const commitRes = runGit(worktreePath, ['rev-parse', '--short', 'HEAD']);
	return {
		isolated: true,
		shortId: params.shortId,
		branch,
		commit: commitRes.ok ? commitRes.stdout : '-------',
		worktreePath,
	};
}

/**
 * Checks whether a worktree has uncommitted changes or commits not merged into `baseRef`.
 */
export function inspectWorktreeStatus(projectPath: string, worktreePath: string, branch: string, baseRef = 'HEAD'): WorktreeStatus {
	const statusRes = runGit(worktreePath, ['status', '--porcelain']);
	const dirty = statusRes.ok && statusRes.stdout.length > 0;
	const revRes = runGit(projectPath, ['rev-list', '--count', `${baseRef}..${branch}`]);
	const unmergedCommits = revRes.ok ? Number.parseInt(revRes.stdout, 10) || 0 : 0;
	return { dirty, unmergedCommits };
}

export function mergeSessionBranch(projectPath: string, branch: string): GitCommandResult {
	return runGit(projectPath, ['merge', '--no-ff', branch, '-m', `Merge ${branch}`]);
}

export function removeSessionWorktree(projectPath: string, worktreePath: string, branch: string, force = false): GitCommandResult {
	const args = ['worktree', 'remove'];
	if (force) args.push('--force');
	args.push(worktreePath);
	const rmRes = runGit(projectPath, args);
	if (!rmRes.ok) return rmRes;

	const brArgs = ['branch', force ? '-D' : '-d', branch];
	runGit(projectPath, brArgs);
	return rmRes;
}
