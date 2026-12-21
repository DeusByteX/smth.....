import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeHermesCompatibility,
  buildSkillsPromptSection,
  exportSkillToZip,
  importSkillFromLocalOrUrl,
  loadSkillsFromRoots,
  parseSkillMarkdown,
  type HermesCompatibilityReport,
  type LoadSkillsResult,
  type SkillRecord,
  type SkillSecurityFlag,
} from '@omni/engine';

interface SkillUsageEntry {
  usageCount: number;
  lastUsedAt?: number;
}

interface PersistedSkillsState {
  trustedDirs: string[];
  disabledNames: string[];
  usage: Record<string, SkillUsageEntry>;
}

export interface EnrichedSkillRecord extends SkillRecord {
  usageCount: number;
  lastUsedAt?: number;
  compatibility: HermesCompatibilityReport;
}

export interface SkillsSnapshot extends Omit<LoadSkillsResult, 'skills'> {
  skills: EnrichedSkillRecord[];
  promptWarning?: string;
  promptTokens: number;
}

export class SkillsManager {
  private readonly userDir: string;
  private readonly builtinDir?: string;
  private readonly stateFilePath: string;
  private projectDir?: string;
  private state: PersistedSkillsState = { trustedDirs: [], disabledNames: [], usage: {} };
  private snapshot: SkillsSnapshot = { skills: [], errors: [], promptTokens: 0 };
  private watchers: fs.FSWatcher[] = [];
  private debounceTimer: NodeJS.Timeout | null = null;
  private readonly onChange?: (snap: SkillsSnapshot) => void;

  constructor(options: {
    userDataDir: string;
    builtinDir?: string;
    projectRoot?: string | null;
    onChange?: (snap: SkillsSnapshot) => void;
  }) {
    this.userDir = path.join(options.userDataDir, 'skills');
    this.builtinDir = options.builtinDir;
    this.stateFilePath = path.join(options.userDataDir, 'skills-state.json');
    this.projectDir = options.projectRoot ? path.join(options.projectRoot, '.omni', 'skills') : undefined;
    this.onChange = options.onChange;

    fs.mkdirSync(this.userDir, { recursive: true });
    this.loadPersistedState();
    this.reload();
    this.resetWatchers();
  }

