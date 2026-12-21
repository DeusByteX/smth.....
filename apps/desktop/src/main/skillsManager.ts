import fs from 'node:fs';
import path from 'node:path';
import {
  buildSkillsPromptSection,
  loadSkillsFromRoots,
  type LoadSkillsResult,
  type SkillRecord,
} from '@omni/engine';

interface PersistedSkillsState {
  trustedDirs: string[];
  disabledNames: string[];
}

export interface SkillsSnapshot extends LoadSkillsResult {
  promptWarning?: string;
  promptTokens: number;
}

export class SkillsManager {
  private readonly userDir: string;
  private readonly builtinDir?: string;
  private readonly stateFilePath: string;
  private projectDir?: string;
  private state: PersistedSkillsState = { trustedDirs: [], disabledNames: [] };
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
        };
      }
    } catch {
      this.state = { trustedDirs: [], disabledNames: [] };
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
    this.snapshot = {
      ...loaded,
      promptWarning: promptSection.warning,
      promptTokens: promptSection.tokensUsed,
    };
    return this.snapshot;
  }

  getSnapshot(): SkillsSnapshot {
    return this.snapshot;
  }

  getSkillByName(name: string): SkillRecord | undefined {
    return this.snapshot.skills.find((s) => s.active && s.name === name);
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

  private resetWatchers(): void {
    for (const w of this.watchers) {
      try {
        w.close();
      } catch {
        // ignore
      }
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
        // ignore watch errors on unsupported FS
      }
    }
  }

  dispose(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    for (const w of this.watchers) {
      try {
        w.close();
      } catch {
        // ignore
      }
    }
    this.watchers = [];
  }
}
