import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { createSessionWorktree, runGit } from './gitWorktree';
import type { KeyValueStore } from './history';

export interface SessionRecord {
	id: string;
	shortId: string;
	name: string;
	projectPath: string;
	projectName: string;
	worktreePath: string;
	isolated: boolean;
	gitBranch: string;
	gitCommit: string;
	createdAt: number;
	updatedAt: number;
}

export interface ProjectGroup {
	projectPath: string;
	projectName: string;
	sessions: SessionRecord[];
}

export interface GitHeadInfo {
	branch: string;
	commit: string;
}

const SESSIONS_KEY = 'omni-ai.sessions.v1';
const ACTIVE_SESSION_KEY = 'omni-ai.activeSessionId.v1';

/**
 * Formats an epoch timestamp as a compact relative age string (e.g. `now`, `4m`, `2h`, `3d`).
 */
export function formatRelativeAge(timestampMs: number, nowMs = Date.now()): string {
	const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
	if (diffSec < 60) return 'now';
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return `${diffMin}m`;
	const diffHr = Math.floor(diffMin / 60);
	if (diffHr < 24) return `${diffHr}h`;
	const diffDay = Math.floor(diffHr / 24);
	return `${diffDay}d`;
}

/**
 * Reads the current git branch and short commit hash for `workspacePath`.
 * Returns `no-git` / `-------` safely when outside a git repo or if git is unavailable.
 */
export function readGitHeadInfo(workspacePath: string): GitHeadInfo {
	const branchRes = runGit(workspacePath, ['rev-parse', '--abbrev-ref', 'HEAD']);
	const commitRes = runGit(workspacePath, ['rev-parse', '--short', 'HEAD']);
	if (!branchRes.ok || !commitRes.ok) {
		return { branch: 'no isolation', commit: '-------' };
	}
	return {
		branch: branchRes.stdout || 'HEAD',
		commit: commitRes.stdout || '-------',
	};
}

/**
 * Stores project-grouped agent sessions in extension storage.
 * Pure TypeScript (no `vscode` imports) for standalone unit testing.
 */
export class SessionStore {
	constructor(private readonly store: KeyValueStore) {}

	listSessions(): SessionRecord[] {
		return this.store.get<SessionRecord[]>(SESSIONS_KEY) ?? [];
	}

	getActiveSessionId(): string | undefined {
		return this.store.get<string>(ACTIVE_SESSION_KEY);
	}

	getActiveSession(): SessionRecord | undefined {
		const activeId = this.getActiveSessionId();
		if (!activeId) return undefined;
		return this.listSessions().find((s) => s.id === activeId);
	}

	async setActiveSessionId(id: string): Promise<void> {
		await this.store.update(ACTIVE_SESSION_KEY, id);
	}

	async removeSession(id: string): Promise<void> {
		const next = this.listSessions().filter((s) => s.id !== id);
		await this.store.update(SESSIONS_KEY, next);
		if (this.getActiveSessionId() === id) {
			await this.store.update(ACTIVE_SESSION_KEY, next[0]?.id ?? '');
		}
	}

	getProjectGroups(): ProjectGroup[] {
		const groups = new Map<string, ProjectGroup>();
		for (const session of this.listSessions()) {
			const existing = groups.get(session.projectPath);
			if (existing) {
				existing.sessions.push(session);
			} else {
				groups.set(session.projectPath, {
					projectPath: session.projectPath,
					projectName: session.projectName,
					sessions: [session],
				});
			}
		}

		for (const g of groups.values()) {
			g.sessions.sort((a, b) => b.updatedAt - a.updatedAt);
		}
		return Array.from(groups.values());
	}

	async createSession(params: {
		projectPath: string;
		name?: string;
		gitInfo?: GitHeadInfo;
		baseBranch?: string;
		useWorktree?: boolean;
		linkDependencies?: boolean;
		nowMs?: number;
	}): Promise<SessionRecord> {
		const now = params.nowMs ?? Date.now();
		const id = crypto.randomUUID();
		const shortId = id.slice(0, 8);
		const projectName = path.basename(params.projectPath) || params.projectPath;
		const count = this.listSessions().filter((s) => s.projectPath === params.projectPath).length;
		const sessionName = params.name?.trim() || `session-${count + 1}`;

		let worktreePath = params.projectPath;
		let isolated = false;
		let git = params.gitInfo;

		if (params.useWorktree) {
			const wt = createSessionWorktree({
				projectPath: params.projectPath,
				sessionName,
				shortId,
				baseBranch: params.baseBranch,
				linkDependencies: params.linkDependencies,
			});
			worktreePath = wt.worktreePath;
			isolated = wt.isolated;
			git = { branch: wt.branch, commit: wt.commit };
		} else if (!git) {
			git = readGitHeadInfo(params.projectPath);
		}

		const record: SessionRecord = {
			id,
			shortId,
			name: sessionName,
			projectPath: params.projectPath,
			projectName,
			worktreePath,
			isolated,
			gitBranch: git.branch,
			gitCommit: git.commit,
			createdAt: now,
			updatedAt: now,
		};

		const next = [record, ...this.listSessions()];
		await this.store.update(SESSIONS_KEY, next);
		await this.store.update(ACTIVE_SESSION_KEY, record.id);
		return record;
	}

	async ensureDefaultSession(projectPath: string, gitInfo?: GitHeadInfo): Promise<SessionRecord> {
		const existing = this.listSessions().filter((s) => s.projectPath === projectPath);
		if (existing.length > 0) {
			const activeId = this.getActiveSessionId();
			return existing.find((s) => s.id === activeId) ?? existing[0];
		}
		return this.createSession({ projectPath, name: 'session-1', gitInfo });
	}
}
