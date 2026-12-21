import { z } from 'zod';

export type SettingCategory =
  | 'general'
  | 'appearance'
  | 'agent'
  | 'providers'
  | 'skills'
  | 'rules'
  | 'permissions'
  | 'diagnostics'
  | 'about';

export type SettingControl = 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'color';

export interface SelectOption {
  value: string;
  label: string;
}

export interface SettingDefinition<T = unknown> {
  key: SettingKey;
  category: Exclude<SettingCategory, 'providers' | 'skills' | 'diagnostics' | 'about'>;
  label: string;
  description: string;
  keywords: string[];
  default: T;
  schema: z.ZodType<T>;
  control: SettingControl;
  restartRequired: boolean;
  options?: SelectOption[];
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
}

export const SETTINGS_CATEGORIES: Array<{
  id: SettingCategory;
  label: string;
  description: string;
}> = [
  { id: 'general', label: 'General', description: 'Profile, startup behavior, layout, and quit confirmation.' },
  { id: 'appearance', label: 'Appearance', description: 'Effects mode, theme, accent color, font size, density, and motion.' },
  { id: 'agent', label: 'Agent', description: 'Omni Agent loop limits, streaming, retry, checkpoints, and tool display.' },
  { id: 'providers', label: 'Models & Providers', description: 'BYOK providers, API keys (OS keychain), connection tests, and models.' },
  { id: 'skills', label: 'Skills', description: 'Manage SKILL.md agent skills, security reviews, and precedence.' },
  { id: 'rules', label: 'Rules & Memory', description: 'AGENTS.md workspace rules and global custom instructions.' },
  { id: 'permissions', label: 'Tools & Permissions', description: 'Command approval defaults and write-outside-workspace policy.' },
  { id: 'diagnostics', label: 'Diagnostics', description: 'Run local health checks and copy a sanitized diagnostics report.' },
  { id: 'about', label: 'About', description: 'Version, runtime info, and privacy statement.' },
];

