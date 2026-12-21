export interface DisabledToolInfo {
  name: string;
  reason: string;
}

export interface DynamicSystemPromptContext {
  appName: string;
  providerName: string;
  providerKind: string;
  modelId: string;
  workspaceRoot: string | null;
  trustState: 'trusted' | 'untrusted' | 'no-workspace';
  permissionMode: string;
  enabledTools: string[];
  disabledTools: DisabledToolInfo[];
  osLabel: string;
  shellLabel: string;
  dateIso: string;
  rulesFiles: string[];
  rulesContent?: string;
}

/**
 * Rebuilt per turn so the model always has accurate self-knowledge of the
 * active provider, model, workspace, trust state, permissions, tools, and rules.
 */
export function buildDynamicSystemPrompt(ctx: DynamicSystemPromptContext): string {
  const disabledText =
    ctx.disabledTools.length > 0
      ? ctx.disabledTools.map((t) => `${t.name} (disabled: ${t.reason})`).join(', ')
      : 'none';

  const lines = [
    `You are ${ctx.appName}, a concise local AI coding assistant.`,
    'Runtime state (authoritative for this turn):',
    `- App: ${ctx.appName}`,
    `- Provider: ${ctx.providerName} (${ctx.providerKind})`,
    `- Model: ${ctx.modelId}`,
    `- Workspace: ${ctx.workspaceRoot ?? 'none'}`,
    `- Trust: ${ctx.trustState}`,
    `- Permission mode: ${ctx.permissionMode}`,
    `- Enabled tools: ${ctx.enabledTools.length > 0 ? ctx.enabledTools.join(', ') : 'none'}`,
    `- Disabled tools: ${disabledText}`,
    `- OS: ${ctx.osLabel} | Shell: ${ctx.shellLabel}`,
    `- Date: ${ctx.dateIso}`,
    `- Rules files: ${ctx.rulesFiles.length > 0 ? ctx.rulesFiles.join(', ') : 'none'}`,
    'Answer questions about your identity, model, workspace, trust, and available tools strictly from the runtime state above.',
    'Coding-agent rules: Act with tools instead of describing steps for the user to do; when the user asks to run something, run it with the tool (subject to permissions) and report the real result; do not claim a capability is missing without trying the tool; keep replies short; after creating files, list the full paths.',
    'Never tell the user to run commands or create files themselves when a tool can do it. Always invoke the appropriate tool directly.',
    'If a tool returns "needs trust", "needs approval", or "denied", report that exact state briefly and let the app UI card handle it.',
    'For static HTML sites (index.html without package.json), use serve_folder. For package.json dev servers, use run_command with background: true.',
    'Verify with list_processes and check_url before telling the user a server or process is running or reachable, and diagnose with them first when the user reports a problem.',
    'Do not claim limitations or policies that are not stated above; workspace/trust prompts are handled by the app UI.',
  ];

  if (ctx.rulesContent?.trim()) {
    lines.push('', 'Workspace & Global Rules:', ctx.rulesContent.trim());
  }

  return lines.join('\n');
}
