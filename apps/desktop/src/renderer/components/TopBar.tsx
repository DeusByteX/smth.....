import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Copy,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Minus,
  Plus,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { EffectsMode, GitBranchesResult, ProjectInfo } from '../../shared/desktopTypes';
import type { HubModelEntry } from '../../shared/modelsHub';
import { ModelQuickSwitcher } from './ModelQuickSwitcher';

interface TopBarProps {
  projects: ProjectInfo[];
  activeProjectPath: string | null;
  activeProjectName: string | null;
  gitInfo: GitBranchesResult | null;
  gitError: string | null;
  onDismissGitError: () => void;
  hubEntries: HubModelEntry[];
  activeModelKey: string;
  recentModelKeys: string[];
  switcherOpenExternal: boolean;
  agentStatusText?: string;
  agentBusy?: boolean;
  onSwitcherExternalClose: () => void;
  onSelectModelEntry: (entry: HubModelEntry) => void;
  onOpenModelsHub: () => void;
  effectsMode: EffectsMode;
  maximized: boolean;
  onSelectProject: (rootPath: string) => void;
  onOpenProject: () => void;
  onRemoveProject: (rootPath: string) => void;
  onSwitchBranch: (branch: string) => void;
  onOpenSettings: () => void;
  onEffectsChange: (mode: EffectsMode) => void;
  onMinimize: () => void;
  onMaximize: () => void;
  onClose: () => void;
}

export function TopBar(props: TopBarProps) {
  const [openMenu, setOpenMenu] = useState<'project' | 'branch' | null>(null);
  const barRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  return (
    <>
      <header ref={barRef} className="topbar">
        <div className="topbar-left">
          <span className="brand">
            <span className="brand-sparkle" aria-hidden="true">
              <Sparkles size={13} strokeWidth={2.2} />
            </span>
            <span>Omni-Code</span>
          </span>

          {/* Project Selector */}
          <div className="dropdown-wrap">
            <button
              type="button"
              className={`selector-chip ${props.activeProjectPath ? 'active' : ''}`}
              aria-haspopup="menu"
              aria-expanded={openMenu === 'project'}
              onClick={() => setOpenMenu((m) => (m === 'project' ? null : 'project'))}
              data-testid="topbar-project-btn"
            >
              <FolderOpen size={14} />
              <span className="chip-text">
                {props.activeProjectName ?? 'No project open'}
              </span>
              <ChevronDown size={13} className="muted" />
            </button>

            {openMenu === 'project' && (
              <div className="dropdown-menu" role="menu">
                <button
                  type="button"
                  className="dropdown-item accent"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    props.onOpenProject();
                  }}
                >
                  <Plus size={14} />
                  <span>Open folder…</span>
                </button>
                {props.projects.length > 0 && <div className="dropdown-sep" />}
                {props.projects.length === 0 ? (
                  <div className="dropdown-empty">No recent projects</div>
                ) : (
                  props.projects.map((p) => (
                    <div key={p.rootPath} className="dropdown-row">
                      <button
                        type="button"
                        className={`dropdown-item ${p.rootPath === props.activeProjectPath ? 'selected' : ''}`}
                        role="menuitem"
                        onClick={() => {
                          setOpenMenu(null);
                          props.onSelectProject(p.rootPath);
                        }}
                      >
                        <FolderGit2 size={14} />
                        <span className="dropdown-label">{p.name}</span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title={`Remove ${p.name} from recent`}
                        aria-label={`Remove ${p.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onRemoveProject(p.rootPath);
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Git Branch Selector */}
          {props.activeProjectPath && (
            <div className="dropdown-wrap">
              <button
                type="button"
                className="selector-chip"
                disabled={!props.gitInfo?.isRepo}
                aria-haspopup="menu"
                aria-expanded={openMenu === 'branch'}
                title={props.gitInfo?.isRepo ? 'Switch git branch' : 'No git repository detected'}
                onClick={() => setOpenMenu((m) => (m === 'branch' ? null : 'branch'))}
                data-testid="topbar-branch-btn"
              >
                <GitBranch size={14} />
                <span className="mono chip-text">
                  {props.gitInfo?.isRepo
                    ? `${props.gitInfo.current ?? 'HEAD'}${props.gitInfo.dirty ? '*' : ''}`
                    : 'no git repo'}
                </span>
                {props.gitInfo?.isRepo && <ChevronDown size={13} className="muted" />}
              </button>

              {openMenu === 'branch' && props.gitInfo?.isRepo && (
                <div className="dropdown-menu" role="menu">
                  {props.gitInfo.branches.length === 0 ? (
                    <div className="dropdown-empty">No local branches</div>
                  ) : (
                    props.gitInfo.branches.map((branch) => (
                      <button
                        key={branch}
                        type="button"
                        className={`dropdown-item ${branch === props.gitInfo?.current ? 'selected' : ''}`}
                        role="menuitem"
                        onClick={() => {
                          setOpenMenu(null);
                          props.onSwitchBranch(branch);
                        }}
                      >
                        <GitBranch size={14} />
                        <span className="mono dropdown-label">{branch}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          <span className="status-pill" data-testid="agent-status-pill">
            <span className={`status-dot ${props.agentBusy ? 'busy' : ''}`} />
            <span>{props.agentStatusText ?? 'Omni Agent · Ready'}</span>
          </span>
        </div>

        <div className="topbar-right">
          {/* Custom Model Quick Switcher Popover */}
          <ModelQuickSwitcher
            entries={props.hubEntries}
            activeKey={props.activeModelKey}
            recentKeys={props.recentModelKeys}
            openExternal={props.switcherOpenExternal}
            onExternalClose={props.onSwitcherExternalClose}
            onSelect={props.onSelectModelEntry}
            onOpenHub={props.onOpenModelsHub}
            onAddProvider={props.onOpenSettings}
            variant="topbar"
            align="right"
          />

          <div className="toggle-group" role="group" aria-label="Effects mode">
            <button
              type="button"
              className={`toggle-btn ${props.effectsMode === 'full' ? 'active' : ''}`}
              onClick={() => props.onEffectsChange('full')}
              data-testid="effects-full-btn"
            >
              Full
            </button>
            <button
              type="button"
              className={`toggle-btn ${props.effectsMode === 'calm' ? 'active' : ''}`}
              onClick={() => props.onEffectsChange('calm')}
              data-testid="effects-calm-btn"
            >
              Calm
            </button>
          </div>

          <div className="win-controls">
            <button
              type="button"
              className="win-btn"
              aria-label="Minimize"
              onClick={props.onMinimize}
            >
              <Minus size={15} />
            </button>
            <button
              type="button"
              className="win-btn"
              aria-label={props.maximized ? 'Restore' : 'Maximize'}
              onClick={props.onMaximize}
            >
              {props.maximized ? <Copy size={12} /> : <Square size={12} />}
            </button>
            <button
              type="button"
              className="win-btn close"
              aria-label="Close"
              onClick={props.onClose}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      </header>

      {props.gitError && (
        <div className="inline-error-bar" role="alert">
          <span>{props.gitError}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss error"
            onClick={props.onDismissGitError}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </>
  );
}
