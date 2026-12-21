import { describe, expect, it } from 'vitest';
import {
	createInitialActivityState,
	reduceEngineEvent,
	updateActivityFileStatus,
	upsertActivityFile,
} from '../src/activityState';

describe('Activity state reducer', () => {
	it('maps engine events into timeline, tools, tasks, and counters with secret redaction', () => {
		const secret = 'sk-proj-1234567890abcdef1234567890';
		let state = createInitialActivityState();

		state = reduceEngineEvent(state, { type: 'turn:start', turnId: 'turn-123456', timestamp: 1000 });
		state = reduceEngineEvent(state, { type: 'stream:delta', turnId: 'turn-123456', delta: 'Hello world!' }, { nowMs: 1010 });
		state = reduceEngineEvent(state, { type: 'stream:delta', turnId: 'turn-123456', delta: ' More text.' }, { nowMs: 1020 });
		state = reduceEngineEvent(
			state,
			{
				type: 'tool:start',
				turnId: 'turn-123456',
				toolCallId: 'tc-plan',
				name: 'update_plan',
				args: {
					tasks: [
						{ title: 'Inspect files', status: 'done' },
						{ title: 'Build panel', status: 'in_progress' },
					],
				},
			},
			{ nowMs: 1030 }
		);
		state = reduceEngineEvent(
			state,
			{
				type: 'tool:start',
				turnId: 'turn-123456',
				toolCallId: 'tc-read',
				name: 'read_file',
				args: { path: 'env.txt', token: secret },
			},
			{ nowMs: 1040, secretsToRedact: [secret] }
		);
		state = reduceEngineEvent(
			state,
			{
				type: 'tool:result',
				turnId: 'turn-123456',
				toolCallId: 'tc-read',
				name: 'read_file',
				ok: true,
				output: `API_KEY=${secret}`,
				durationMs: 15,
			},
			{ nowMs: 1055, secretsToRedact: [secret] }
		);
		state = reduceEngineEvent(
			state,
			{
				type: 'turn:end',
				turnId: 'turn-123456',
				status: 'completed',
				durationMs: 500,
				steps: 2,
			},
			{ nowMs: 1500 }
		);

		expect(state.counters.turns).toBe(1);
		expect(state.counters.toolCalls).toBe(2);
		expect(state.counters.tokens).toBeGreaterThan(0);
		expect(state.tasks).toEqual([
			{ title: 'Inspect files', status: 'done' },
			{ title: 'Build panel', status: 'in_progress' },
		]);
		const readTool = state.tools.find((t) => t.id === 'tc-read')!;
		expect(readTool.status).toBe('ok');
		expect(readTool.durationMs).toBe(15);
		expect(readTool.argsSummary).not.toContain(secret);
		expect(readTool.output).not.toContain(secret);
		// Consecutive stream:delta events coalesced to one timeline row.
		expect(state.timeline.filter((e) => e.type === 'stream:delta')).toHaveLength(1);
	});

	it('tracks touched files and updates status/checkpoint flags', () => {
		let state = createInitialActivityState();
		state = upsertActivityFile(state, {
			editId: 'e1',
			turnId: 't1',
			relativePath: 'src/app.ts',
			status: 'pending',
			hasCheckpoint: false,
		});
		expect(state.counters.files).toBe(1);
		expect(state.files[0].status).toBe('pending');

		state = updateActivityFileStatus(state, 'e1', 'accepted', true);
		expect(state.files[0].status).toBe('accepted');
		expect(state.files[0].hasCheckpoint).toBe(true);
	});
});