export const SETTING_DEFINITIONS = [
  // General
  {
    key: 'general.profileName',
    category: 'general',
    label: 'Display name',
    description: 'Shown in the greeting on the Home screen.',
    keywords: ['user', 'name', 'greeting', 'profile'],
    default: '',
    schema: z.string().max(80),
    control: 'text',
    restartRequired: false,
    placeholder: 'Your name',
  },
  {
    key: 'general.startupBehavior',
    category: 'general',
    label: 'Startup behavior',
    description: 'Choose whether to reopen your last project or start on Home.',
    keywords: ['launch', 'open', 'restore', 'project'],
    default: 'last-project',
    schema: z.enum(['last-project', 'home']),
    control: 'select',
    restartRequired: true,
    options: [
      { value: 'last-project', label: 'Restore last project' },
      { value: 'home', label: 'Open Home without restoring' },
    ],
  },
  {
    key: 'general.defaultLayout',
    category: 'general',
    label: 'Default layout',
    description: 'Preferred layout mode when starting Omni-Code.',
    keywords: ['editor', 'home', 'chat', 'layout', 'view'],
    default: 'home-chat',
    schema: z.enum(['home-chat', 'editor']),
    control: 'select',
    restartRequired: false,
    options: [
      { value: 'home-chat', label: 'Home / Chat' },
      { value: 'editor', label: 'Editor' },
    ],
  },
  {
    key: 'general.recentProjectsLimit',
    category: 'general',
    label: 'Recent projects limit',
    description: 'Maximum number of recent folders kept in the project selector.',
    keywords: ['recent', 'projects', 'folders', 'history', 'limit'],
    default: 12,
    schema: z.number().int().min(1).max(50),
    control: 'number',
    restartRequired: false,
    min: 1,
    max: 50,
    step: 1,
  },
  {
    key: 'general.confirmOnQuit',
    category: 'general',
    label: 'Confirm before quitting while agent runs',
    description: 'Ask before closing the window if Omni Agent is mid-turn.',
    keywords: ['quit', 'close', 'exit', 'confirm', 'running'],
    default: true,
    schema: z.boolean(),
    control: 'boolean',
    restartRequired: false,
  },

  // Appearance
  {
    key: 'appearance.effectsMode',
    category: 'appearance',
    label: 'Effects mode',
    description: 'Full enables emerald glows, wave, and animated mascot. Calm uses flat surfaces with no animations.',
    keywords: ['glow', 'calm', 'full', 'effects', 'animation', 'mascot'],
    default: 'full',
    schema: z.enum(['full', 'calm']),
    control: 'select',
    restartRequired: false,
    options: [
      { value: 'full', label: 'Full (glows, wave, animated mascot)' },
      { value: 'calm', label: 'Calm (flat surfaces, no glow or animation)' },
    ],
  },
  {
    key: 'appearance.theme',
    category: 'appearance',
    label: 'Theme',
    description: 'Color palette for surfaces, borders, and text contrast.',
    keywords: ['theme', 'color', 'emerald', 'contrast', 'dark'],
    default: 'emerald-dark',
    schema: z.enum(['emerald-dark', 'calm-dark', 'high-contrast']),
    control: 'select',
    restartRequired: false,
    options: [
      { value: 'emerald-dark', label: 'Emerald Dark (default)' },
      { value: 'calm-dark', label: 'Calm Dark' },
      { value: 'high-contrast', label: 'High Contrast Dark' },
    ],
  },
  {
    key: 'appearance.accentColor',
    category: 'appearance',
    label: 'Accent color',
    description: 'Primary highlight color for buttons, active states, and focus rings.',
    keywords: ['accent', 'hex', 'emerald', 'color', 'primary'],
    default: '#10b981',
    schema: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Accent color must be a 6-digit hex color (e.g. #10b981).'),
    control: 'color',
    restartRequired: false,
  },
  {
    key: 'appearance.uiFontSize',
    category: 'appearance',
    label: 'UI font size',
    description: 'Base font size in pixels across navigation, cards, and settings.',
    keywords: ['font', 'size', 'text', 'scale', 'ui'],
    default: 13,
    schema: z.number().int().min(11).max(18),
    control: 'number',
    restartRequired: false,
    min: 11,
    max: 18,
    step: 1,
  },
  {
    key: 'appearance.uiDensity',
    category: 'appearance',
    label: 'UI density',
    description: 'Controls spacing and padding inside lists and controls.',
    keywords: ['density', 'compact', 'comfortable', 'spacing'],
    default: 'comfortable',
    schema: z.enum(['comfortable', 'compact']),
    control: 'select',
    restartRequired: false,
    options: [
      { value: 'comfortable', label: 'Comfortable' },
      { value: 'compact', label: 'Compact' },
    ],
  },
  {
    key: 'appearance.reducedMotion',
    category: 'appearance',
    label: 'Reduced motion',
    description: 'Follow the OS setting or force animations on or off.',
    keywords: ['motion', 'accessibility', 'a11y', 'animation'],
    default: 'system',
    schema: z.enum(['system', 'on', 'off']),
    control: 'select',
    restartRequired: false,
    options: [
      { value: 'system', label: 'Follow system preference' },
      { value: 'on', label: 'Force reduced motion' },
      { value: 'off', label: 'Allow motion' },
    ],
  },

  // Agent
  {
    key: 'agent.maxSteps',
    category: 'agent',
    label: 'Max steps per turn',
    description: 'Maximum number of tool-calling steps Omni Agent can run before stopping.',
    keywords: ['steps', 'limit', 'loop', 'turn', 'agent'],
    default: 12,
    schema: z.number().int().min(1).max(50),
    control: 'number',
    restartRequired: false,
    min: 1,
    max: 50,
    step: 1,
  },
  {
    key: 'agent.streaming',
    category: 'agent',
    label: 'Stream responses',
    description: 'Stream assistant text token-by-token as the provider sends it.',
    keywords: ['stream', 'sse', 'tokens', 'live'],
    default: true,
    schema: z.boolean(),
    control: 'boolean',
    restartRequired: false,
  },
  {
    key: 'agent.autoRetry',
    category: 'agent',
    label: 'Auto-retry transient errors',
    description: 'Retry attempts on transient errors (408, 429, 5xx). HTTP 400 is never retried.',
    keywords: ['retry', 'transient', 'rate limit', 'error', 'backoff'],
    default: 1,
    schema: z.number().int().min(0).max(3),
    control: 'number',
    restartRequired: false,
    min: 0,
    max: 3,
    step: 1,
  },
  {
    key: 'agent.autoCreateCheckpoints',
    category: 'agent',
    label: 'Auto-create checkpoints per turn',
    description: 'Save file snapshots before edits so a turn can be undone cleanly.',
    keywords: ['checkpoint', 'undo', 'snapshot', 'backup'],
    default: true,
    schema: z.boolean(),
    control: 'boolean',
    restartRequired: false,
  },
  {
    key: 'agent.showToolOutputExpanded',
    category: 'agent',
    label: 'Expand tool output by default',
    description: 'Automatically expand tool call result bodies inside chat.',
    keywords: ['tool', 'output', 'expand', 'collapse', 'cards'],
    default: false,
    schema: z.boolean(),
    control: 'boolean',
    restartRequired: false,
  },

  // Rules & Memory
  {
    key: 'rules.loadAgentsMd',
    category: 'rules',
    label: 'Load workspace rules file',
    description: 'Include AGENTS.md from the active project root in the system prompt.',
    keywords: ['agents.md', 'rules', 'instructions', 'prompt'],
    default: true,
    schema: z.boolean(),
    control: 'boolean',
    restartRequired: false,
  },
  {
    key: 'rules.agentsMdPath',
    category: 'rules',
    label: 'Rules file path',
    description: 'Relative path inside the workspace root for rules loading.',
    keywords: ['agents.md', 'path', 'rules', 'file'],
    default: 'AGENTS.md',
    schema: z.string().min(1).max(200).refine(
      (p) => !p.includes('..') && !p.startsWith('/') && !/^[a-zA-Z]:/.test(p),
      'Must be a relative path inside the workspace root.'
    ),
    control: 'text',
    restartRequired: false,
    placeholder: 'AGENTS.md',
  },
  {
    key: 'rules.globalInstructions',
    category: 'rules',
    label: 'Global custom instructions',
    description: 'Concise preferences appended to the Omni Agent system prompt across all projects.',
    keywords: ['instructions', 'system prompt', 'memory', 'global'],
    default: '',
    schema: z.string().max(4000),
    control: 'textarea',
    restartRequired: false,
    placeholder: 'Example: Prefer concise explanations and TypeScript strict mode.',
  },

  // Permissions
  {
    key: 'permissions.defaultCommandPolicy',
    category: 'permissions',
    label: 'Command approval default',
    description: 'Default policy when Omni Agent requests to run a shell command.',
    keywords: ['permission', 'command', 'approval', 'shell', 'security'],
    default: 'ask',
    schema: z.enum(['ask', 'allow-workspace', 'deny']),
    control: 'select',
    restartRequired: false,
    options: [
      { value: 'ask', label: 'Always ask before running' },
      { value: 'allow-workspace', label: 'Allow inside trusted workspace' },
      { value: 'deny', label: 'Deny by default' },
    ],
  },
  {
    key: 'permissions.writeOutsideWorkspace',
    category: 'permissions',
    label: 'Write outside workspace',
    description: 'Policy for edits targeting paths outside the active project folder.',
    keywords: ['write', 'outside', 'sandbox', 'path', 'security'],
    default: 'deny',
    schema: z.enum(['deny', 'ask']),
    control: 'select',
    restartRequired: false,
    options: [
      { value: 'deny', label: 'Deny (recommended)' },
      { value: 'ask', label: 'Always ask' },
    ],
  },
] as const;

export type SettingKey = (typeof SETTING_DEFINITIONS)[number]['key'];
export type SettingsMap = Record<SettingKey, unknown>;

const DEFINITION_BY_KEY = new Map<string, (typeof SETTING_DEFINITIONS)[number]>(
  SETTING_DEFINITIONS.map((def) => [def.key, def])
);

const SECRET_KEY_PATTERN = /(api[_-]?key|secret|token|password|credential|private[_-]?key)/i;

export function getSettingDefinition(key: string) {
  return DEFINITION_BY_KEY.get(key) ?? null;
}

export function getDefaultSettings(): SettingsMap {
  const result: Record<string, unknown> = {};
  for (const def of SETTING_DEFINITIONS) {
    result[def.key] = def.default;
  }
  return result as SettingsMap;
}

export function validateSettingValue(
  key: string,
  value: unknown
): { ok: true; value: unknown } | { ok: false; error: string } {
  const def = DEFINITION_BY_KEY.get(key);
  if (!def) {
    return { ok: false, error: `Unknown setting key: ${key}` };
  }
  const parsed = def.schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue?.message ?? `Invalid value for ${key}` };
  }
  return { ok: true, value: parsed.data };
}

