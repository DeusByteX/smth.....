import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Cpu,
  Download,
  FileJson,
  Info,
  Palette,
  RotateCcw,
  ScrollText,
  Search,
  Shield,
  Sliders,
  Stethoscope,
  Upload,
} from 'lucide-react';
import type {
  FetchedModelItem,
  ProjectInfo,
  ProviderRecord,
  ProviderSavePayload,
  ProviderTestResult,
  SystemInfo,
} from '../../shared/desktopTypes';
import {
  SETTING_DEFINITIONS,
  SETTINGS_CATEGORIES,
  validateSettingValue,
  type SettingCategory,
} from '../../shared/settingsSchema';
import type { SettingsScope, SettingsSnapshot } from '../../main/settingsManager';
import { DiagnosticsView } from './DiagnosticsView';
import { ProvidersPanel } from './ProvidersPanel';
import { SkillsSettingsPanel } from './SkillsSettingsPanel';

interface SettingsViewProps {
  snapshot: SettingsSnapshot;
  hasProject: boolean;
  systemInfo: SystemInfo;
  providers: ProviderRecord[];
  defaultProviderId: string;
  onSetValue: (scope: SettingsScope, key: string, value: unknown) => Promise<void>;
  onResetSection: (scope: SettingsScope, category: SettingCategory) => Promise<void>;
  onExport: () => Promise<string>;
  onImport: (rawText: string) => Promise<{ skipped: string[] }>;
  onOpenSettingsFile: () => Promise<void>;
  onSetDefaultProvider: (id: string) => Promise<void>;
  onSaveProvider: (input: ProviderSavePayload) => Promise<ProviderRecord>;
  onSetProviderEnabled: (id: string, enabled: boolean) => Promise<void>;
  onDuplicateProvider: (id: string) => Promise<void>;
  onReorderProvider: (id: string, direction: 'up' | 'down') => Promise<void>;
  onDeleteProvider: (id: string) => Promise<void>;
  onTestProvider: (input: {
    baseUrl: string;
    model: string;
    kind: ProviderRecord['kind'];
    apiKey?: string;
    providerId?: string;
    orgId?: string;
    customHeaders?: Record<string, string>;
    chatTimeoutMs?: number;
  }) => Promise<ProviderTestResult>;
  onFetchModels: (input: {
    baseUrl: string;
    kind: ProviderRecord['kind'];
    apiKey?: string;
    providerId?: string;
    orgId?: string;
    customHeaders?: Record<string, string>;
  }) => Promise<{ ok: boolean; models: string[]; items: FetchedModelItem[]; error?: string }>;
}

const CATEGORY_ICONS: Record<SettingCategory, typeof Sliders> = {
  general: Sliders,
  appearance: Palette,
  agent: Bot,
  providers: Cpu,
  skills: Bot,
  rules: ScrollText,
  permissions: Shield,
  diagnostics: Stethoscope,
  about: Info,
};

