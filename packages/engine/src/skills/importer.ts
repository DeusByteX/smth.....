import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseSkillMarkdown } from './parser';
import { scanSkillSecurity } from './security';
import type { SkillRecord, SkillSecurityFlag } from './types';

export interface HermesToolMapping {
  hermesName: string;
  omniTool: string;
  supported: boolean;
}

export interface HermesCompatibilityReport {
  compatible: boolean;
  toolMappings: HermesToolMapping[];
  hermesPaths: string[];
  requiredRuntimes: Array<{ runtime: string; available: boolean }>;
  platformWarnings: string[];
  summary: string;
}

const HERMES_TOOL_MAP: Record<string, { omniTool: string; supported: boolean }> = {
  terminal: { omniTool: 'run_command', supported: true },
  bash: { omniTool: 'run_command', supported: true },
  shell: { omniTool: 'run_command', supported: true },
  file_read: { omniTool: 'read_file', supported: true },
  read: { omniTool: 'read_file', supported: true },
  file_write: { omniTool: 'write_file', supported: true },
  write: { omniTool: 'write_file', supported: true },
  file_edit: { omniTool: 'edit_file', supported: true },
  edit: { omniTool: 'edit_file', supported: true },
  todo: { omniTool: 'update_plan', supported: true },
  plan: { omniTool: 'update_plan', supported: true },
  web_fetch: { omniTool: 'web_fetch (not built-in)', supported: false },
  web_search: { omniTool: 'web_search (not built-in)', supported: false },
};

