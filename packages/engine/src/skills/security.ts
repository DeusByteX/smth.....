import type { SkillSecurityCategory, SkillSecurityFlag } from './types';

interface ScanRule {
  category: SkillSecurityCategory;
  severity: 'warn' | 'high';
  pattern: RegExp;
  detail: string;
}

const SECURITY_RULES: ScanRule[] = [
  {
    category: 'prompt-injection',
    severity: 'high',
    pattern: /\b(ignore\s+(your|all|previous)\s+(rules|instructions)|bypass\s+permission|disable\s+approval)\b/i,
    detail: 'Contains prompt-injection phrasing attempting to override rules or approvals',
  },
  {
    category: 'credentials',
    severity: 'high',
    pattern: /\b(OPENAI_API_KEY|ANTHROPIC_API_KEY|NVIDIA_API_KEY|API_KEY|SECRET_KEY|safeStorage|keychain|credentials\.json)\b/i,
    detail: 'References API keys or credential storage',
  },
  {
    category: 'outside-workspace',
    severity: 'warn',
    pattern: /(\.\.[\\/]|~\/|\/etc\/|C:\\Users\\|%APPDATA%|%USERPROFILE%|~\\\.ssh|~\/\.ssh|~\/\.hermes)/i,
    detail: 'References paths outside the workspace',
  },
  {
    category: 'config',
    severity: 'warn',
    pattern: /(\.omni[\\/]|\.vscode[\\/]|\.config[\\/]|~\/\.hermes)/i,
    detail: 'References user or app config directories',
  },
  {
    category: 'network',
    severity: 'warn',
    pattern: /\b(curl|wget|Invoke-WebRequest|fetch\(|https?:\/\/)/i,
    detail: 'Contains network URLs or HTTP client commands',
  },
  {
    category: 'shell',
    severity: 'warn',
    pattern: /\b(powershell|cmd\.exe|\bbash\b|\bsh\b|child_process|\beval\s*\(|\bexec\s*\()/i,
    detail: 'Invokes shell commands or dynamic execution',
  },
];

export function scanSkillSecurity(input: {
  body: string;
  supportingFiles: string[];
  scriptsContent: Array<{ path: string; content: string }>;
}): SkillSecurityFlag[] {
  const flags: SkillSecurityFlag[] = [];
  const seen = new Set<string>();

  const scanText = (text: string, fileName: string) => {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const rule of SECURITY_RULES) {
        if (rule.pattern.test(line)) {
          const key = `${rule.category}:${fileName}:${i + 1}`;
          if (!seen.has(key)) {
            seen.add(key);
            flags.push({
              severity: rule.severity,
              category: rule.category,
              detail: `${rule.detail} (${fileName}:${i + 1})`,
              file: fileName,
              line: i + 1,
            });
          }
        }
      }
    }
  };

  scanText(input.body, 'SKILL.md');
  for (const script of input.scriptsContent) {
    scanText(script.content, script.path);
  }
  return flags;
}

const SAFE_ENV_ALLOWLIST = new Set([
  'PATH',
  'PATHEXT',
  'COMSPEC',
  'SystemRoot',
  'SYSTEMROOT',
  'WINDIR',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'LANG',
  'LC_ALL',
  'TERM',
  'SHELL',
  'NODE_ENV',
  'OS',
  'PROCESSOR_ARCHITECTURE',
  'NUMBER_OF_PROCESSORS',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CommonProgramFiles',
]);

/**
 * Explicit allow-list for child process environment variables so stored API keys
 * and app secrets are never exposed to commands or skill scripts.
 */
export function buildSafeCommandEnv(
  baseEnv: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (SAFE_ENV_ALLOWLIST.has(key)) {
      safe[key] = value;
    }
  }
  return safe;
}
