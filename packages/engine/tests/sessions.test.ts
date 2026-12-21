import { describe, expect, it } from 'vitest';
import type { KeyValueStore } from '../src/history';
import { formatRelativeAge, SessionStore } from '../src/sessions';

function createMemoryStore(): KeyValueStore {
	const data = new Map<string, unknown>();
	return {
		get<T>(key: string): T | undefined {
			return data.get(key) as T | undefined;
		},
		async update(key: string, value: unknown): Promise<void> {
			data.set(key, value);
		},
	};
}

describe('SessionStore & formatRelativeAge', () => {
	it('formats relative ages compactly', () => {
		const now = 1_700_000_000_000;
		expect(formatRelativeAge(now - 10_000, now)).toBe('now');
		expect(formatRelativeAge(now - 5 * 60_000, now)).toBe('5m');
		expect(formatRelativeAge(now - 3 * 3600_000, now)).toBe('3h');
		expect(formatRelativeAge(now - 2 * 86_400_000, now)).toBe('2d');
	});

	it('groups sessions by project and tracks active session', async () => {
		const store = new SessionStore(createMemoryStore());
		const s1 = await store.createSession({
			projectPath: 'C:/repo/alpha',
			name: 'init-api',
			gitInfo: { branch: 'main', commit: 'abc1234' },
			nowMs: 1000,
		});
		const s2 = await store.createSession({
			projectPath: 'C:/repo/alpha',
			name: 'fix-auth',
			gitInfo: { branch: 'feat/auth', commit: 'def5678' },
			nowMs: 2000,
		});
		await store.createSession({
			projectPath: 'C:/repo/beta',
			name: 'docs',
			gitInfo: { branch: 'main', commit: '999aaaa' },
			nowMs: 1500,
		});

		const groups = store.getProjectGroups();
		expect(groups).toHaveLength(2);
		const alpha = groups.find((g) => g.projectPath === 'C:/repo/alpha')!;
		expect(alpha.sessions.map((s) => s.id)).toEqual([s2.id, s1.id]);
		expect(alpha.sessions[0].gitBranch).toBe('feat/auth');
		expect(alpha.sessions[0].gitCommit).toBe('def5678');

		await store.setActiveSessionId(s1.id);
		expect(store.getActiveSessionId()).toBe(s1.id);
	});
});
