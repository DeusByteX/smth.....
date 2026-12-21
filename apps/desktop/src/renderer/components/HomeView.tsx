import { useState } from 'react';
import {
  ArrowUp,
  Bug,
  Cpu,
  FlaskConical,
  FolderOpen,
  Hammer,
  MessageSquareCode,
  Paperclip,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { WorkspaceInfo } from '@omni/engine';
import type { AttachmentInfo } from '../../shared/desktopTypes';
import type { HubModelEntry } from '../../shared/modelsHub';
import { ModelQuickSwitcher } from './ModelQuickSwitcher';

interface HomeViewProps {
  profileName: string;
  workspace: WorkspaceInfo | null;
  hubEntries: HubModelEntry[];
  activeModelKey: string;
  recentModelKeys: string[];
  prompt: string;
  attachments: AttachmentInfo[];
  onPromptChange: (value: string) => void;
  onAttachFiles: () => void;
  onRemoveAttachment: (filePath: string) => void;
  onOpenProject: () => void;
  onTrustWorkspace: () => void;
  onSelectModelEntry: (entry: HubModelEntry) => void;
  onOpenModelsHub: () => void;
  onOpenSettings: () => void;
  onSubmit: () => void;
}

const QUICK_ACTIONS = [
  {
    id: 'build',
    label: 'Build something',
    icon: Hammer,
    prompt: 'Build a new feature in this project. Ask me what I want to create first.',
  },
  {
    id: 'fix',
    label: 'Fix a bug',
    icon: Bug,
    prompt: 'Help me diagnose and fix a bug in this codebase. Start by asking for the error or symptom.',
  },
  {
    id: 'explain',
    label: 'Explain my code',
    icon: MessageSquareCode,
    prompt: 'Inspect the repository structure and explain how the main modules fit together.',
  },
  {
    id: 'tests',
    label: 'Run tests',
    icon: FlaskConical,
    prompt: 'Detect and run the test suite for this project, then summarize any failures.',
  },
  {
    id: 'refactor',
    label: 'Refactor project',
    icon: RefreshCw,
    prompt: 'Review the codebase and propose safe, targeted refactors to improve clarity and maintainability.',
  },
];

function getGreetingPrefix(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function basename(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

export function HomeView(props: HomeViewProps) {
  const [trustDismissed, setTrustDismissed] = useState(false);
  const greeting = props.profileName.trim()
    ? `${getGreetingPrefix()}, ${props.profileName.trim()}`
    : getGreetingPrefix();

  return (
    <section className="home-stage" aria-label="Home">
      <div className="glow-wave" aria-hidden="true" />

      <div className="home-inner">
        <div className="home-hero">
          <span className="hero-badge">
            <Sparkles size={13} />
            <span>Omni Agent</span>
          </span>
          <h1 data-testid="home-greeting">{greeting}</h1>
          <p className="home-sub">
            What would you like to build, debug, or inspect today?
          </p>
        </div>

        {props.workspace && !props.workspace.trusted && !trustDismissed && (
          <div className="trust-card" role="region" aria-label="Workspace trust" data-testid="home-trust-card">
            <div className="trust-left">
              <ShieldAlert size={16} className="warn-icon" />
              <div>
                <div className="trust-title">Trust this folder?</div>
                <div className="trust-sub">
                  {props.workspace.rootPath} is untrusted. Running commands and writing files stay disabled until you trust it.
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setTrustDismissed(true)}
                data-testid="home-read-only-btn"
              >
                Open read-only
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={props.onTrustWorkspace}
                data-testid="home-trust-btn"
              >
                Trust folder
              </button>
            </div>
          </div>
        )}

        <div className="prompt-card" data-testid="home-prompt-card">
          {props.attachments.length > 0 && (
            <div className="attachment-list">
              {props.attachments.map((file) => (
                <span key={file.path} className="attachment-chip">
                  <Paperclip size={12} />
                  <span>{file.name}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => props.onRemoveAttachment(file.path)}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <textarea
            className="prompt-textarea"
            placeholder="Describe a task for Omni Agent…"
            value={props.prompt}
            onChange={(e) => props.onPromptChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) return;
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                props.onSubmit();
              }
            }}
            data-testid="home-prompt-input"
          />

          <div className="prompt-toolbar">
            <div className="prompt-tools-left">
              <button
                type="button"
                className="tool-chip"
                onClick={props.onAttachFiles}
              >
                <Paperclip size={13} />
                <span>Attach</span>
              </button>

              <button
                type="button"
                className="tool-chip"
                onClick={props.onOpenProject}
              >
                <FolderOpen size={13} />
                <span>{props.workspace ? basename(props.workspace.rootPath) : 'Project'}</span>
              </button>

              {props.hubEntries.length > 0 ? (
                <ModelQuickSwitcher
                  entries={props.hubEntries}
                  activeKey={props.activeModelKey}
                  recentKeys={props.recentModelKeys}
                  onSelect={props.onSelectModelEntry}
                  onOpenHub={props.onOpenModelsHub}
                  onAddProvider={props.onOpenSettings}
                  variant="prompt"
                  align="left"
                />
              ) : (
                <button
                  type="button"
                  className="tool-chip warning"
                  onClick={props.onOpenSettings}
                  data-testid="no-model-link"
                >
                  <Cpu size={13} />
                  <span>No model configured — Open Settings</span>
                </button>
              )}
            </div>

            <button
              type="button"
              className="send-btn"
              disabled={!props.prompt.trim()}
              onClick={props.onSubmit}
              aria-label="Send prompt"
              data-testid="home-send-btn"
            >
              <ArrowUp size={16} strokeWidth={2.4} />
            </button>
          </div>
        </div>

        <div className="quick-chips" role="group" aria-label="Quick actions">
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.id}
                type="button"
                className="quick-chip"
                onClick={() => props.onPromptChange(action.prompt)}
                data-testid={`quick-chip-${action.id}`}
              >
                <Icon size={13} />
                <span>{action.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
