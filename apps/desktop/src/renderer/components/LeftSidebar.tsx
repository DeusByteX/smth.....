import { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  FolderOpen,
  Home,
  Layers,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { SessionSummary } from '@omni/engine';

export type ActiveRoute = 'home' | 'chat' | 'editor' | 'projects' | 'models' | 'settings';

interface LeftSidebarProps {
  route: ActiveRoute;
  onNavigate: (route: ActiveRoute) => void;
  sessions: SessionSummary[];
  activeSessionId: string;
  onNewChat: () => void;
  onSelectSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => void;
  onDeleteSession: (id: string) => void;
  runtimeLabel: string;
  runtimeSub: string;
  runtimeHealthy: boolean;
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}

export function LeftSidebar(props: LeftSidebarProps) {
  const [query, setQuery] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return props.sessions;
    return props.sessions.filter((s) => s.title.toLowerCase().includes(q));
  }, [props.sessions, query]);

  const startRename = (session: SessionSummary) => {
    setConfirmDeleteId(null);
    setRenamingId(session.id);
    setRenameDraft(session.title);
  };

  const commitRename = () => {
    if (renamingId && renameDraft.trim()) {
      props.onRenameSession(renamingId, renameDraft.trim());
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  return (
    <aside className="sidebar-left" aria-label="Primary navigation">
      <div className="sidebar-top">
        <button
          type="button"
          className="new-chat-btn"
          onClick={props.onNewChat}
          data-testid="new-chat-btn"
        >
          <Plus size={15} />
          <span>New Chat</span>
          <span className="shortcut-hint mono">Ctrl+N</span>
        </button>

        <nav className="nav-list" aria-label="Sections">
          <button
            type="button"
            className={`nav-item ${props.route === 'home' ? 'active' : ''}`}
            onClick={() => props.onNavigate('home')}
            data-testid="nav-home"
          >
            <Home size={15} />
            <span>Home</span>
          </button>
          <button
            type="button"
            className={`nav-item ${props.route === 'projects' ? 'active' : ''}`}
            onClick={() => props.onNavigate('projects')}
            data-testid="nav-projects"
          >
            <FolderOpen size={15} />
            <span>Projects</span>
          </button>
          <button
            type="button"
            className={`nav-item ${props.route === 'editor' ? 'active' : ''}`}
            onClick={() => props.onNavigate('editor')}
            data-testid="nav-editor"
          >
            <Code2 size={15} />
            <span>Editor</span>
          </button>
          <button
            type="button"
            className={`nav-item ${props.route === 'models' ? 'active' : ''}`}
            onClick={() => props.onNavigate('models')}
            data-testid="nav-models"
          >
            <Layers size={15} />
            <span>Models</span>
          </button>
          <button
            type="button"
            className={`nav-item ${props.route === 'settings' ? 'active' : ''}`}
            onClick={() => props.onNavigate('settings')}
            data-testid="nav-settings"
          >
            <Settings size={15} />
            <span>Settings</span>
          </button>
        </nav>

        <div className="recent-chats-section">
          <div className="section-label">
            <span>Recent Chats</span>
            <span className="mono">{props.sessions.length}</span>
          </div>

          <div className="search-field">
            <Search size={13} className="muted" />
            <input
              type="text"
              placeholder="Search chats…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search recent chats"
              data-testid="chat-search-input"
            />
          </div>

          <div className="chats-scroll">
            {filtered.length === 0 ? (
              <div className="empty-state-sm" data-testid="chats-empty">
                {query.trim() ? 'No matching chats' : 'No chats yet'}
              </div>
            ) : (
              filtered.map((s) => (
                <div
                  key={s.id}
                  className={`chat-row ${s.id === props.activeSessionId ? 'active' : ''}`}
                >
                  {renamingId === s.id ? (
                    <div className="chat-rename-row">
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        autoFocus
                        aria-label="Rename chat"
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Save rename"
                        onClick={commitRename}
                      >
                        <Check size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Cancel rename"
                        onClick={() => setRenamingId(null)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ) : confirmDeleteId === s.id ? (
                    <div className="chat-rename-row">
                      <span className="confirm-text">Delete chat?</span>
                      <button
                        type="button"
                        className="icon-btn danger"
                        aria-label="Confirm delete"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          props.onDeleteSession(s.id);
                        }}
                      >
                        <Check size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Cancel delete"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="chat-row-main"
                        onClick={() => props.onSelectSession(s.id)}
                      >
                        <MessageSquare size={13} className="muted shrink-0" />
                        <span className="chat-row-text">
                          <span className="chat-row-title">{s.title}</span>
                          <span className="chat-row-time">{formatRelativeTime(s.updatedAt)}</span>
                        </span>
                      </button>
                      <div className="chat-row-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          title="Rename chat"
                          aria-label={`Rename ${s.title}`}
                          onClick={() => startRename(s)}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn danger"
                          title="Delete chat"
                          aria-label={`Delete ${s.title}`}
                          onClick={() => {
                            setRenamingId(null);
                            setConfirmDeleteId(s.id);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Real Runtime Status Card */}
      <div className="runtime-card" data-testid="runtime-status-card">
        <div className="mascot-badge" aria-hidden="true">
          <Sparkles size={16} strokeWidth={2} />
        </div>
        <div className="runtime-meta">
          <div className="runtime-title-row">
            <span className="runtime-title">Omni Agent</span>
            <span className={`runtime-dot ${props.runtimeHealthy ? 'ok' : 'warn'}`} />
          </div>
          <span className="runtime-sub">{props.runtimeLabel}</span>
          <span className="runtime-sub subtle">{props.runtimeSub}</span>
        </div>
      </div>
    </aside>
  );
}