  private loadPersistedState(): void {
    try {
      if (fs.existsSync(this.stateFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf8')) as Partial<PersistedSkillsState>;
        this.state = {
          trustedDirs: Array.isArray(parsed.trustedDirs) ? parsed.trustedDirs.filter((s) => typeof s === 'string') : [],
          disabledNames: Array.isArray(parsed.disabledNames) ? parsed.disabledNames.filter((s) => typeof s === 'string') : [],
          usage: parsed.usage && typeof parsed.usage === 'object' ? parsed.usage : {},
        };
      }
    } catch {
      this.state = { trustedDirs: [], disabledNames: [], usage: {} };
    }
  }

  private savePersistedState(): void {
    fs.mkdirSync(path.dirname(this.stateFilePath), { recursive: true });
    fs.writeFileSync(this.stateFilePath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  setProjectRoot(projectRoot: string | null): void {
    this.projectDir = projectRoot ? path.join(projectRoot, '.omni', 'skills') : undefined;
    this.reload();
    this.resetWatchers();
  }

  reload(): SkillsSnapshot {
    const loaded = loadSkillsFromRoots(
      {
        builtinDir: this.builtinDir,
        userDir: this.userDir,
        projectDir: this.projectDir,
      },
      {
        trustedDirs: new Set(this.state.trustedDirs.map((d) => path.resolve(d))),
        disabledNames: new Set(this.state.disabledNames),
      }
    );
    const promptSection = buildSkillsPromptSection(loaded.skills);
    const enriched: EnrichedSkillRecord[] = loaded.skills.map((s) => {
      const u = this.state.usage[s.name] ?? { usageCount: 0 };
      return {
        ...s,
        usageCount: u.usageCount,
        lastUsedAt: u.lastUsedAt,
        compatibility: analyzeHermesCompatibility(s),
      };
    });
    this.snapshot = {
      skills: enriched,
      errors: loaded.errors,
      promptWarning: promptSection.warning,
      promptTokens: promptSection.tokensUsed,
    };
    return this.snapshot;
  }

  getSnapshot(): SkillsSnapshot {
    return this.snapshot;
  }

  getSkillByName(name: string): EnrichedSkillRecord | undefined {
    return this.snapshot.skills.find((s) => s.active && s.name === name);
  }

  recordUsage(name: string): void {
    const prev = this.state.usage[name] ?? { usageCount: 0 };
    this.state.usage[name] = {
      usageCount: prev.usageCount + 1,
      lastUsedAt: Date.now(),
    };
    this.savePersistedState();
  }

  trustAndEnable(dirPath: string, name?: string): SkillsSnapshot {
    const resolved = path.resolve(dirPath);
    if (!this.state.trustedDirs.includes(resolved)) {
      this.state.trustedDirs.push(resolved);
    }
    if (name) {
      this.state.disabledNames = this.state.disabledNames.filter((n) => n !== name);
    }
    this.savePersistedState();
    const snap = this.reload();
    this.onChange?.(snap);
    return snap;
  }

  setEnabled(name: string, enabled: boolean): SkillsSnapshot {
    if (enabled) {
      this.state.disabledNames = this.state.disabledNames.filter((n) => n !== name);
    } else if (!this.state.disabledNames.includes(name)) {
      this.state.disabledNames.push(name);
    }
    this.savePersistedState();
    const snap = this.reload();
    this.onChange?.(snap);
    return snap;
  }

  async importSkill(source: string): Promise<{
    snapshot: SkillsSnapshot;
    skillName: string;
    destDir: string;
    compatibility: HermesCompatibilityReport;
    securityFlags: SkillSecurityFlag[];
  }> {
    const res = await importSkillFromLocalOrUrl(source, this.userDir);
    const snapshot = this.reload();
    this.onChange?.(snapshot);
    return { snapshot, ...res };
  }

  createOrSaveSkill(rawMarkdown: string, target: 'user' | 'project' = 'user'): SkillsSnapshot {
    const parsed = parseSkillMarkdown(rawMarkdown, 'SKILL.md');
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    const baseDir = target === 'project' && this.projectDir ? this.projectDir : this.userDir;
    const destDir = path.join(baseDir, parsed.frontmatter.name);
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, 'SKILL.md'), rawMarkdown, 'utf8');
    // Skills authored directly by the user in-app are trusted by default
    return this.trustAndEnable(destDir, parsed.frontmatter.name);
  }

  duplicateSkill(sourceName: string, newName: string): SkillsSnapshot {
    const found = this.getSkillByName(sourceName);
    if (!found) throw new Error(`Skill "${sourceName}" not found.`);
    const cleanNew = newName.trim().replace(/[^a-zA-Z0-9_-]/g, '-');
    if (!cleanNew) throw new Error('New skill name is required.');
    const updatedMd = found.rawMarkdown.replace(/^(name:\s*).+$/m, `$1${cleanNew}`);
    return this.createOrSaveSkill(updatedMd, 'user');
  }

  deleteSkill(dirPath: string): SkillsSnapshot {
    const resolved = path.resolve(dirPath);
    if (this.builtinDir && resolved.startsWith(path.resolve(this.builtinDir))) {
      throw new Error('Built-in skills cannot be deleted.');
    }
    fs.rmSync(resolved, { recursive: true, force: true });
    this.state.trustedDirs = this.state.trustedDirs.filter((d) => path.resolve(d) !== resolved);
    this.savePersistedState();
    const snap = this.reload();
    this.onChange?.(snap);
    return snap;
  }

  exportZip(dirPath: string, outZipPath: string): void {
    exportSkillToZip(dirPath, outZipPath);
  }

  private resetWatchers(): void {
    for (const w of this.watchers) {
      try { w.close(); } catch { /* ignore */ }
    }
    this.watchers = [];

    const dirs = [this.userDir, this.projectDir].filter((d): d is string => Boolean(d && fs.existsSync(d)));
    for (const dir of dirs) {
      try {
        const watcher = fs.watch(dir, { recursive: true }, () => {
          if (this.debounceTimer) clearTimeout(this.debounceTimer);
          this.debounceTimer = setTimeout(() => {
            const snap = this.reload();
            this.onChange?.(snap);
          }, 150);
        });
        this.watchers.push(watcher);
      } catch {
        // ignore watch errors
      }
    }
  }

  dispose(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    for (const w of this.watchers) {
      try { w.close(); } catch { /* ignore */ }
    }
    this.watchers = [];
  }
}