function checkRuntimeAvailable(cmd: string): boolean {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore', timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

export function analyzeHermesCompatibility(
  skill: Pick<SkillRecord, 'frontmatter' | 'body' | 'supportingFiles'>,
  options?: { runtimeChecker?: (runtime: string) => boolean; currentPlatform?: string }
): HermesCompatibilityReport {
  const checkRt = options?.runtimeChecker ?? checkRuntimeAvailable;
  const currentPlatform = options?.currentPlatform ?? process.platform;
  const combinedText = `${skill.frontmatter.tools?.join(' ') ?? ''}\n${skill.body}`;

  const toolMappings: HermesToolMapping[] = [];
  const seenTools = new Set<string>();
  for (const [hermesName, target] of Object.entries(HERMES_TOOL_MAP)) {
    const re = new RegExp(`\\b${hermesName}\\b`, 'i');
    if (re.test(combinedText) && !seenTools.has(hermesName)) {
      seenTools.add(hermesName);
      toolMappings.push({ hermesName, omniTool: target.omniTool, supported: target.supported });
    }
  }

  const hermesPaths: string[] = [];
  const hermesPathMatches = skill.body.match(/(?:~\/\.hermes|%USERPROFILE%[\\/]\.hermes|\.hermes[\\/])[^\s"'`)]*/gi);
  if (hermesPathMatches) {
    for (const rawMatch of hermesPathMatches) {
      const m = rawMatch.replace(/[.,;:!?]+$/, '');
      if (m && !hermesPaths.includes(m)) hermesPaths.push(m);
    }
  }

  const neededRuntimes = new Set<string>();
  for (const file of skill.supportingFiles) {
    if (file.endsWith('.py')) neededRuntimes.add('python');
    if (file.endsWith('.sh')) neededRuntimes.add('bash');
    if (file.endsWith('.js') || file.endsWith('.mjs')) neededRuntimes.add('node');
  }
  if (/\bpython3?\b/i.test(skill.body)) neededRuntimes.add('python');

  const requiredRuntimes = Array.from(neededRuntimes).map((rt) => ({
    runtime: rt,
    available: checkRt(rt),
  }));

  const platformWarnings: string[] = [];
  if (
    skill.frontmatter.platforms &&
    skill.frontmatter.platforms.length > 0 &&
    !skill.frontmatter.platforms.some((p) => p.toLowerCase() === currentPlatform.toLowerCase())
  ) {
    platformWarnings.push(
      `Skill declares platforms [${skill.frontmatter.platforms.join(', ')}], current OS is ${currentPlatform}.`
    );
  }

  const missingRuntimes = requiredRuntimes.filter((r) => !r.available).map((r) => r.runtime);
  const unsupportedTools = toolMappings.filter((t) => !t.supported);
  const compatible =
    hermesPaths.length === 0 &&
    missingRuntimes.length === 0 &&
    unsupportedTools.length === 0 &&
    platformWarnings.length === 0;

  const issues: string[] = [];
  if (toolMappings.length > 0) {
    issues.push(`${toolMappings.length} Hermes tool mapping(s)`);
  }
  if (hermesPaths.length > 0) {
    issues.push(`${hermesPaths.length} ~/.hermes path ref(s)`);
  }
  if (missingRuntimes.length > 0) {
    issues.push(`missing runtime(s): ${missingRuntimes.join(', ')}`);
  }
  if (platformWarnings.length > 0) {
    issues.push('platform mismatch');
  }

  return {
    compatible,
    toolMappings,
    hermesPaths,
    requiredRuntimes,
    platformWarnings,
    summary: compatible
      ? 'Compatible with Omni-Code.'
      : `Needs attention: ${issues.join('; ')}.`,
  };
}

function copyDirRecursive(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

export async function importSkillFromLocalOrUrl(
  source: string,
  destUserSkillsDir: string
): Promise<{
  skillName: string;
  destDir: string;
  compatibility: HermesCompatibilityReport;
  securityFlags: SkillSecurityFlag[];
}> {
  fs.mkdirSync(destUserSkillsDir, { recursive: true });

  if (/^https?:\/\//i.test(source.trim())) {
    const url = source.trim();
    const rawUrl = url.includes('github.com') && !url.includes('raw.githubusercontent.com')
      ? url
          .replace('https://github.com/', 'https://raw.githubusercontent.com/')
          .replace('/blob/', '/')
          .replace(/\/$/, '') + (url.endsWith('SKILL.md') ? '' : '/main/SKILL.md')
      : url;
    const res = await fetch(rawUrl);
    if (!res.ok) {
      throw new Error(`Failed to fetch skill from URL (HTTP ${res.status}).`);
    }
    const raw = await res.text();
    const parsed = parseSkillMarkdown(raw, rawUrl);
    if (!parsed.ok) throw new Error(parsed.error);

    const destDir = path.join(destUserSkillsDir, parsed.frontmatter.name);
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, 'SKILL.md'), raw, 'utf8');
    const securityFlags = scanSkillSecurity({ body: parsed.body, supportingFiles: [], scriptsContent: [] });
    const compatibility = analyzeHermesCompatibility({
      frontmatter: parsed.frontmatter,
      body: parsed.body,
      supportingFiles: [],
    });
    return { skillName: parsed.frontmatter.name, destDir, compatibility, securityFlags };
  }

  const resolved = path.resolve(source.trim());
  if (!fs.existsSync(resolved)) {
    throw new Error(`Skill source not found: ${resolved}`);
  }

  let skillDir = resolved;
  let tempExtractDir: string | null = null;

  try {
    const stat = fs.statSync(resolved);
    if (stat.isFile() && resolved.toLowerCase().endsWith('.zip')) {
      tempExtractDir = fs.mkdtempSync(path.join(destUserSkillsDir, '.tmp-zip-'));
      if (process.platform === 'win32') {
        execFileSync('powershell.exe', [
          '-NoProfile',
          '-Command',
          `Expand-Archive -LiteralPath '${resolved.replace(/'/g, "''")}' -DestinationPath '${tempExtractDir.replace(/'/g, "''")}' -Force`,
        ]);
      } else {
        execFileSync('unzip', ['-q', resolved, '-d', tempExtractDir]);
      }
      if (fs.existsSync(path.join(tempExtractDir, 'SKILL.md'))) {
        skillDir = tempExtractDir;
      } else {
        const sub = fs
          .readdirSync(tempExtractDir, { withFileTypes: true })
          .find((e) => e.isDirectory() && fs.existsSync(path.join(tempExtractDir!, e.name, 'SKILL.md')));
        if (!sub) throw new Error('Zip archive does not contain a SKILL.md.');
        skillDir = path.join(tempExtractDir, sub.name);
      }
    } else if (stat.isFile()) {
      const raw = fs.readFileSync(resolved, 'utf8');
      const parsed = parseSkillMarkdown(raw, resolved);
      if (!parsed.ok) throw new Error(parsed.error);
      const destDir = path.join(destUserSkillsDir, parsed.frontmatter.name);
      fs.mkdirSync(destDir, { recursive: true });
      fs.writeFileSync(path.join(destDir, 'SKILL.md'), raw, 'utf8');
      const securityFlags = scanSkillSecurity({ body: parsed.body, supportingFiles: [], scriptsContent: [] });
      const compatibility = analyzeHermesCompatibility({
        frontmatter: parsed.frontmatter,
        body: parsed.body,
        supportingFiles: [],
      });
      return { skillName: parsed.frontmatter.name, destDir, compatibility, securityFlags };
    }

    const skillFile = path.join(skillDir, 'SKILL.md');
    if (!fs.existsSync(skillFile)) {
      throw new Error(`SKILL.md not found in ${skillDir}`);
    }
    const raw = fs.readFileSync(skillFile, 'utf8');
    const parsed = parseSkillMarkdown(raw, skillFile);
    if (!parsed.ok) throw new Error(parsed.error);

    const destDir = path.join(destUserSkillsDir, parsed.frontmatter.name);
    copyDirRecursive(skillDir, destDir);

    const supportingFiles: string[] = [];
    for (const sub of ['references', 'scripts', 'templates']) {
      const subDir = path.join(destDir, sub);
      if (fs.existsSync(subDir)) {
        for (const f of fs.readdirSync(subDir)) {
          supportingFiles.push(`${sub}/${f}`);
        }
      }
    }
    const securityFlags = scanSkillSecurity({ body: parsed.body, supportingFiles, scriptsContent: [] });
    const compatibility = analyzeHermesCompatibility({
      frontmatter: parsed.frontmatter,
      body: parsed.body,
      supportingFiles,
    });
    return { skillName: parsed.frontmatter.name, destDir, compatibility, securityFlags };
  } finally {
    if (tempExtractDir) {
      fs.rmSync(tempExtractDir, { recursive: true, force: true });
    }
  }
}

export function exportSkillToZip(skillDir: string, outZipPath: string): void {
  const resolvedSkill = path.resolve(skillDir);
  const resolvedOut = path.resolve(outZipPath);
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Compress-Archive -LiteralPath '${resolvedSkill.replace(/'/g, "''")}' -DestinationPath '${resolvedOut.replace(/'/g, "''")}' -Force`,
    ]);
  } else {
    execFileSync('zip', ['-rq', resolvedOut, '.'], { cwd: resolvedSkill });
  }
}