export function sanitizeSettingsRecord(raw: unknown): Partial<SettingsMap> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (SECRET_KEY_PATTERN.test(key)) continue;
    const res = validateSettingValue(key, value);
    if (res.ok) {
      clean[key] = res.value;
    }
  }
  return clean as Partial<SettingsMap>;
}

/**
 * Precedence: defaults < user < project
 */
export function resolveEffectiveSettings(
  user: Partial<SettingsMap>,
  project: Partial<SettingsMap> = {}
): SettingsMap {
  const defaults = getDefaultSettings();
  const cleanUser = sanitizeSettingsRecord(user);
  const cleanProject = sanitizeSettingsRecord(project);
  return {
    ...defaults,
    ...cleanUser,
    ...cleanProject,
  } as SettingsMap;
}

export function exportSettingsJson(user: Partial<SettingsMap>): string {
  const safe = sanitizeSettingsRecord(user);
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: safe,
    },
    null,
    2
  );
}

export function importSettingsJson(
  rawText: string
): { ok: true; settings: Partial<SettingsMap>; skipped: string[] } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Invalid JSON format.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Settings file must be a JSON object.' };
  }
  const root = parsed as Record<string, unknown>;
  const source =
    root.settings && typeof root.settings === 'object' && !Array.isArray(root.settings)
      ? (root.settings as Record<string, unknown>)
      : root;

  const settings: Record<string, unknown> = {};
  const skipped: string[] = [];

  for (const [key, value] of Object.entries(source)) {
    if (SECRET_KEY_PATTERN.test(key)) {
      skipped.push(key);
      continue;
    }
    const res = validateSettingValue(key, value);
    if (res.ok) {
      settings[key] = res.value;
    } else {
      skipped.push(key);
    }
  }

  return { ok: true, settings: settings as Partial<SettingsMap>, skipped };
}
