import {
  FolderGit2,
  FolderOpen,
  GitBranch,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { ProjectInfo } from '../../shared/desktopTypes';

interface ProjectsViewProps {
  projects: ProjectInfo[];
  activeProjectPath: string | null;
  onOpenProject: () => void;
  onSelectProject: (rootPath: string) => void;
  onTrustProject: (rootPath: string) => void;
  onRemoveProject: (rootPath: string) => void;
}

export function ProjectsView(props: ProjectsViewProps) {
  return (
    <section className="page-stage" aria-label="Projects">
      <div className="page-inner">
        <div className="page-header">
          <div>
            <h1>Projects</h1>
            <p className="muted">Open a local folder to scope chats, git branches, and tools.</p>
          </div>
          <button
            type="button"
            className="btn-primary"
            onClick={props.onOpenProject}
            data-testid="projects-open-btn"
          >
            <Plus size={15} />
            <span>Open Project</span>
          </button>
        </div>

        {props.projects.length === 0 ? (
          <div className="empty-card" data-testid="projects-empty">
            <FolderOpen size={24} className="muted" />
            <h2>No recent projects</h2>
            <p className="muted">
              Choose a folder from your computer to start working with Omni Agent.
            </p>
            <button type="button" className="btn-primary" onClick={props.onOpenProject}>
              <FolderOpen size={14} />
              <span>Choose folder</span>
            </button>
          </div>
        ) : (
          <div className="projects-list">
            {props.projects.map((p) => {
              const isActive = p.rootPath === props.activeProjectPath;
              return (
                <div key={p.rootPath} className={`project-card ${isActive ? 'active' : ''}`}>
                  <div className="project-card-main">
                    <div className="project-icon">
                      <FolderGit2 size={18} />
                    </div>
                    <div className="project-meta">
                      <div className="project-name-row">
                        <span className="project-name">{p.name}</span>
                        {isActive && <span className="pill-ok">Active</span>}
                        {p.isGitRepo ? (
                          <span className="pill-neutral mono">
                            <GitBranch size={11} />
                            {p.branch ?? 'HEAD'}
                          </span>
                        ) : (
                          <span className="pill-neutral">no git repo</span>
                        )}
                      </div>
                      <span className="project-path mono">{p.rootPath}</span>
                    </div>
                  </div>

                  <div className="project-card-actions">
                    {p.trusted ? (
                      <span className="trust-chip ok">
                        <ShieldCheck size={13} />
                        Trusted
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => props.onTrustProject(p.rootPath)}
                      >
                        <ShieldAlert size={13} />
                        <span>Trust</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className={isActive ? 'btn-secondary' : 'btn-primary'}
                      onClick={() => props.onSelectProject(p.rootPath)}
                    >
                      {isActive ? 'Open' : 'Switch'}
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      title="Remove from recent projects"
                      aria-label={`Remove ${p.name}`}
                      onClick={() => props.onRemoveProject(p.rootPath)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
