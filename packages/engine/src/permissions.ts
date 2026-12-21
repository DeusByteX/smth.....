import { PathSecurityError, resolveWorkspacePath } from './engine/pathGuard';

export type PermissionDecision = 'allow_once' | 'allow_chat' | 'deny';

export type CommandEvaluation =
	| { action: 'allow' }
	| { action: 'prompt'; command: string; cwd: string }
	| { action: 'deny'; reason: string };

export type WriteEvaluation =
	| { action: 'allow'; resolvedPath: string }
	| { action: 'deny'; reason: string };

/**
 * Enforces Workspace Trust, per-chat command approvals, and workspace-root write boundaries.
 * Pure TypeScript (no `vscode` imports) for direct unit testing.
 */
export class PermissionPolicy {
	private readonly allowedCommands = new Set<string>();

	evaluateCommand(command: string, workspaceRoot: string, isTrusted: boolean): CommandEvaluation {
		if (!isTrusted) {
			return {
				action: 'deny',
				reason: 'Workspace is untrusted. run_command is disabled until you trust this workspace.',
			};
		}

		const normalized = command.trim();
		if (!normalized) {
			return { action: 'deny', reason: 'Empty command denied.' };
		}

		if (this.allowedCommands.has(normalized)) {
			return { action: 'allow' };
		}

		return {
			action: 'prompt',
			command: normalized,
			cwd: workspaceRoot,
		};
	}

	recordCommandDecision(command: string, decision: PermissionDecision): void {
		if (decision === 'allow_chat') {
			this.allowedCommands.add(command.trim());
		}
	}

	evaluateWrite(targetPath: string, workspaceRoot: string, isTrusted: boolean): WriteEvaluation {
		if (!isTrusted) {
			return {
				action: 'deny',
				reason: 'Workspace is untrusted. File writes are disabled until you trust this workspace.',
			};
		}

		try {
			const resolvedPath = resolveWorkspacePath(workspaceRoot, targetPath);
			return { action: 'allow', resolvedPath };
		} catch (err) {
			if (err instanceof PathSecurityError) {
				return {
					action: 'deny',
					reason: `Write outside workspace denied by default: ${targetPath}`,
				};
			}
			return {
				action: 'deny',
				reason: err instanceof Error ? err.message : String(err),
			};
		}
	}

	resetChatApprovals(): void {
		this.allowedCommands.clear();
	}
}
