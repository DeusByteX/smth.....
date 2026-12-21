import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Cpu,
  Globe,
  HardDrive,
  RefreshCw,
  Search,
  Server,
  Upload,
  XCircle,
} from 'lucide-react';
import type { RegistryCategory, RegistryPreset } from '../../shared/registrySchema';

interface ProviderPickerProps {
  registry: RegistryPreset[];
  recentIds: string[];
  onSelectPreset: (preset: RegistryPreset) => void;
  onImportPresets: (rawText: string) => Promise<{ added: number; registry: RegistryPreset[] }>;
  onCheckUrls: () => Promise<Array<{ id: string; name: string; baseUrl: string; ok: boolean; message: string }>>;
}

const CATEGORIES: Array<'All' | RegistryCategory> = [
  'All',
  'Cloud',
  'Aggregator',
  'Local',
  'Enterprise',
  'Regional',
];

function PresetIcon({ icon }: { icon: string }) {
  switch (icon) {
    case 'hard-drive':
      return <HardDrive size={15} />;
    case 'cloud':
      return <Cloud size={15} />;
    case 'globe':
      return <Globe size={15} />;
    case 'server':
      return <Server size={15} />;
    default:
      return <Cpu size={15} />;
  }
}

export function ProviderPicker(props: ProviderPickerProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'All' | RegistryCategory>('All');
  const [locality, setLocality] = useState<'all' | 'cloud' | 'local'>('all');
  const [freeOnly, setFreeOnly] = useState(false);

  const [importStatus, setImportStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [checkingUrls, setCheckingUrls] = useState(false);
  const [urlResults, setUrlResults] = useState<Array<{ id: string; name: string; baseUrl: string; ok: boolean; message: string }> | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return props.registry.filter((p) => {
      if (category !== 'All' && p.category !== category) return false;
      if (locality === 'local' && !p.isLocal) return false;
      if (locality === 'cloud' && p.isLocal) return false;
      if (freeOnly && !p.hasFreeTier) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.defaultBaseUrl.toLowerCase().includes(q) ||
        p.protocol.toLowerCase().includes(q)
      );
    });
  }, [props.registry, query, category, locality, freeOnly]);

  const recentPresets = useMemo(() => {
    const map = new Map(props.registry.map((p) => [p.id, p]));
    return props.recentIds
      .map((id) => map.get(id))
      .filter((p): p is RegistryPreset => Boolean(p))
      .slice(0, 6);
  }, [props.registry, props.recentIds]);

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = await props.onImportPresets(text);
      setImportStatus({ ok: true, message: `Imported ${res.added} custom preset(s).` });
    } catch (err) {
      setImportStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Preset import failed.',
      });
    }
  };

  const handleCheckUrls = async () => {
    setCheckingUrls(true);
    try {
      const res = await props.onCheckUrls();
      setUrlResults(res);
    } finally {
      setCheckingUrls(false);
    }
  };

  return (
    <div className="picker-wrap" data-testid="provider-picker">
      <div className="picker-toolbar">
        <div className="search-field picker-search">
          <Search size={13} className="muted" />
          <input
            type="text"
            placeholder="Search 50+ providers (OpenAI, Ollama, Groq, Qwen…)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search providers"
            data-testid="picker-search-input"
          />
        </div>

        <button
          type="button"
          className="btn-secondary"
          disabled={checkingUrls}
          onClick={() => void handleCheckUrls()}
          data-testid="check-urls-btn"
        >
          <RefreshCw size={13} />
          <span>{checkingUrls ? 'Checking…' : 'Check preset URLs'}</span>
        </button>

        <button
          type="button"
          className="btn-secondary"
          onClick={() => fileRef.current?.click()}
          data-testid="import-preset-btn"
        >
          <Upload size={13} />
          <span>Import preset JSON</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          hidden
          onChange={(e) => {
            void handleImportFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>

      {/* Category & Filter Chips */}
      <div className="picker-filters">
        <div className="chip-row" role="group" aria-label="Category filter">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`filter-chip ${category === cat ? 'active' : ''}`}
              onClick={() => setCategory(cat)}
              data-testid={`picker-cat-${cat}`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="picker-filters-right">
          <select
            aria-label="Locality filter"
            value={locality}
            onChange={(e) => setLocality(e.target.value as 'all' | 'cloud' | 'local')}
          >
            <option value="all">All (Cloud &amp; Local)</option>
            <option value="cloud">Cloud only</option>
            <option value="local">Local only</option>
          </select>

          <label className="switch-label">
            <input
              type="checkbox"
              checked={freeOnly}
              onChange={(e) => setFreeOnly(e.target.checked)}
              data-testid="picker-free-only"
            />
            <span>Free tier only</span>
          </label>
        </div>
      </div>

      {importStatus && (
        <div className={`feedback-banner ${importStatus.ok ? 'ok' : 'err'}`} role="status">
          {importStatus.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          <span>{importStatus.message}</span>
        </div>
      )}

      {urlResults && (
        <div className="url-check-box" data-testid="url-check-results">
          <div className="section-label">
            <span>Configured URL Health Check</span>
            <span>{urlResults.length} checked</span>
          </div>
          {urlResults.length === 0 ? (
            <div className="empty-state-sm">No configured providers to check yet.</div>
          ) : (
            urlResults.map((r) => (
              <div key={r.id} className="url-check-row">
                <span className={r.ok ? 'ok-text' : 'err-text'}>
                  {r.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                </span>
                <span className="url-check-name">{r.name}</span>
                <span className="mono muted">{r.baseUrl}</span>
                <span className={r.ok ? 'ok-text mono' : 'err-text mono'}>{r.message}</span>
              </div>
            ))
          )}
        </div>
      )}

      {recentPresets.length > 0 && !query.trim() && category === 'All' && locality === 'all' && !freeOnly && (
        <div className="recent-presets">
          <div className="section-label">
            <span>Recently Used</span>
          </div>
          <div className="preset-grid">
            {recentPresets.map((p) => (
              <button
                key={`recent-${p.id}`}
                type="button"
                className="preset-card"
                onClick={() => props.onSelectPreset(p)}
              >
                <div className="preset-card-top">
                  <span className="preset-icon"><PresetIcon icon={p.icon} /></span>
                  <span className="preset-name">{p.name}</span>
                </div>
                <span className="preset-url mono">{p.defaultBaseUrl}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="section-label">
        <span>All Presets</span>
        <span className="mono">{filtered.length}</span>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state-sm">No providers match your filters.</div>
      ) : (
        <div className="preset-grid" data-testid="preset-grid">
          {filtered.map((p) => (
            <button
              key={p.id}
              type="button"
              className="preset-card"
              onClick={() => props.onSelectPreset(p)}
              data-testid={`preset-${p.id}`}
            >
              <div className="preset-card-top">
                <span className="preset-icon"><PresetIcon icon={p.icon} /></span>
                <span className="preset-name">{p.name}</span>
              </div>

              <div className="preset-badges">
                <span className="pill-neutral">{p.category}</span>
                <span className="pill-neutral mono">{p.protocol}</span>
                {p.hasFreeTier && <span className="pill-ok">free tier</span>}
                {!p.verified && (
                  <span className="pill-warn" title="URL not yet verified against vendor docs in this build">
                    <AlertTriangle size={10} />
                    unverified
                  </span>
                )}
              </div>

              <span className="preset-url mono">{p.defaultBaseUrl}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
