import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	createSessionWorktree,
	inspectWorktreeStatus,
	isGitRepo,
	listBranches,
	mergeSessionBranch,
	removeSessionWorktree,
	runGit,
} from '../src/gitWorktree';

describe('gitWorktree (real temp git repo)', () => {
	let repoDir: string;
	let nonGitDir: string;

	beforeEach(() => {
		repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-wt-repo-'));
		nonGitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-wt-plain-'));

		runGit(repoDir, ['init', '-b', 'main']);
		runGit(repoDir, ['config', 'user.email', 'test@omni-code.local']);
		runGit(repoDir, ['config', 'user.name', 'Omni Test']);
		fs.writeFileSync(path.join(repoDir, 'README.md'), 'init\n', 'utf8');
		runGit(repoDir, ['add', '.']);
		runGit(repoDir, ['commit', '-m', 'initial']);
	});

	afterEach(() => {
		fs.rmSync(repoDir, { recursive: true, force: true });
		fs.rmSync(nonGitDir, { recursive: true, force: true });
	});

	it('marks non-git folders as no isolation', () => {
		expect(isGitRepo(nonGitDir)).toBe(false);
		const wt = createSessionWorktree({
			projectPath: nonGitDir,
			sessionName: 'plain',
			shortId: 'abcd1234',
		});
		expect(wt.isolated).toBe(false);
		expect(wt.branch).toBe('no isolation');
		expect(wt.worktreePath).toBe(nonGitDir);
	});

	it('creates isolated worktree under .omni/sessions/<short-id>, excludes .omni/ in .git/info/exclude, detects dirty/unmerged, and merges/removes cleanly', () => {
		expect(isGitRepo(repoDir)).toBe(true);
		expect(listBranches(repoDir)).toContain('main');

		const wt = createSessionWorktree({
			projectPath: repoDir,
			sessionName: 'Refactor Auth!',
			shortId: 'deadbeef',
			baseBranch: 'main',
		});

		expect(wt.isolated).toBe(true);
		expect(wt.branch).toBe('omni/refactor-auth-deadbeef');
		expect(wt.worktreePath).toBe(path.join(repoDir, '.omni', 'sessions', 'deadbeef'));
		expect(fs.existsSync(wt.worktreePath)).toBe(true);

		// .omni/ added to .git/info/exclude, NOT .gitignore
		const excludeText = fs.readFileSync(path.join(repoDir, '.git', 'info', 'exclude'), 'utf8');
		expect(excludeText).toContain('.omni/');
		expect(fs.existsSync(path.join(repoDir, '.gitignore'))).toBe(false);

		// Dirty change detected
		fs.writeFileSync(path.join(wt.worktreePath, 'feature.txt'), 'hello\n', 'utf8');
		let st = inspectWorktreeStatus(repoDir, wt.worktreePath, wt.branch, 'main');
		expect(st.dirty).toBe(true);
		expect(st.unmergedCommits).toBe(0);

		// Commit detected as unmerged
		runGit(wt.worktreePath, ['add', '.']);
		runGit(wt.worktreePath, ['commit', '-m', 'add feature']);
		st = inspectWorktreeStatus(repoDir, wt.worktreePath, wt.branch, 'main');
		expect(st.dirty).toBe(false);
		expect(st.unmergedCommits).toBe(1);

		// Merge and remove cleanly
		expect(mergeSessionBranch(repoDir, wt.branch).ok).toBe(true);
		expect(fs.readFileSync(path.join(repoDir, 'feature.txt'), 'utf8').trim()).toBe('hello');
		expect(removeSessionWorktree(repoDir, wt.worktreePath, wt.branch, false).ok).toBe(true);
		expect(fs.existsSync(wt.worktreePath)).toBe(false);
	});
});
