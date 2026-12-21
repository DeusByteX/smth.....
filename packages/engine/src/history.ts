import { redactSecrets } from './shared/redact';
import type { ChatMessage } from './shared/types';

export interface StoredToolCard {
	id: string;
	name: string;
	args: string;
	status: 'running' | 'ok' | 'error';
	durationMs?: number;
	output?: string;
}

export interface KeyValueStore {
	get<T>(key: string): T | undefined;
	update(key: string, value: unknown): PromiseLike<void> | void;
}

const HISTORY_KEY = 'omni-ai.chatHistory.v1';
const TOOLS_KEY = 'omni-ai.toolCards.v1';
const MAX_STORED_MESSAGES = 200;

/**
 * Persists per-workspace chat history and tool card metadata in extension storage
 * with secret redaction applied before every write.
 */
export class ChatHistoryStore {
	constructor(private readonly store: KeyValueStore) {}

	getMessages(): ChatMessage[] {
		return this.store.get<ChatMessage[]>(HISTORY_KEY) ?? [];
	}

	getToolCards(): StoredToolCard[] {
		return this.store.get<StoredToolCard[]>(TOOLS_KEY) ?? [];
	}

	async appendMessages(messages: ChatMessage[], extraSecrets: string[] = []): Promise<void> {
		const sanitized = messages.map((m) => ({
			...m,
			content: redactSecrets(m.content, extraSecrets),
			...(m.toolCalls
				? {
						toolCalls: m.toolCalls.map((tc) => ({
							...tc,
							arguments: redactSecrets(tc.arguments, extraSecrets),
						})),
					}
				: {}),
		}));

		const next = [...this.getMessages(), ...sanitized].slice(-MAX_STORED_MESSAGES);
		await this.store.update(HISTORY_KEY, next);
	}

	async upsertToolCard(card: StoredToolCard, extraSecrets: string[] = []): Promise<void> {
		const safeCard: StoredToolCard = {
			...card,
			args: redactSecrets(card.args, extraSecrets),
			...(card.output !== undefined ? { output: redactSecrets(card.output, extraSecrets) } : {}),
		};
		const existing = this.getToolCards();
		const idx = existing.findIndex((c) => c.id === safeCard.id);
		const next = idx >= 0
			? existing.map((c, i) => (i === idx ? safeCard : c))
			: [...existing, safeCard].slice(-MAX_STORED_MESSAGES);
		await this.store.update(TOOLS_KEY, next);
	}

	async clear(): Promise<void> {
		await this.store.update(HISTORY_KEY, []);
		await this.store.update(TOOLS_KEY, []);
	}
}
