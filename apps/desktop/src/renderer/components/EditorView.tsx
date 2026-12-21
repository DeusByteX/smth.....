import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileCode2,
  FlaskConical,
  Folder,
  FolderOpen,
  GitCompare,
  Plus,
  Search,
  Terminal as TerminalIcon,
  X,
} from 'lucide-react';
import type { ChangedFileItem } from '../state/chatReducer';

interface TreeEntry {
  name: string;
  relativePath: string;
  isDirectory: boolean;
}

interface OpenTab {
  relativePath: string;
  content: string;
  savedContent: string;
}

interface TerminalTab {
  id: string;
  label: string;
  output: string;
}

interface EditorViewProps {
  workspaceRoot: string | null;
  filesChanged: ChangedFileItem[];
  onOpenProject: () => void;
}

export function EditorView(props: EditorViewProps) {
  const [entries, setEntries] = useState<TreeEntry[]>([]);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ file: string; line: number; text: string }>>([]);
  const [rightTab, setRightTab] = useState<'files' | 'tests' | 'terminal'>('terminal');
  const [testRunResult, setTestRunResult] = useState<{
    ok: boolean;
    command: string;
    output: string;
    durationMs: number;
  } | null>(null);
  const [runningTests, setRunningTests] = useState(false);
  const [terminals, setTerminals] = useState<TerminalTab[]>([]);
  const [activeTermId, setActiveTermId] = useState<string | null>(null);
  const [termInput, setTermInput] = useState('');
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [quickOpenQuery, setQuickOpenQuery] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);

  const loadRoot = useCallback(async () => {
    if (!props.workspaceRoot) {
      setEntries([]);
      return;
    }
    const list = await window.omni.workspace.listTree('.');
    setEntries(list);
  }, [props.workspaceRoot]);

  useEffect(() => {
    void loadRoot();
  }, [loadRoot]);

  useEffect(() => {
    const unsubData = window.omni.terminal.onData(({ id, chunk }) => {
      setTerminals((prev) =>
        prev.map((t) => (t.id === id ? { ...t, output: (t.output + chunk).slice(-20_000) } : t))
      );
    });
    const unsubExit = window.omni.terminal.onExit(({ id, code }) => {
      setTerminals((prev) =>
        prev.map((t) =>
          t.id === id ? { ...t, output: `${t.output}\n[process exited: ${code ?? 'null'}]` } : t
        )
      );
    });
    return () => {
      unsubData();
      unsubExit();
    };
  }, []);

  const openFile = async (relativePath: string) => {
    const existing = tabs.find((t) => t.relativePath === relativePath);
    if (existing) {
      setActivePath(relativePath);
      return;
    }
    const res = await window.omni.workspace.readFile(relativePath);
    setTabs((prev) => [...prev, { relativePath, content: res.content, savedContent: res.content }]);
    setActivePath(relativePath);
  };

  const activeTab = useMemo(
    () => tabs.find((t) => t.relativePath === activePath) ?? null,
    [tabs, activePath]
  );

  const saveActive = useCallback(async () => {
    if (!activeTab) return;
    await window.omni.workspace.writeFile({
      relativePath: activeTab.relativePath,
      content: activeTab.content,
    });
    setTabs((prev) =>
      prev.map((t) =>
        t.relativePath === activeTab.relativePath ? { ...t, savedContent: t.content } : t
      )
    );
  }, [activeTab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveActive();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setQuickOpenOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveActive]);

  const handleSearch = async () => {
    if (!searchQuery.trim() || !props.workspaceRoot) return;
    const hits = await window.omni.workspace.searchFiles(searchQuery.trim());
    setSearchResults(hits);
  };

  const handleNewTerminal = async () => {
    const created = await window.omni.terminal.create();
    setTerminals((prev) => [
      ...prev,
      { id: created.id, label: `Shell ${prev.length + 1}`, output: `Started in ${created.cwd}\n` },
    ]);
    setActiveTermId(created.id);
    setRightTab('terminal');
  };

  const handleRunTests = async () => {
    setRunningTests(true);
    setRightTab('tests');
    try {
      const res = await window.omni.tests.run();
      setTestRunResult(res);
    } finally {
      setRunningTests(false);
    }
  };

  if (!props.workspaceRoot) {
    return (
      <section className="home-stage" data-testid="editor-view">
        <div className="home-inner" style={{ alignItems: 'center', textAlign: 'center' }}>
          <FolderOpen size={32} className="accent-text" />
          <h2>No project open</h2>
          <p className="muted">Open a workspace folder to browse files, edit code, run tests, and use the terminal.</p>
          <button type="button" className="btn-primary" onClick={props.onOpenProject}>
            Open Project
          </button>
        </div>
      </section>
    );
  }

  const activeTerm = terminals.find((t) => t.id === activeTermId) ?? terminals[0] ?? null;

  return (
    <div style={{ display: 'flex', flex: 1, minHeight: 0, overflow: 'hidden' }} data-testid="editor-view">
      {/* Left: File Explorer + Search */}
      <aside
        style={{
          width: '240px',
          borderRight: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          padding: '10px',
          gap: '8px',
          overflowY: 'auto',
        }}
      >
        <div style={{ display: 'flex', gap: '4px' }}>
          <input
            type="text"
            className="settings-input"
            placeholder="Search files..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSearch();
            }}
            data-testid="editor-search-input"
          />
          <button type="button" className="btn-secondary" onClick={() => void handleSearch()} aria-label="Search">
            <Search size={13} />
          </button>
        </div>

        {searchResults.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', borderBottom: '1px solid var(--border-subtle)', paddingBottom: '8px' }}>
            <strong style={{ fontSize: '11px' }}>Search results ({searchResults.length})</strong>
            {searchResults.slice(0, 20).map((hit, i) => (
              <button
                key={`${hit.file}-${hit.line}-${i}`}
                type="button"
                className="chat-file-link mono"
                onClick={() => void openFile(hit.file)}
                style={{ fontSize: '11px' }}
              >
                {hit.file}:{hit.line}
              </button>
            ))}
          </div>
        )}

        <strong style={{ fontSize: '11px', letterSpacing: '0.06em', opacity: 0.7 }}>FILES</strong>
        <div data-testid="editor-file-tree" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          {entries.map((entry) => (
            <button
              key={entry.relativePath}
              type="button"
              className="chat-file-link"
              onClick={() => {
                if (!entry.isDirectory) void openFile(entry.relativePath);
              }}
              data-testid={`tree-item-${entry.name}`}
            >
              {entry.isDirectory ? <Folder size={13} /> : <FileCode2 size={13} />}
              <span className="mono" style={{ fontSize: '12px' }}>{entry.name}</span>
            </button>
          ))}
        </div>
      </aside>

      {/* Center: Tabs & Code Editor */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            padding: '6px 10px',
            borderBottom: '1px solid var(--border-subtle)',
            overflowX: 'auto',
          }}
        >
          {tabs.map((tab) => {
            const dirty = tab.content !== tab.savedContent;
            const isActive = tab.relativePath === activeTab?.relativePath;
            return (
              <div
                key={tab.relativePath}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 10px',
                  borderRadius: '6px',
                  background: isActive ? 'rgba(16, 185, 129, 0.14)' : 'transparent',
                  border: '1px solid var(--border-subtle)',
                  cursor: 'pointer',
                }}
                onClick={() => setActivePath(tab.relativePath)}
                data-testid={`editor-tab-${tab.relativePath}`}
              >
                <span className="mono" style={{ fontSize: '12px' }}>
                  {tab.relativePath}
                  {dirty ? ' •' : ''}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTabs((prev) => prev.filter((t) => t.relativePath !== tab.relativePath));
                    if (isActive) setActivePath(null);
                  }}
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          {activeTab && (
            <button
              type="button"
              className="btn-secondary"
              style={{ marginLeft: 'auto' }}
              onClick={() => void saveActive()}
              data-testid="editor-save-btn"
            >
              Save (Ctrl+S)
            </button>
          )}
        </div>

        {activeTab ? (
          <textarea
            className="mono"
            value={activeTab.content}
            onChange={(e) => {
              const val = e.target.value;
              setTabs((prev) =>
                prev.map((t) =>
                  t.relativePath === activeTab.relativePath ? { ...t, content: val } : t
                )
              );
            }}
            data-testid="editor-textarea"
            style={{
              flex: 1,
              width: '100%',
              padding: '14px',
              border: 'none',
              outline: 'none',
              resize: 'none',
              background: 'transparent',
              color: 'var(--text-primary)',
              fontSize: '13px',
              lineHeight: 1.55,
            }}
          />
        ) : (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }} className="muted">
            Select a file from the explorer or press Ctrl+P to Quick Open.
          </div>
        )}
      </div>

      {/* Right Panel: Changed Files, Tests, Terminal */}
      <aside
        data-testid="right-panel"
        style={{
          width: '340px',
          borderLeft: '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div style={{ display: 'flex', gap: '4px', padding: '8px', borderBottom: '1px solid var(--border-subtle)' }}>
          <button
            type="button"
            className={rightTab === 'terminal' ? 'btn-primary' : 'btn-secondary'}
            onClick={() => setRightTab('terminal')}
            data-testid="right-tab-terminal"
          >
            <TerminalIcon size={12} />
            <span>Terminal</span>
          </button>
          <button
            type="button"
            className={rightTab === 'tests' ? 'btn-primary' : 'btn-secondary'}
            onClick={() => setRightTab('tests')}
            data-testid="right-tab-tests"
          >
            <FlaskConical size={12} />
            <span>Tests</span>
          </button>
          <button
            type="button"
            className={rightTab === 'files' ? 'btn-primary' : 'btn-secondary'}
            onClick={() => setRightTab('files')}
            data-testid="right-tab-files"
          >
            <GitCompare size={12} />
            <span>Changed ({props.filesChanged.length})</span>
          </button>
        </div>

        {rightTab === 'files' && (
          <div style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '6px', overflowY: 'auto' }}>
            {props.filesChanged.length === 0 ? (
              <div className="muted" style={{ fontSize: '12px' }}>No files changed in this turn.</div>
            ) : (
              props.filesChanged.map((f) => (
                <button
                  key={f.filePath}
                  type="button"
                  className="chat-file-link mono"
                  onClick={() => void openFile(f.relativePath)}
                >
                  <span>{f.toolName === 'edit_file' ? 'M' : 'A'}</span>
                  <span>{f.relativePath}</span>
                </button>
              ))
            )}
          </div>
        )}

        {rightTab === 'tests' && (
          <div style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, overflowY: 'auto' }}>
            <button
              type="button"
              className="btn-primary"
              disabled={runningTests}
              onClick={() => void handleRunTests()}
              data-testid="run-tests-btn"
            >
              {runningTests ? 'Running tests…' : 'Run Project Tests'}
            </button>
            {testRunResult && (
              <div data-testid="test-results-box">
                <div className={testRunResult.ok ? 'pill-ok' : 'pill-warn'}>
                  {testRunResult.ok ? 'PASSED' : 'FAILED'} · {testRunResult.command} ({testRunResult.durationMs}ms)
                </div>
                <pre className="mono" style={{ fontSize: '11.5px', whiteSpace: 'pre-wrap', marginTop: '8px' }}>
                  {testRunResult.output}
                </pre>
              </div>
            )}
          </div>
        )}

        {rightTab === 'terminal' && (
          <div data-testid="terminal-panel" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, padding: '8px', gap: '6px' }}>
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void handleNewTerminal()}
                data-testid="terminal-new-btn"
              >
                <Plus size={12} />
                <span>New Shell</span>
              </button>
              {terminals.map((t) => (
                <div key={t.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <button
                    type="button"
                    className={activeTerm?.id === t.id ? 'pill-ok' : 'pill-neutral'}
                    onClick={() => setActiveTermId(t.id)}
                  >
                    {t.label}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      void window.omni.terminal.kill(t.id);
                      setTerminals((prev) => prev.filter((x) => x.id !== t.id));
                    }}
                    title="Kill shell"
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
            </div>
            <pre
              className="mono"
              data-testid="terminal-output"
              style={{
                flex: 1,
                overflow: 'auto',
                padding: '8px',
                borderRadius: '8px',
                background: 'rgba(0, 0, 0, 0.45)',
                fontSize: '11.5px',
                whiteSpace: 'pre-wrap',
                margin: 0,
              }}
            >
              {activeTerm ? activeTerm.output : 'Click "New Shell" to start a terminal in this project.'}
            </pre>
            {activeTerm && (
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type="text"
                  className="settings-input mono"
                  placeholder="Type command and press Enter..."
                  value={termInput}
                  onChange={(e) => setTermInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && termInput.trim()) {
                      void window.omni.terminal.write(activeTerm.id, `${termInput}\n`);
                      setTermInput('');
                    }
                  }}
                  data-testid="terminal-input"
                />
              </div>
            )}
          </div>
        )}
      </aside>

      {quickOpenOpen && (
        <div className="modal-backdrop" data-testid="quick-open-modal">
          <div className="settings-card" style={{ width: '420px', padding: '14px' }}>
            <strong>Quick Open (Ctrl+P)</strong>
            <input
              type="text"
              className="settings-input"
              autoFocus
              placeholder="Filter files..."
              value={quickOpenQuery}
              onChange={(e) => setQuickOpenQuery(e.target.value)}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '220px', overflowY: 'auto' }}>
              {entries
                .filter((e) => !e.isDirectory && e.name.toLowerCase().includes(quickOpenQuery.toLowerCase()))
                .map((e) => (
                  <button
                    key={e.relativePath}
                    type="button"
                    className="chat-file-link mono"
                    onClick={() => {
                      void openFile(e.relativePath);
                      setQuickOpenOpen(false);
                    }}
                  >
                    {e.relativePath}
                  </button>
                ))}
            </div>
            <button type="button" className="btn-secondary" onClick={() => setQuickOpenOpen(false)}>
              Close
            </button>
          </div>
        </div>
      )}

      {paletteOpen && (
        <div className="modal-backdrop" data-testid="command-palette-modal">
          <div className="settings-card" style={{ width: '420px', padding: '14px' }}>
            <strong>Command Palette (Ctrl+Shift+P)</strong>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setPaletteOpen(false);
                void handleNewTerminal();
              }}
            >
              Terminal: Create New Shell
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                setPaletteOpen(false);
                void handleRunTests();
              }}
            >
              Tests: Run Project Tests
            </button>
            <button type="button" className="btn-secondary" onClick={() => setPaletteOpen(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
