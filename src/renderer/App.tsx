import React, { useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  EngineEvent,
  ProviderConfig,
  ProviderKind,
  SessionSummary,
  WorkspaceInfo,
} from '@shared/types';

interface ToolCardState {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok?: boolean;
  output?: string;
  durationMs?: number;
}

const PROVIDER_DEFAULTS: Record<ProviderKind, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  anthropic: { baseUrl: 'https://api.anthropic.com/v1', model: 'claude-3-5-sonnet-latest' },
  openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
  nvidia: { baseUrl: 'https://integrate.api.nvidia.com/v1', model: 'meta/llama-3.1-70b-instruct' },
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
  ollama: { baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5-coder:7b' },
  lmstudio: { baseUrl: 'http://localhost:1234/v1', model: 'local-model' },
  custom: { baseUrl: 'http://localhost:8000/v1', model: 'default' },
};

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streamingText, setStreamingText] = useState<string>('');
  const [liveTools, setLiveTools] = useState<ToolCardState[]>([]);
  const [running, setRunning] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showProviderModal, setShowProviderModal] = useState(false);

  // Provider form state
  const [pName, setPName] = useState('OpenAI');
  const [pKind, setPKind] = useState<ProviderKind>('openai');
  const [pBaseUrl, setPBaseUrl] = useState(PROVIDER_DEFAULTS.openai.baseUrl);
  const [pModel, setPModel] = useState(PROVIDER_DEFAULTS.openai.model);
  const [pApiKey, setPApiKey] = useState('');
  const [testResult, setTestResult] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);

  async function refreshInitial() {
    const [ws, provs, sess] = await Promise.all([
      window.omni.workspace.getCurrent(),
      window.omni.providers.list(),
      window.omni.chat.listSessions(),
    ]);
    setWorkspace(ws);
    setProviders(provs);
    if (provs.length > 0 && !selectedProviderId) {
      setSelectedProviderId(provs[0].id);
    }
    setSessions(sess);
    if (sess.length > 0) {
      setActiveSessionId(sess[0].id);
      const msgs = await window.omni.chat.getMessages(sess[0].id);
      setMessages(msgs);
    }
  }

  useEffect(() => {
    void refreshInitial();
    const unsub = window.omni.chat.onEvent((event: EngineEvent) => {
      if (event.type === 'turn:start') {
        setRunning(true);
        setStreamingText('');
        setLiveTools([]);
        setError(null);
      } else if (event.type === 'stream:delta') {
        setStreamingText((prev) => prev + event.delta);
      } else if (event.type === 'tool:start') {
        setLiveTools((prev) => [...prev, { id: event.toolCallId, name: event.name, args: event.args }]);
      } else if (event.type === 'tool:result') {
        setLiveTools((prev) =>
          prev.map((t) =>
            t.id === event.toolCallId
              ? { ...t, ok: event.ok, output: event.output, durationMs: event.durationMs }
              : t
          )
        );
      } else if (event.type === 'turn:end') {
        setRunning(false);
        if (event.status === 'error' && event.error) {
          setError(event.error);
        }
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText, liveTools]);

  async function handleOpenWorkspace() {
    const ws = await window.omni.workspace.openDialog();
    if (ws) {
      setWorkspace(ws);
      const sess = await window.omni.chat.listSessions();
      setSessions(sess);
      if (sess.length > 0) {
        setActiveSessionId(sess[0].id);
        setMessages(await window.omni.chat.getMessages(sess[0].id));
      } else {
        const created = await window.omni.chat.createSession('New Chat');
        setSessions([created]);
        setActiveSessionId(created.id);
        setMessages([]);
      }
    }
  }

  async function handleTrustWorkspace() {
    if (!workspace) return;
    const updated = await window.omni.workspace.trust(workspace.rootPath);
    setWorkspace(updated);
  }

  async function handleNewSession() {
    if (!workspace) return;
    const created = await window.omni.chat.createSession('New Chat');
    setSessions((prev) => [created, ...prev]);
    setActiveSessionId(created.id);
    setMessages([]);
    setLiveTools([]);
    setStreamingText('');
  }

  async function handleSelectSession(id: string) {
    setActiveSessionId(id);
    setMessages(await window.omni.chat.getMessages(id));
    setLiveTools([]);
    setStreamingText('');
  }

  async function handleSend() {
    if (!prompt.trim() || running) return;
    if (!workspace) {
      setError('Open a workspace folder first.');
      return;
    }
    if (!workspace.trusted) {
      setError('Trust this workspace before running the agent.');
      return;
    }
    if (!selectedProviderId) {
      setShowProviderModal(true);
      return;
    }

    let sessionId = activeSessionId;
    if (!sessionId) {
      const created = await window.omni.chat.createSession(prompt.slice(0, 40));
      setSessions((prev) => [created, ...prev]);
      sessionId = created.id;
      setActiveSessionId(sessionId);
    }

    const userText = prompt.trim();
    setPrompt('');
    setMessages((prev) => [
      ...prev,
      { id: `local-${Date.now()}`, role: 'user', content: userText, createdAt: Date.now() },
    ]);

    try {
      await window.omni.chat.runTurn({
        sessionId,
        prompt: userText,
        providerId: selectedProviderId,
      });
      const persisted = await window.omni.chat.getMessages(sessionId);
      setMessages(persisted);
      setStreamingText('');
    } catch (err) {
      setRunning(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSaveProvider() {
    const saved = await window.omni.providers.save({
      name: pName,
      kind: pKind,
      baseUrl: pBaseUrl,
      model: pModel,
      apiKey: pApiKey || undefined,
    });
    const list = await window.omni.providers.list();
    setProviders(list);
    setSelectedProviderId(saved.id);
    setPApiKey('');
    setShowProviderModal(false);
  }

  async function handleTestProvider() {
    setTestResult('Testing...');
    const res = await window.omni.providers.test({
      kind: pKind,
      baseUrl: pBaseUrl,
      model: pModel,
      apiKey: pApiKey || undefined,
    });
    setTestResult(`${res.ok ? 'OK' : 'Failed'} (${res.latencyMs}ms): ${res.message}`);
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <span>Omni-Code v2</span>
          <button className="btn" onClick={() => setShowProviderModal(true)}>
            Keys
          </button>
        </div>

        <div className="workspace-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>Workspace</strong>
            <button className="btn" onClick={handleOpenWorkspace}>
              Open
            </button>
          </div>
          <div className="workspace-path">{workspace ? workspace.rootPath : 'No folder opened'}</div>
        </div>

        <button className="btn btn-primary" onClick={handleNewSession} disabled={!workspace}>
          + New Chat
        </button>

        <div className="sessions-list">
          {sessions.map((s) => (
            <button
              key={s.id}
              className={`session-item ${s.id === activeSessionId ? 'active' : ''}`}
              onClick={() => handleSelectSession(s.id)}
            >
              {s.title}
            </button>
          ))}
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <select
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(e.target.value)}
              style={{
                background: 'var(--bg)',
                color: 'var(--text)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: '5px 8px',
              }}
            >
              {providers.length === 0 && <option value="">No provider configured</option>}
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.model}
                </option>
              ))}
            </select>
          </div>
          <div style={{ color: 'var(--muted)', fontSize: 12 }}>
            Local Agent Engine • BYOK
          </div>
        </header>

        {workspace && !workspace.trusted && (
          <div className="trust-banner">
            <span>Workspace not trusted yet. Trusting enables agent file &amp; command tools inside this folder.</span>
            <button className="btn btn-primary" onClick={handleTrustWorkspace}>
              Trust Workspace
            </button>
          </div>
        )}

        <div className="messages">
          {messages.length === 0 && !running && (
            <div style={{ color: 'var(--muted)', marginTop: 40, textAlign: 'center' }}>
              Add a provider key, open a workspace folder, and send a prompt to start.
            </div>
          )}

          {messages
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) =>
              m.content ? (
                <div key={m.id} className={`msg ${m.role}`}>
                  {m.content}
                </div>
              ) : null
            )}

          {liveTools.map((t) => (
            <div key={t.id} className="tool-card">
              <div className="tool-header">
                <span>Tool: {t.name}</span>
                <span style={{ color: t.ok === undefined ? 'var(--warning)' : t.ok ? 'var(--success)' : 'var(--danger)' }}>
                  {t.ok === undefined ? 'Running...' : `${t.ok ? 'OK' : 'Error'} (${t.durationMs}ms)`}
                </span>
              </div>
              {t.output && <div className="tool-output">{t.output}</div>}
            </div>
          ))}

          {streamingText && <div className="msg assistant">{streamingText}</div>}
          {error && <div className="msg assistant" style={{ borderColor: 'var(--danger)', color: '#fca5a5' }}>{error}</div>}
          <div ref={bottomRef} />
        </div>

        <div className="composer">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Ask Omni-Code to read, edit, search, or run commands..."
          />
          {running ? (
            <button className="btn btn-danger" onClick={() => window.omni.chat.cancel()}>
              Stop
            </button>
          ) : (
            <button className="btn btn-primary" onClick={handleSend}>
              Send
            </button>
          )}
        </div>
      </main>

      {showProviderModal && (
        <div className="modal-backdrop" onClick={() => setShowProviderModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: 0 }}>Add Provider (BYOK)</h3>
            <div className="field">
              <label>Provider Kind</label>
              <select
                value={pKind}
                onChange={(e) => {
                  const k = e.target.value as ProviderKind;
                  setPKind(k);
                  setPName(k.toUpperCase());
                  setPBaseUrl(PROVIDER_DEFAULTS[k].baseUrl);
                  setPModel(PROVIDER_DEFAULTS[k].model);
                }}
              >
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic</option>
                <option value="openrouter">OpenRouter</option>
                <option value="nvidia">NVIDIA</option>
                <option value="groq">Groq</option>
                <option value="ollama">Ollama (Local)</option>
                <option value="lmstudio">LM Studio (Local)</option>
                <option value="custom">Custom OpenAI-Compatible</option>
              </select>
            </div>
            <div className="field">
              <label>Display Name</label>
              <input value={pName} onChange={(e) => setPName(e.target.value)} />
            </div>
            <div className="field">
              <label>Base URL</label>
              <input value={pBaseUrl} onChange={(e) => setPBaseUrl(e.target.value)} />
            </div>
            <div className="field">
              <label>Model</label>
              <input value={pModel} onChange={(e) => setPModel(e.target.value)} />
            </div>
            <div className="field">
              <label>API Key (encrypted via Windows DPAPI, never stored in plaintext)</label>
              <input type="password" value={pApiKey} onChange={(e) => setPApiKey(e.target.value)} placeholder="sk-..." />
            </div>
            {testResult && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{testResult}</div>}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
              <button className="btn" onClick={handleTestProvider}>
                Test Connection
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn" onClick={() => setShowProviderModal(false)}>
                  Cancel
                </button>
                <button className="btn btn-primary" onClick={handleSaveProvider}>
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
