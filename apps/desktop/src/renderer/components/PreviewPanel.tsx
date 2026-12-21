import { useRef, useState } from 'react';
import { ExternalLink, Globe, RefreshCw, X } from 'lucide-react';

interface PreviewPanelProps {
  url: string;
  onOpenExternal: (url: string) => void;
  onClose: () => void;
}

export function PreviewPanel(props: PreviewPanelProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  return (
    <aside
      className="preview-panel"
      aria-label="Local Preview"
      data-testid="preview-panel"
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '44%',
        minWidth: '340px',
        borderLeft: '1px solid var(--border-subtle)',
        background: 'var(--bg-surface)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '8px 12px',
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <Globe size={14} className="accent-text" />
        <span className="mono" style={{ fontSize: '12px', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {props.url}
        </span>
        <button
          type="button"
          className="icon-btn"
          title="Reload preview"
          onClick={() => setReloadKey((k) => k + 1)}
        >
          <RefreshCw size={13} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Open in Browser"
          onClick={() => props.onOpenExternal(props.url)}
        >
          <ExternalLink size={13} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Close preview"
          onClick={props.onClose}
        >
          <X size={13} />
        </button>
      </div>
      <iframe
        key={`${props.url}-${reloadKey}`}
        ref={iframeRef}
        src={props.url}
        title="Local Preview"
        sandbox="allow-scripts allow-same-origin allow-forms"
        style={{
          flex: 1,
          width: '100%',
          border: 'none',
          background: '#ffffff',
        }}
      />
    </aside>
  );
}
