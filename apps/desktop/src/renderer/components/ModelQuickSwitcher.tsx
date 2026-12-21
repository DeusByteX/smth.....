import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Cpu,
  Layers,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import type { HubModelEntry } from '../../shared/modelsHub';

interface ModelQuickSwitcherProps {
  entries: HubModelEntry[];
  activeKey: string;
  recentKeys: string[];
  openExternal?: boolean;
  onExternalClose?: () => void;
  onSelect: (entry: HubModelEntry) => void;
  onOpenHub: () => void;
  onAddProvider: () => void;
  variant?: 'topbar' | 'prompt';
  align?: 'left' | 'right';
}

export function ModelQuickSwitcher(props: ModelQuickSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isOpen = open || Boolean(props.openExternal);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setHighlightIdx(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        props.onExternalClose?.();
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [isOpen, props]);

  const close = () => {
    setOpen(false);
    props.onExternalClose?.();
  };

  const activeEntry = useMemo(
    () => props.entries.find((e) => e.key === props.activeKey) ?? props.entries[0] ?? null,
    [props.entries, props.activeKey]
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const available = props.entries.filter((e) => e.accessStatus !== 'unavailable');
    const matched = q
      ? available.filter(
          (e) =>
            e.displayName.toLowerCase().includes(q) ||
            e.id.toLowerCase().includes(q) ||
            e.providerName.toLowerCase().includes(q)
        )
      : available;

    const recentRank = new Map(props.recentKeys.map((k, i) => [k, i]));
    return [...matched].sort((a, b) => {
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      const ra = recentRank.get(a.key) ?? 9999;
      const rb = recentRank.get(b.key) ?? 9999;
      if (ra !== rb) return ra - rb;
      return a.displayName.localeCompare(b.displayName);
    }).slice(0, 60);
  }, [props.entries, props.recentKeys, query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(Math.max(0, results.length - 1), i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && results[highlightIdx]) {
      e.preventDefault();
      props.onSelect(results[highlightIdx]);
      close();
    }
  };

  return (
    <div ref={wrapRef} className="dropdown-wrap">
      <button
        type="button"
        className={`${props.variant === 'prompt' ? 'tool-chip' : `selector-chip ${activeEntry ? 'active' : ''}`} ${!activeEntry && props.variant === 'prompt' ? 'warning' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => (isOpen ? close() : setOpen(true))}
        data-testid={props.variant === 'prompt' ? 'prompt-model-switcher' : 'topbar-model-btn'}
      >
        <Cpu size={13} />
        <span className="chip-text">
          {activeEntry ? activeEntry.displayName : 'No model configured'}
        </span>
        {activeEntry && props.variant !== 'prompt' && (
          <span className="role-mini-badge">{activeEntry.providerName}</span>
        )}
        <ChevronDown size={12} className="muted" />
      </button>

      {isOpen && (
        <div
          className={`quick-switcher-popover ${props.align === 'right' ? 'align-right' : ''}`}
          role="dialog"
          aria-label="Quick model switcher"
          onKeyDown={handleKeyDown}
          data-testid="quick-switcher-popover"
        >
          <div className="search-field">
            <Search size={13} className="muted" />
            <input
              ref={inputRef}
              type="text"
              placeholder="Switch model… (↑↓ Enter Esc)"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlightIdx(0);
              }}
              aria-label="Search models"
              data-testid="quick-switcher-search"
            />
          </div>

          <div className="qs-list" role="listbox">
            {results.length === 0 ? (
              <div className="qs-empty">
                {props.entries.length === 0 ? (
                  <>
                    <span>No models yet.</span>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        close();
                        props.onAddProvider();
                      }}
                    >
                      Add a provider
                    </button>
                  </>
                ) : (
                  <span>No matching models</span>
                )}
              </div>
            ) : (
              results.map((entry, idx) => (
                <button
                  key={entry.key}
                  type="button"
                  role="option"
                  aria-selected={entry.key === props.activeKey}
                  className={`qs-item ${idx === highlightIdx ? 'highlighted' : ''} ${entry.key === props.activeKey ? 'active' : ''}`}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={() => {
                    props.onSelect(entry);
                    close();
                  }}
                >
                  <span className="qs-item-left">
                    {entry.favorite ? (
                      <Star size={12} className="fav-icon" fill="currentColor" />
                    ) : (
                      <Cpu size={12} className="muted" />
                    )}
                    <span className="qs-names">
                      <span className="qs-display">{entry.displayName}</span>
                      <span className="qs-sub mono">
                        {entry.providerName} · {entry.id}
                      </span>
                    </span>
                  </span>
                  <span className="type-badge chat">{entry.modelType}</span>
                </button>
              ))
            )}
          </div>

          <div className="qs-footer">
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                close();
                props.onOpenHub();
              }}
              data-testid="open-models-hub-link"
            >
              <Layers size={12} />
              <span>Open Models hub</span>
            </button>
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                close();
                props.onAddProvider();
              }}
            >
              <Sparkles size={12} />
              <span>Add provider</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
