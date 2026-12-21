import { useMemo, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  Cpu,
  Eye,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Search,
  Star,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { ModelAccessStatus, ProviderRecord, ProviderTestResult } from '../../shared/desktopTypes';
import {
  filterAndSortHubEntries,
  type HubModelEntry,
} from '../../shared/modelsHub';

interface ModelsHubViewProps {
  providers: ProviderRecord[];
  entries: HubModelEntry[];
  activeKey: string;
  onSelectModel: (entry: HubModelEntry) => void;
  onToggleFavorite: (key: string) => void;
  onAddProvider: () => void;
  onSyncProvider: (provider: ProviderRecord) => Promise<void>;
  onTestModel: (entry: HubModelEntry) => Promise<ProviderTestResult>;
}

const RENDER_WINDOW = 120;

export function ModelsHubView(props: ModelsHubViewProps) {
  const [query, setQuery] = useState('');
  const [providerId, setProviderId] = useState('all');
  const [capability, setCapability] = useState<'all' | 'tools' | 'vision' | 'reasoning'>('all');
  const [status, setStatus] = useState<'all' | ModelAccessStatus>('all');
  const [locality, setLocality] = useState<'all' | 'local' | 'cloud'>('all');
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [sortBy, setSortBy] = useState<'name' | 'provider' | 'type'>('name');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [renderLimit, setRenderLimit] = useState(RENDER_WINDOW);
  const [syncing, setSyncing] = useState(false);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string }>>({});

  const filtered = useMemo(
    () =>
      filterAndSortHubEntries(props.entries, {
        query,
        providerId,
        capability,
        status,
        locality,
        showUnavailable,
        sortBy,
      }),
    [props.entries, query, providerId, capability, status, locality, showUnavailable, sortBy]
  );

  const visibleSlice = useMemo(
    () => filtered.slice(0, renderLimit),
    [filtered, renderLimit]
  );

  const handleSyncAll = async () => {
    setSyncing(true);
    try {
      for (const p of props.providers.filter((x) => x.enabled)) {
        await props.onSyncProvider(p);
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleTest = async (entry: HubModelEntry) => {
    setTestingKey(entry.key);
    try {
      const res = await props.onTestModel(entry);
      setTestResults((prev) => ({
        ...prev,
        [entry.key]: { ok: res.ok, message: res.ok ? `OK (${res.latencyMs}ms)` : res.message },
      }));
    } finally {
      setTestingKey(null);
    }
  };

  return (
    <section className="page-stage" aria-label="Models Hub" data-testid="models-hub-page">
      <div className="page-inner hub-inner">
        <div className="page-header">
          <div>
            <h1>Models</h1>
            <p className="muted">
              Browse, filter, favorite, test, and switch across every configured provider ({props.entries.length} total).
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {props.providers.length > 0 && (
              <button
                type="button"
                className="btn-secondary"
                disabled={syncing}
                onClick={() => void handleSyncAll()}
              >
                <RefreshCw size={13} />
                <span>{syncing ? 'Syncing…' : 'Sync models'}</span>
              </button>
            )}
            <button
              type="button"
              className="btn-primary"
              onClick={props.onAddProvider}
              data-testid="hub-add-provider-btn"
            >
              <Plus size={14} />
              <span>Add provider</span>
            </button>
          </div>
        </div>

        {props.entries.length === 0 ? (
          <div className="empty-card" data-testid="hub-empty">
            <Cpu size={24} className="muted" />
            <h2>No models yet. Add a provider</h2>
            <p className="muted">
              Connect a cloud provider or local server (Ollama, LM Studio) to populate the Models hub.
            </p>
            <button type="button" className="btn-primary" onClick={props.onAddProvider}>
              <Plus size={14} />
              <span>Add provider</span>
            </button>
          </div>
        ) : (
          <>
            {/* Filters & View Toolbar */}
            <div className="hub-toolbar">
              <div className="search-field" style={{ flex: 1, minWidth: '220px' }}>
                <Search size={13} className="muted" />
                <input
                  type="text"
                  placeholder="Search models by name, ID, or provider…"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setRenderLimit(RENDER_WINDOW);
                  }}
                  aria-label="Search models hub"
                  data-testid="hub-search-input"
                />
              </div>

              <select aria-label="Filter by provider" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
                <option value="all">All providers</option>
                {props.providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>

              <select aria-label="Filter by capability" value={capability} onChange={(e) => setCapability(e.target.value as 'all' | 'tools' | 'vision' | 'reasoning')}>
                <option value="all">All capabilities</option>
                <option value="tools">Tools</option>
                <option value="vision">Vision</option>
                <option value="reasoning">Reasoning</option>
              </select>

              <select aria-label="Filter by locality" value={locality} onChange={(e) => setLocality(e.target.value as 'all' | 'local' | 'cloud')}>
                <option value="all">Local &amp; Cloud</option>
                <option value="local">Local only</option>
                <option value="cloud">Cloud only</option>
              </select>

              <select aria-label="Sort models" value={sortBy} onChange={(e) => setSortBy(e.target.value as 'name' | 'provider' | 'type')}>
                <option value="name">Sort: Name</option>
                <option value="provider">Sort: Provider</option>
                <option value="type">Sort: Type</option>
              </select>

              <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as 'all' | ModelAccessStatus)}>
                <option value="all">All statuses</option>
                <option value="available">Available</option>
                <option value="unverified">Unverified</option>
                <option value="slow">Slow</option>
                <option value="unavailable">Unavailable</option>
              </select>

              <label className="switch-label">
                <input
                  type="checkbox"
                  checked={showUnavailable}
                  onChange={(e) => setShowUnavailable(e.target.checked)}
                />
                <span>Show unavailable</span>
              </label>

              <div className="toggle-group" role="group" aria-label="View mode">
                <button
                  type="button"
                  className={`toggle-btn ${viewMode === 'cards' ? 'active' : ''}`}
                  onClick={() => setViewMode('cards')}
                  aria-label="Card view"
                  data-testid="hub-view-cards"
                >
                  <LayoutGrid size={13} />
                </button>
                <button
                  type="button"
                  className={`toggle-btn ${viewMode === 'table' ? 'active' : ''}`}
                  onClick={() => setViewMode('table')}
                  aria-label="Table view"
                  data-testid="hub-view-table"
                >
                  <List size={13} />
                </button>
              </div>
            </div>

            <div className="section-label">
              <span>Showing {visibleSlice.length} of {filtered.length} matching models</span>
            </div>

            {viewMode === 'cards' ? (
              <div className="hub-cards-grid" data-testid="hub-cards-grid">
                {visibleSlice.map((entry) => {
                  const isActive = entry.key === props.activeKey;
                  const testRes = testResults[entry.key];
                  return (
                    <div
                      key={entry.key}
                      className={`hub-model-card ${isActive ? 'active' : ''}`}
                    >
                      <div className="hub-card-top">
                        <div className="hub-card-names">
                          <span className="hub-model-name">{entry.displayName}</span>
                          <span className="hub-model-id mono">{entry.id}</span>
                        </div>
                        <button
                          type="button"
                          className={`icon-btn ${entry.favorite ? 'fav-icon' : ''}`}
                          aria-label={entry.favorite ? `Unfavorite ${entry.displayName}` : `Favorite ${entry.displayName}`}
                          onClick={() => props.onToggleFavorite(entry.key)}
                          data-testid={`fav-${entry.id}`}
                        >
                          <Star size={14} fill={entry.favorite ? 'currentColor' : 'none'} />
                        </button>
                      </div>

                      <div className="preset-badges">
                        <span className="pill-neutral">{entry.providerName}</span>
                        <span className={`type-badge ${entry.modelType === 'chat' || entry.modelType === 'vision' ? 'chat' : 'other'}`}>
                          {entry.modelType}
                        </span>
                        <span className={`access-badge ${entry.accessStatus}`}>{entry.accessStatus}</span>
                        {entry.isLocal && <span className="pill-ok">local</span>}
                      </div>

                      <div className="hub-cap-row">
                        {entry.capabilities.tools && <span className="cap-chip" title="Tool calling"><Wrench size={11} /> tools</span>}
                        {entry.capabilities.vision && <span className="cap-chip" title="Vision"><Eye size={11} /> vision</span>}
                        {entry.capabilities.reasoning && <span className="cap-chip" title="Reasoning"><Brain size={11} /> reasoning</span>}
                      </div>

                      {testRes && (
                        <div className={`hub-test-inline ${testRes.ok ? 'ok-text' : 'err-text'}`}>
                          {testRes.ok ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                          <span>{testRes.message}</span>
                        </div>
                      )}

                      <div className="hub-card-actions">
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={testingKey === entry.key}
                          onClick={() => void handleTest(entry)}
                        >
                          {testingKey === entry.key ? 'Testing…' : 'Test'}
                        </button>
                        <button
                          type="button"
                          className={isActive ? 'btn-secondary' : 'btn-primary'}
                          onClick={() => props.onSelectModel(entry)}
                        >
                          {isActive ? 'Active' : 'Use'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="hub-table-wrap" data-testid="hub-table">
                <table className="hub-table">
                  <thead>
                    <tr>
                      <th />
                      <th>Model</th>
                      <th>Provider</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSlice.map((entry) => {
                      const isActive = entry.key === props.activeKey;
                      return (
                        <tr key={entry.key}>
                          <td>
                            <button
                              type="button"
                              className={`icon-btn ${entry.favorite ? 'fav-icon' : ''}`}
                              onClick={() => props.onToggleFavorite(entry.key)}
                            >
                              <Star size={13} fill={entry.favorite ? 'currentColor' : 'none'} />
                            </button>
                          </td>
                          <td>
                            <div className="hub-model-name">{entry.displayName}</div>
                            <div className="hub-model-id mono">{entry.id}</div>
                          </td>
                          <td>{entry.providerName}</td>
                          <td><span className="type-badge chat">{entry.modelType}</span></td>
                          <td><span className={`access-badge ${entry.accessStatus}`}>{entry.accessStatus}</span></td>
                          <td>
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => props.onSelectModel(entry)}
                            >
                              {isActive ? 'Active' : 'Use'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {filtered.length > renderLimit && (
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setRenderLimit((n) => n + RENDER_WINDOW)}
                >
                  Show more ({filtered.length - renderLimit} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
