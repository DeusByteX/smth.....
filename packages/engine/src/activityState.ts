import { redactSecrets } from './shared/redact';
import type { EngineEvent } from './shared/types';

export interface ActivityTimelineEntry {
	id: string;
	timestamp: number;
	type: EngineEvent['type'];
	summary: string;
}

export interface ActivityToolEntry {
	id: string;
	name: string;
	argsSummary: string;
	status: 'running' | 'ok' | 'error';
	durationMs?: number;
	output?: string;
}

export interface ActivityTaskItem {
	title: string;
	status: 'pending' | 'in_progress' | 'done';
}

export interface ActivityFileEntry {
	editId: string;
	turnId: string;
	relativePath: string;
	status: 'pending' | 'accepted' | 'rejected' | 'conflict' | 'cancelled';
	hasCheckpoint: boolean;
}

export interface ActivityCounters {
	turns: number;
	toolCalls: number;
	files: number;
	tokens: number;
}

export interface ActivityPanelState {
	timeline: ActivityTimelineEntry[];
	tools: ActivityToolEntry[];
	tasks: ActivityTaskItem[];
	files: ActivityFileEntry[];
	counters: ActivityCounters;
	lastTurnId?: string;
	lastTurnHasCheckpoint: boolean;
}

export function createInitialActivityState(): ActivityPanelState {
	return {
		timeline: [],
		tools: [],
		tasks: [],
		files: [],
		counters: { turns: 0, toolCalls: 0, files: 0, tokens: 0 },
		lastTurnHasCheckpoint: false,
	};
}

function summarizeArgs(args: Record<string, unknown>, secrets: string[]): string {
	const raw = JSON.stringify(args ?? {});
	const safe = redactSecrets(raw, secrets);
	return safe.length > 90 ? `${safe.slice(0, 90)}…` : safe;
}

function extractTasksFromArgs(args: Record<string, unknown>): ActivityTaskItem[] | null {
	const raw = args.tasks ?? args.steps ?? args.items;
	if (!Array.isArray(raw)) return null;
	const items: ActivityTaskItem[] = [];
	for (const entry of raw) {
		if (!entry || typeof entry !== 'object') continue;
		const rec = entry as Record<string, unknown>;
		const title = typeof rec.title === 'string' ? rec.title.trim() : '';
		if (!title) continue;
		const status = rec.status === 'done' || rec.status === 'in_progress' ? rec.status : 'pending';
		items.push({ title, status });
	}
	return items;
}

/**
 * Pure reducer mapping existing `AgentEngine` events (`turn:start`, `stream:delta`,
 * `tool:start`, `tool:result`, `turn:end`) to Activity panel state.
 * Does not require any engine API changes.
 */
export function reduceEngineEvent(
	state: ActivityPanelState,
	event: EngineEvent,
	options?: { nowMs?: number; secretsToRedact?: string[] }
): ActivityPanelState {
	const now = options?.nowMs ?? Date.now();
	const secrets = options?.secretsToRedact ?? [];

	switch (event.type) {
		case 'turn:start': {
			const timeline: ActivityTimelineEntry[] = [
				...state.timeline,
				{
					id: `ts-${event.turnId}-${state.timeline.length}`,
					timestamp: event.timestamp || now,
					type: 'turn:start' as const,
					summary: `turn started (${event.turnId.slice(0, 8)})`,
				},
			].slice(-200);
			return {
				...state,
				timeline,
				lastTurnId: event.turnId,
				lastTurnHasCheckpoint: false,
				counters: { ...state.counters, turns: state.counters.turns + 1 },
			};
		}

		case 'stream:delta': {
			const approxTokens = Math.max(0, Math.ceil(event.delta.length / 4));
			const prev = state.timeline[state.timeline.length - 1];
			// Coalesce consecutive stream:delta entries into a single timeline row for readability.
			const timeline =
				prev && prev.type === 'stream:delta'
					? [
							...state.timeline.slice(0, -1),
							{ ...prev, timestamp: now, summary: `streaming (+${approxTokens} tok)` },
						]
					: [
							...state.timeline,
							{
								id: `sd-${event.turnId}-${state.timeline.length}`,
								timestamp: now,
								type: 'stream:delta' as const,
								summary: 'streaming response',
							},
						].slice(-200);
			return {
				...state,
				timeline,
				counters: { ...state.counters, tokens: state.counters.tokens + approxTokens },
			};
		}

		case 'tool:start': {
			const argsSummary = summarizeArgs(event.args, secrets);
			const nextTasks = event.name === 'update_plan' ? extractTasksFromArgs(event.args) : null;
			const tool: ActivityToolEntry = {
				id: event.toolCallId,
				name: event.name,
				argsSummary,
				status: 'running',
			};
			const timeline: ActivityTimelineEntry[] = [
				...state.timeline,
				{
					id: `tstart-${event.toolCallId}`,
					timestamp: now,
					type: 'tool:start' as const,
					summary: `$ ${event.name} ${argsSummary}`,
				},
			].slice(-200);
			return {
				...state,
				timeline,
				tools: [...state.tools, tool].slice(-100),
				tasks: nextTasks ?? state.tasks,
				counters: { ...state.counters, toolCalls: state.counters.toolCalls + 1 },
			};
		}

		case 'tool:result': {
			const safeOutput = redactSecrets(event.output, secrets);
			const tools = state.tools.map((t) =>
				t.id === event.toolCallId
					? { ...t, status: (event.ok ? 'ok' : 'error') as 'ok' | 'error', durationMs: event.durationMs, output: safeOutput }
					: t
			);
			const timeline: ActivityTimelineEntry[] = [
				...state.timeline,
				{
					id: `tres-${event.toolCallId}`,
					timestamp: now,
					type: 'tool:result' as const,
					summary: `${event.name} ${event.ok ? 'ok' : 'error'} (${event.durationMs}ms)`,
				},
			].slice(-200);
			return { ...state, timeline, tools };
		}

		case 'turn:end': {
			const timeline: ActivityTimelineEntry[] = [
				...state.timeline,
				{
					id: `te-${event.turnId}`,
					timestamp: now,
					type: 'turn:end' as const,
					summary: `turn ${event.status} (${event.steps} step${event.steps === 1 ? '' : 's'}, ${event.durationMs}ms)`,
				},
			].slice(-200);
			return { ...state, timeline };
		}

		default:
			return state;
	}
}

export function upsertActivityFile(
	state: ActivityPanelState,
	file: ActivityFileEntry
): ActivityPanelState {
	const idx = state.files.findIndex((f) => f.editId === file.editId);
	const files =
		idx >= 0 ? state.files.map((f, i) => (i === idx ? file : f)) : [...state.files, file];
	return {
		...state,
		files,
		counters: { ...state.counters, files: files.length },
	};
}

export function updateActivityFileStatus(
	state: ActivityPanelState,
	editId: string,
	status: ActivityFileEntry['status'],
	hasCheckpoint?: boolean
): ActivityPanelState {
	const files = state.files.map((f) =>
		f.editId === editId
			? { ...f, status, ...(hasCheckpoint !== undefined ? { hasCheckpoint } : {}) }
			: f
	);
	return { ...state, files };
}
