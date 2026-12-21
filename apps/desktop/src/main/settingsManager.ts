import fs from 'node:fs';
import path from 'node:path';
import type { SettingsMap } from '../shared/settingsSchema';
import {
  exportSettingsJson,
  getDefaultSettings,
  importSettingsJson,
  resolveEffectiveSettings,
  sanitizeSettingsRecord,
  SETTING_DEFINITIONS,
  validateSettingValue,
  type SettingCategory,
} from '../shared/settingsSchema';
import type { LocalStore } from './storage';

export type SettingsScope = 'user' | 'project';

export interface SettingsSnapshot {
  defaults: SettingsMap;
  user: Partial<SettingsMap>;
  project: Partial<SettingsMap>;
  effective: SettingsMap;
  userFilePath: string;
  projectFilePath: string | null;
}

const USER_SETTINGS_DB_KEY = 'omni.settings.v1';

export class SettingsManager {
  private readonly store: LocalStore;
  private readonly userFilePath: string;
  private watcher: fs.FSWatcher | null = null;
  private ignoreNextWatch = false;
  private activeProjectRoot: string | null = null;
  private onChange?: (snapshot: SettingsSnapshot) => void;

  constructor(store: LocalStore, userDataDir: string, onChange?: (snapshot: SettingsSnapshot) => void) {
    this.store = store;
    this.userFilePath = path.join(userDataDir, 'settings.json');
    this.onChange = onChange;
    this.bootstrapUserFile();
    this.startWatcher();
  }

  setActiveProject(rootPath: string | null): void {
    this.activeProjectRoot = rootPath ? path.resolve(rootPath) : null;
  }

  getUserFilePath(): string {
    return this.userFilePath;
  }

  getProjectFilePath(): string | null {
    if (!this.activeProjectRoot) return null;
    return path.join(this.activeProjectRoot, '.omni', 'settings.json');
  }

  private readUserFromStore(): Partial<SettingsMap> {
    const raw = this.store.getSetting(USER_SETTINGS_DB_KEY);
    if (raw) {
      try {
        return sanitizeSettingsRecord(JSON.parse(raw));
      } catch {
        // Fall through
      }
    }
    return {};
  }

  private readJsonFile(filePath: string | null): Partial<SettingsMap> {
    if (!filePath || !fs.existsSync(filePath)) return {};
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      return sanitizeSettingsRecord(JSON.parse(content));
    } catch {
      return {};
    }
  }

  private writeUser(user: Partial<SettingsMap>): void {
    const clean = sanitizeSettingsRecord(user);
    this.store.setSetting(USER_SETTINGS_DB_KEY, JSON.stringify(clean));
    // Mirror legacy keys used elsewhere
    if (clean['general.profileName'] !== undefined) {
      this.store.setSetting('profile.name', String(clean['general.profileName']));
    }
    if (clean['appearance.effectsMode'] !== undefined) {
      this.store.setSetting('omni.effects.mode', String(clean['appearance.effectsMode']));
    }

    fs.mkdirSync(path.dirname(this.userFilePath), { recursive: true });
    this.ignoreNextWatch = true;
    fs.writeFileSync(this.userFilePath, JSON.stringify(clean, null, 2), 'utf8');
    setTimeout(() => {
      this.ignoreNextWatch = false;
    }, 150);
  }

  private writeProject(project: Partial<SettingsMap>): void {
    const projectFile = this.getProjectFilePath();
    if (!projectFile) {
      throw new Error('Open a project folder before editing project settings.');
    }
    const clean = sanitizeSettingsRecord(project);
    fs.mkdirSync(path.dirname(projectFile), { recursive: true });
    fs.writeFileSync(projectFile, JSON.stringify(clean, null, 2), 'utf8');
  }

  private bootstrapUserFile(): void {
    if (fs.existsSync(this.userFilePath)) {
      const fileSettings = this.readJsonFile(this.userFilePath);
      this.store.setSetting(USER_SETTINGS_DB_KEY, JSON.stringify(fileSettings));
      return;
    }
    const initial = this.readUserFromStore();
    // Migrate legacy keys if present on first boot
    const legacyName = this.store.getSetting('profile.name');
    if (legacyName && initial['general.profileName'] === undefined) {
      initial['general.profileName'] = legacyName;
    }
    const legacyEffects = this.store.getSetting('omni.effects.mode');
    if ((legacyEffects === 'full' || legacyEffects === 'calm') && initial['appearance.effectsMode'] === undefined) {
      initial['appearance.effectsMode'] = legacyEffects;
    }
    this.writeUser(initial);
  }

  private startWatcher(): void {
    try {
      this.watcher = fs.watch(this.userFilePath, () => {
        if (this.ignoreNextWatch) return;
        const fromFile = this.readJsonFile(this.userFilePath);
        this.store.setSetting(USER_SETTINGS_DB_KEY, JSON.stringify(fromFile));
        this.onChange?.(this.getSnapshot());
      });
    } catch {
      // Optional watcher; settings still persist in SQLite and JSON.
    }
  }

  getSnapshot(): SettingsSnapshot {
    const defaults = getDefaultSettings();
    const user = this.readUserFromStore();
    const projectFilePath = this.getProjectFilePath();
    const project = this.readJsonFile(projectFilePath);
    const effective = resolveEffectiveSettings(user, project);

    return {
      defaults,
      user,
      project,
      effective,
      userFilePath: this.userFilePath,
      projectFilePath,
    };
  }

  setValue(scope: SettingsScope, key: string, value: unknown): SettingsSnapshot {
    const valid = validateSettingValue(key, value);
    if (!valid.ok) {
      throw new Error(valid.error);
    }
    const defaults = getDefaultSettings();
    const target = scope === 'project' ? { ...this.readJsonFile(this.getProjectFilePath()) } : { ...this.readUserFromStore() };

    if (scope === 'user' && valid.value === defaults[key as keyof SettingsMap]) {
      delete (target as Record<string, unknown>)[key];
    } else {
      (target as Record<string, unknown>)[key] = valid.value;
    }

    if (scope === 'project') {
      this.writeProject(target);
    } else {
      this.writeUser(target);
    }
    const snap = this.getSnapshot();
    this.onChange?.(snap);
    return snap;
  }

  resetSection(scope: SettingsScope, category: SettingCategory): SettingsSnapshot {
    const keys = new Set(
      SETTING_DEFINITIONS.filter((d) => d.category === category).map((d) => d.key)
    );
    const target = scope === 'project' ? { ...this.readJsonFile(this.getProjectFilePath()) } : { ...this.readUserFromStore() };
    for (const k of keys) {
      delete (target as Record<string, unknown>)[k];
    }
    if (scope === 'project') {
      this.writeProject(target);
    } else {
      this.writeUser(target);
    }
    const snap = this.getSnapshot();
    this.onChange?.(snap);
    return snap;
  }

  exportUserSettings(): string {
    return exportSettingsJson(this.readUserFromStore());
  }

  importUserSettings(rawText: string): { snapshot: SettingsSnapshot; skipped: string[] } {
    const res = importSettingsJson(rawText);
    if (!res.ok) {
      throw new Error(res.error);
    }
    const merged = { ...this.readUserFromStore(), ...res.settings };
    this.writeUser(merged);
    const snapshot = this.getSnapshot();
    this.onChange?.(snapshot);
    return { snapshot, skipped: res.skipped };
  }

  dispose(): void {
    this.watcher?.close();
    this.watcher = null;
  }
}
