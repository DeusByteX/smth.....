import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, Check, Copy, ExternalLink, Globe } from 'lucide-react';

interface MarkdownTextProps {
  text: string;
  verifiedUrls: string[];
  onOpenPreview: (url: string) => void;
  onOpenExternal: (url: string) => void;
}

const LOCALHOST_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/.*)?$/i;

function isLocalUrl(url: string): boolean {
  return LOCALHOST_RE.test(url.trim());
}

function UnverifiedLocalBadge({
  url,
  onOpenPreview,
  onOpenExternal,
}: {
  url: string;
  onOpenPreview: (u: string) => void;
  onOpenExternal: (u: string) => void;
}) {
  const [checkState, setCheckState] = useState<'checking' | 'ok' | 'dead'>('checking');

  useEffect(() => {
    let active = true;
    void window.omni.processes.checkUrl(url).then((res) => {
      if (active) setCheckState(res.ok ? 'ok' : 'dead');
    });
    return () => {
      active = false;
    };
  }, [url]);

  return (
    <span
      className="pill-warn"
      data-testid="chat-unverified-link"
      style={{ marginLeft: '6px', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px' }}
    >
      <AlertTriangle size={11} />
      <span>
        unverified link ({checkState === 'checking' ? 'checking…' : checkState === 'ok' ? 'reachable' : 'not listening'})
      </span>
      {checkState === 'ok' && (
        <>
          <button type="button" className="icon-btn" onClick={() => onOpenPreview(url)} title="Open Preview">
            <Globe size={11} />
          </button>
          <button type="button" className="icon-btn" onClick={() => onOpenExternal(url)} title="Open in Browser">
            <ExternalLink size={11} />
          </button>
        </>
      )}
    </span>
  );
}

function renderInline(
  line: string,
  verifiedUrls: string[],
  onOpenPreview: (u: string) => void,
  onOpenExternal: (u: string) => void
): ReactNode[] {
  const tokenRe = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\)|https?:\/\/[^\s<>)]+)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    keyIdx += 1;

    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={`b-${keyIdx}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={`i-${keyIdx}`}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={`c-${keyIdx}`} className="mono inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (m) {
        const label = m[1];
        const url = m[2];
        const local = isLocalUrl(url);
        const verified = verifiedUrls.some((v) => url.startsWith(v));
        nodes.push(
          <span key={`lnk-${keyIdx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
            <a
              href={url}
              onClick={(e) => {
                e.preventDefault();
                if (local) onOpenPreview(url);
                else onOpenExternal(url);
              }}
              style={{ color: 'var(--accent)', textDecoration: 'underline', cursor: 'pointer' }}
            >
              {label}
            </a>
            {local && !verified && (
              <UnverifiedLocalBadge url={url} onOpenPreview={onOpenPreview} onOpenExternal={onOpenExternal} />
            )}
          </span>
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('http://') || token.startsWith('https://')) {
      const url = token.replace(/[.,;:!?]+$/, '');
      const local = isLocalUrl(url);
      const verified = verifiedUrls.some((v) => url.startsWith(v));
      nodes.push(
        <span key={`url-${keyIdx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
          <a
            href={url}
            onClick={(e) => {
              e.preventDefault();
              if (local) onOpenPreview(url);
              else onOpenExternal(url);
            }}
            style={{ color: 'var(--accent)', textDecoration: 'underline', cursor: 'pointer' }}
          >
            {url}
          </a>
          {local && !verified && (
            <UnverifiedLocalBadge url={url} onOpenPreview={onOpenPreview} onOpenExternal={onOpenExternal} />
          )}
        </span>
      );
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="md-code-block" style={{ margin: '8px 0', borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--border-subtle)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 10px', background: 'rgba(255,255,255,0.04)', fontSize: '11px' }}>
        <span className="mono muted">{lang || 'text'}</span>
        <button
          type="button"
          className="icon-btn"
          onClick={() => {
            void navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
        </button>
      </div>
      <pre className="mono" style={{ margin: 0, padding: '10px', overflowX: 'auto', fontSize: '12px', background: 'rgba(0,0,0,0.35)' }}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownText(props: MarkdownTextProps) {
  const lines = props.text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block (stream-safe: if unclosed while streaming, still renders cleanly)
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) i += 1;
      blocks.push(<CodeBlock key={`code-${i}`} lang={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // Markdown table
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:-|]+\|$/.test(lines[i + 1].trim())) {
      const headerCells = line.split('|').slice(1, -1).map((c) => c.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(lines[i].split('|').slice(1, -1).map((c) => c.trim()));
        i += 1;
      }
      blocks.push(
        <table key={`tbl-${i}`} style={{ width: '100%', borderCollapse: 'collapse', margin: '8px 0', fontSize: '12.5px' }}>
          <thead>
            <tr>
              {headerCells.map((h, hi) => (
                <th key={hi} style={{ textAlign: 'left', padding: '6px 8px', borderBottom: '1px solid var(--border-subtle)' }}>
                  {renderInline(h, props.verifiedUrls, props.onOpenPreview, props.onOpenExternal)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, ri) => (
              <tr key={ri}>
                {r.map((c, ci) => (
                  <td key={ci} style={{ padding: '5px 8px', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                    {renderInline(c, props.verifiedUrls, props.onOpenPreview, props.onOpenExternal)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = renderInline(headingMatch[2], props.verifiedUrls, props.onOpenPreview, props.onOpenExternal);
      blocks.push(
        <div key={`h-${i}`} style={{ fontWeight: 600, fontSize: level === 1 ? '16px' : level === 2 ? '14.5px' : '13.5px', margin: '6px 0 2px' }}>
          {content}
        </div>
      );
      i += 1;
      continue;
    }

    // Bullet list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*[-*]\s+/, '');
        items.push(
          <li key={`li-${i}`}>
            {renderInline(itemText, props.verifiedUrls, props.onOpenPreview, props.onOpenExternal)}
          </li>
        );
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} style={{ margin: '4px 0', paddingLeft: '18px' }}>
          {items}
        </ul>
      );
      continue;
    }

    // Numbered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(
          <li key={`oli-${i}`}>
            {renderInline(itemText, props.verifiedUrls, props.onOpenPreview, props.onOpenExternal)}
          </li>
        );
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} style={{ margin: '4px 0', paddingLeft: '20px' }}>
          {items}
        </ol>
      );
      continue;
    }

    if (!line.trim()) {
      blocks.push(<div key={`sp-${i}`} style={{ height: '6px' }} />);
      i += 1;
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} style={{ margin: '2px 0' }}>
        <Fragment>{renderInline(line, props.verifiedUrls, props.onOpenPreview, props.onOpenExternal)}</Fragment>
      </p>
    );
    i += 1;
  }

  return <div className="md-body">{blocks}</div>;
}