export function SettingsView(props: SettingsViewProps) {
  const [category, setCategory] = useState<SettingCategory>('general');
  const [scope, setScope] = useState<SettingsScope>('user');
  const [query, setQuery] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [copiedInfo, setCopiedInfo] = useState(false);
  const [trustedProjects, setTrustedProjects] = useState<ProjectInfo[]>([]);

  const refreshTrusted = async () => {
    const list = await window.omni.projects.list();
    setTrustedProjects(list.filter((p) => p.trusted));
  };

  useEffect(() => {
    if (category === 'permissions') {
      void refreshTrusted();
    }
  }, [category]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const scopeValues = scope === 'project' ? props.snapshot.project : props.snapshot.user;

  const matchingDefs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return SETTING_DEFINITIONS.filter((d) => d.category === category);
    }
    return SETTING_DEFINITIONS.filter(
      (d) =>
        d.label.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.key.toLowerCase().includes(q) ||
        d.keywords.some((k) => k.toLowerCase().includes(q))
    );
  }, [category, query]);

  const handleFieldChange = async (key: string, rawValue: unknown) => {
    const check = validateSettingValue(key, rawValue);
    if (!check.ok) {
      setErrors((prev) => ({ ...prev, [key]: check.error }));
      return;
    }
    setErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    await props.onSetValue(scope, key, check.value);
  };

  const handleExport = async () => {
    const json = await props.onExport();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'omni-code-settings.json';
    a.click();
    URL.revokeObjectURL(url);
    setBanner('Exported settings JSON (secrets excluded).');
    setTimeout(() => setBanner(null), 2600);
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = await props.onImport(text);
      setBanner(
        res.skipped.length > 0
          ? `Imported settings. Skipped ${res.skipped.length} unrecognized/secret key(s).`
          : 'Imported settings successfully.'
      );
    } catch (err) {
      setBanner(err instanceof Error ? err.message : 'Failed to import settings.');
    }
    setTimeout(() => setBanner(null), 3500);
  };

  const handleCopySystemInfo = async () => {
    const lines = [
      `Omni-Code: ${props.systemInfo.appVersion}`,
      `Electron: ${props.systemInfo.electronVersion}`,
      `Node.js: ${props.systemInfo.nodeVersion}`,
      `Platform: ${props.systemInfo.platform} (${props.systemInfo.arch})`,
      `OS Keychain (safeStorage): ${props.systemInfo.safeStorageAvailable ? 'available' : 'unavailable'}`,
    ].join('\n');
    await navigator.clipboard.writeText(lines);
    setCopiedInfo(true);
    setTimeout(() => setCopiedInfo(false), 1800);
  };

  const activeCategoryMeta = SETTINGS_CATEGORIES.find((c) => c.id === category)!;

  return (
    <section className="settings-shell" aria-label="Settings">
      {/* Left Category Navigation */}
      <aside className="settings-nav">
        <div className="search-field">
          <Search size={13} className="muted" />
          <input
            type="text"
            placeholder="Search settings…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search settings"
            data-testid="settings-search-input"
          />
        </div>

        <div className="settings-cat-list" role="tablist" aria-label="Settings categories">
          {SETTINGS_CATEGORIES.map((cat) => {
            const Icon = CATEGORY_ICONS[cat.id];
            const isActive = !query.trim() && category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`nav-item ${isActive ? 'active' : ''}`}
                onClick={() => {
                  setQuery('');
                  setCategory(cat.id);
                }}
                data-testid={`settings-cat-${cat.id}`}
              >
                <Icon size={14} />
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Content Area with Pinned Header */}
      <div className="settings-main">
        <header className="settings-header">
          <div className="settings-header-title">
            <h1 data-testid="settings-heading">Settings</h1>
            <p className="muted">
              {query.trim()
                ? `Search results for "${query.trim()}"`
                : activeCategoryMeta.description}
            </p>
          </div>

          <div className="settings-header-actions">
            <div className="toggle-group" role="group" aria-label="Settings scope">
              <button
                type="button"
                className={`toggle-btn ${scope === 'user' ? 'active' : ''}`}
                onClick={() => setScope('user')}
                data-testid="settings-scope-user"
              >
                User
              </button>
              <button
                type="button"
                className={`toggle-btn ${scope === 'project' ? 'active' : ''}`}
                disabled={!props.hasProject}
                title={props.hasProject ? 'Override settings for active project' : 'Open a project to use project overrides'}
                onClick={() => setScope('project')}
                data-testid="settings-scope-project"
              >
                Project
              </button>
            </div>

            <button
              type="button"
              className="btn-secondary"
              onClick={() => void props.onOpenSettingsFile()}
              title="Open settings.json"
            >
              <FileJson size={13} />
              <span>JSON</span>
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void handleExport()}
              data-testid="settings-export-btn"
            >
              <Download size={13} />
              <span>Export</span>
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={13} />
              <span>Import</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              hidden
              onChange={(e) => {
                void handleImportFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </header>

        {banner && (
          <div className="feedback-banner ok" role="status">
            <Check size={14} />
            <span>{banner}</span>
          </div>
        )}

        <div className="settings-scroll">
          {!query.trim() && category === 'providers' ? (
            <ProvidersPanel
              providers={props.providers}
              defaultProviderId={props.defaultProviderId}
              safeStorageAvailable={props.systemInfo.safeStorageAvailable}
              onSetDefault={props.onSetDefaultProvider}
              onSave={props.onSaveProvider}
              onSetEnabled={props.onSetProviderEnabled}
              onDuplicate={props.onDuplicateProvider}
              onReorder={props.onReorderProvider}
              onDelete={props.onDeleteProvider}
              onTest={props.onTestProvider}
              onFetchModels={props.onFetchModels}
            />
          ) : !query.trim() && category === 'skills' ? (
            <SkillsSettingsPanel />
          ) : !query.trim() && category === 'diagnostics' ? (
            <DiagnosticsView />
          ) : !query.trim() && category === 'about' ? (
            <div className="settings-card">
              <div className="settings-card-header space-between">
                <div className="header-left">
                  <Info size={15} />
                  <h2>About Omni-Code</h2>
                </div>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void handleCopySystemInfo()}
                >
                  {copiedInfo ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedInfo ? 'Copied' : 'Copy system info'}</span>
                </button>
              </div>
              <div className="about-grid mono">
                <div><span className="muted">Omni-Code</span> <strong>{props.systemInfo.appVersion}</strong></div>
                <div><span className="muted">Electron</span> <span>{props.systemInfo.electronVersion}</span></div>
                <div><span className="muted">Node.js</span> <span>{props.systemInfo.nodeVersion}</span></div>
                <div><span className="muted">Platform</span> <span>{props.systemInfo.platform} ({props.systemInfo.arch})</span></div>
                <div><span className="muted">OS Keychain</span> <span>{props.systemInfo.safeStorageAvailable ? 'Available (safeStorage)' : 'Unavailable'}</span></div>
              </div>
              <p className="privacy-note">
                Omni-Code sends zero telemetry. API keys are encrypted locally with your OS keychain and are never included in exports, logs, or chat history.
              </p>
            </div>
          ) : (
            <div className="settings-card">
              <div className="settings-card-header space-between">
                <h2>
                  {query.trim()
                    ? `${matchingDefs.length} matching setting${matchingDefs.length === 1 ? '' : 's'}`
                    : activeCategoryMeta.label}
                </h2>
                {!query.trim() && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void props.onResetSection(scope, category)}
                    data-testid="settings-reset-section"
                  >
                    <RotateCcw size={13} />
                    <span>Reset section to defaults</span>
                  </button>
                )}
              </div>

              {matchingDefs.length === 0 ? (
                <div className="empty-state-sm">No settings match "{query.trim()}".</div>
              ) : (
                <div className="settings-items-list">
                  {matchingDefs.map((def) => {
                    const effectiveVal = props.snapshot.effective[def.key];
                    const isModified =
                      Object.prototype.hasOwnProperty.call(scopeValues, def.key) &&
                      scopeValues[def.key] !== def.default;
                    const err = errors[def.key];

                    return (
                      <div key={def.key} className="setting-row" data-testid={`setting-${def.key}`}>
                        <div className="setting-info">
                          <div className="setting-label-row">
                            <span className="setting-label">{def.label}</span>
                            {isModified && (
                              <span className="modified-badge" data-testid={`modified-${def.key}`}>
                                modified
                              </span>
                            )}
                            {def.restartRequired && (
                              <span className="pill-neutral">restart required</span>
                            )}
                          </div>
                          <span className="setting-desc">{def.description}</span>
                          {err && <span className="field-error">{err}</span>}
                        </div>

                        <div className="setting-control">
                          {def.control === 'boolean' && (
                            <label className="switch-label">
                              <input
                                type="checkbox"
                                checked={Boolean(effectiveVal)}
                                onChange={(e) => void handleFieldChange(def.key, e.target.checked)}
                                data-testid={`input-${def.key}`}
                              />
                              <span>{Boolean(effectiveVal) ? 'On' : 'Off'}</span>
                            </label>
                          )}

                          {def.control === 'select' && (
                            <select
                              value={String(effectiveVal)}
                              onChange={(e) => void handleFieldChange(def.key, e.target.value)}
                              data-testid={`input-${def.key}`}
                            >
                              {def.options?.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          )}

                          {def.control === 'text' && (
                            <input
                              type="text"
                              value={String(effectiveVal ?? '')}
                              placeholder={'placeholder' in def ? def.placeholder : undefined}
                              onChange={(e) => void handleFieldChange(def.key, e.target.value)}
                              data-testid={`input-${def.key}`}
                            />
                          )}

                          {def.control === 'textarea' && (
                            <textarea
                              rows={3}
                              value={String(effectiveVal ?? '')}
                              placeholder={'placeholder' in def ? def.placeholder : undefined}
                              onChange={(e) => void handleFieldChange(def.key, e.target.value)}
                              data-testid={`input-${def.key}`}
                            />
                          )}

                          {def.control === 'number' && (
                            <input
                              type="number"
                              min={'min' in def ? def.min : undefined}
                              max={'max' in def ? def.max : undefined}
                              step={'step' in def ? def.step : 1}
                              value={Number(effectiveVal ?? def.default)}
                              onChange={(e) => {
                                const num = Number(e.target.value);
                                if (!Number.isNaN(num)) {
                                  void handleFieldChange(def.key, num);
                                }
                              }}
                              data-testid={`input-${def.key}`}
                            />
                          )}

                          {def.control === 'color' && (
                            <div className="color-input-wrap">
                              <input
                                type="color"
                                value={String(effectiveVal ?? def.default)}
                                onChange={(e) => void handleFieldChange(def.key, e.target.value)}
                                aria-label={def.label}
                              />
                              <input
                                type="text"
                                className="mono"
                                value={String(effectiveVal ?? def.default)}
                                onChange={(e) => void handleFieldChange(def.key, e.target.value)}
                                data-testid={`input-${def.key}`}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {!query.trim() && category === 'permissions' && (
                    <div className="setting-row" style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '10px', marginTop: '12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <strong>Trusted folders</strong>
                          <div className="muted" style={{ fontSize: '12px' }}>
                            Folders where Omni Agent is allowed to write files and run commands.
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={async () => {
                            const ws = await window.omni.workspace.openDialog();
                            if (ws) {
                              await window.omni.workspace.trust(ws.rootPath);
                              await refreshTrusted();
                            }
                          }}
                          data-testid="trusted-folders-add-btn"
                        >
                          Add folder
                        </button>
                      </div>
                      <div data-testid="trusted-folders-list" style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {trustedProjects.length === 0 ? (
                          <div className="muted" style={{ fontSize: '12px' }}>No trusted folders yet.</div>
                        ) : (
                          trustedProjects.map((proj) => (
                            <div
                              key={proj.rootPath}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                padding: '6px 10px',
                                borderRadius: '6px',
                                background: 'rgba(255,255,255,0.03)',
                              }}
                            >
                              <span className="mono" style={{ fontSize: '12px' }}>{proj.rootPath}</span>
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={async () => {
                                  await window.omni.workspace.untrust(proj.rootPath);
                                  await refreshTrusted();
                                }}
                              >
                                Remove
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
