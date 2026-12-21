import * as fs from 'node:fs';
import * as path from 'node:path';
import { resolveWorkspacePath } from './engine/pathGuard';

export const DEFAULT_CONTEXT_TOKEN_BUDGET = 4000;
export const DEFAULT_AGENTS_RULES_MAX_CHARS = 6000;
export const DEFAULT_ACTIVE_FILE_MAX_CHARS = 8000;
export const DEFAULT_MENTION_MAX_CHARS = 6000;

export interface AgentsRulesInfo {
	found: boolean;
	content: string;
	truncated: boolean;
	tokenEstimate: number;
}

export interface ContextPart {
	label: string;
	text: string;
}

export interface BudgetedContextResult {
	text: string;
	estimatedTokens: number;
	budgetTokens: number;
	truncated: boolean;
	includedLabels: string[];
}

export interface ResolvedMention {
	raw: string;
	kind: 'file' | 'folder';
	target: string;
	ok: boolean;
	content: string;
}

export function estimateTokens(text: string): number {
	if (!text) return 0;
	return Math.ceil(text.length / 4);
}

export function truncateToChars(text: string, maxChars: number): { text: string; truncated: boolean } {
	if (text.length <= maxChars) {
		return { text, truncated: false };
	}
	return {
		text: `${text.slice(0, maxChars)}\n... [truncated]`,
		truncated: true,
	};
}

/**
 * Loads `AGENTS.md` from the workspace root with a strict character cap.
 */
export function loadAgentsRules(
	workspaceRoot: string,
	maxChars = DEFAULT_AGENTS_RULES_MAX_CHARS
): AgentsRulesInfo {
	try {
		const rulesPath = path.join(workspaceRoot, 'AGENTS.md');
		if (!fs.existsSync(rulesPath)) {
			return { found: false, content: '', truncated: false, tokenEstimate: 0 };
		}
		const raw = fs.readFileSync(rulesPath, 'utf8').trim();
		if (!raw) {
			return { found: false, content: '', truncated: false, tokenEstimate: 0 };
		}
		const { text, truncated } = truncateToChars(raw, maxChars);
		return {
			found: true,
			content: text,
			truncated,
			tokenEstimate: estimateTokens(text),
		};
	} catch {
		return { found: false, content: '', truncated: false, tokenEstimate: 0 };
	}
}

const MENTION_REGEX = /@(file|folder):([^\s"'`]+)/g;

/**
 * Resolves `@file:<path>` and `@folder:<path>` mentions inside `workspaceRoot`.
 * Rejects path traversal and symlink escapes cleanly.
 */
export function resolveMentions(
	prompt: string,
	workspaceRoot: string,
	maxPerMentionChars = DEFAULT_MENTION_MAX_CHARS
): { items: ResolvedMention[]; combinedText: string } {
	const items: ResolvedMention[] = [];
	const seen = new Set<string>();

	let match: RegExpExecArray | null;
	MENTION_REGEX.lastIndex = 0;
	while ((match = MENTION_REGEX.exec(prompt)) !== null) {
		const kind = match[1] as 'file' | 'folder';
		const target = match[2].replace(/[,.;:!?)}\]]+$/, '');
		if (!target) continue;
		const key = `${kind}:${target}`;
		if (seen.has(key)) continue;
		seen.add(key);

		try {
			const fullPath = resolveWorkspacePath(workspaceRoot, target);
			if (!fs.existsSync(fullPath)) {
				items.push({ raw: match[0], kind, target, ok: false, content: `Not found: ${target}` });
				continue;
			}
			const stat = fs.statSync(fullPath);
			if (kind === 'file') {
				if (stat.isDirectory()) {
					items.push({ raw: match[0], kind, target, ok: false, content: `${target} is a folder (use @folder:${target}).` });
					continue;
				}
				const raw = fs.readFileSync(fullPath, 'utf8');
				const { text } = truncateToChars(raw, maxPerMentionChars);
				items.push({ raw: match[0], kind, target, ok: true, content: text });
			} else {
				if (!stat.isDirectory()) {
					items.push({ raw: match[0], kind, target, ok: false, content: `${target} is a file (use @file:${target}).` });
					continue;
				}
				const entries = fs
					.readdirSync(fullPath, { withFileTypes: true })
					.filter((e) => e.name !== '.git' && e.name !== 'node_modules')
					.slice(0, 60)
					.map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
				items.push({ raw: match[0], kind, target, ok: true, content: entries.join('\n') || '(empty folder)' });
			}
		} catch (err) {
			items.push({
				raw: match[0],
				kind,
				target,
				ok: false,
				content: err instanceof Error ? err.message : String(err),
			});
		}
	}

	const combinedText = items
		.map((item) => `[${item.raw}]\n${item.content}`)
		.join('\n\n');

	return { items, combinedText };
}

/**
 * Assembles context parts in priority order while capping total estimated tokens.
 */
export function assembleContextWithBudget(
	parts: ContextPart[],
	budgetTokens = DEFAULT_CONTEXT_TOKEN_BUDGET
): BudgetedContextResult {
	const included: string[] = [];
	const includedLabels: string[] = [];
	let usedTokens = 0;
	let truncated = false;

	for (const part of parts) {
		const trimmed = part.text.trim();
		if (!trimmed) continue;

		const section = `## ${part.label}\n${trimmed}`;
		const cost = estimateTokens(section);
		const remainingTokens = budgetTokens - usedTokens;

		if (remainingTokens <= 20) {
			truncated = true;
			break;
		}

		if (cost <= remainingTokens) {
			included.push(section);
			includedLabels.push(part.label);
			usedTokens += cost;
		} else {
			const maxChars = Math.max(80, remainingTokens * 4 - 24);
			const clipped = truncateToChars(section, maxChars);
			included.push(clipped.text);
			includedLabels.push(part.label);
			usedTokens = budgetTokens;
			truncated = true;
			break;
		}
	}

	const text = included.join('\n\n');
	return {
		text,
		estimatedTokens: Math.min(budgetTokens, estimateTokens(text)),
		budgetTokens,
		truncated,
		includedLabels,
	};
}
