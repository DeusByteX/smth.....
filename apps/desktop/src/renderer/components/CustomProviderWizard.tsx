import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Sparkles,
  Terminal,
  Wand2,
  XCircle,
} from 'lucide-react';
import type { AutoDetectResult, ParsedSnippet } from '../../main/autoDetect';
import type { RegistryAuthStyle, RegistryProtocol } from '../../shared/registrySchema';

interface CustomProviderWizardProps {
  onAutoDetect: (input: {
    baseUrl: string;
    apiKey?: string;
    extraHeaders?: Record<string, string>;
  }) => Promise<AutoDetectResult>;
  onParseSnippet: (rawText: string) => Promise<ParsedSnippet>;
  onSaveDetected: (input: {
    name: string;
    baseUrl: string;
    protocol: RegistryProtocol;
    authStyle: RegistryAuthStyle;
    apiKey?: string;
    model: string;
    extraHeaders?: Record<string, string>;
  }) => Promise<void>;
}

export function CustomProviderWizard(props: CustomProviderWizardProps) {
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [name, setName] = useState('');
  const [snippet, setSnippet] = useState('');
  const [showSnippet, setShowSnippet] = useState(false);

  const [detecting, setDetecting] = useState(false);
  const [result, setResult] = useState<AutoDetectResult | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [manualProtocol, setManualProtocol] = useState<RegistryProtocol>('openai');
  const [manualAuth, setManualAuth] = useState<RegistryAuthStyle>('bearer');
  const [manualModel, setManualModel] = useState('');
  const [manualHeaders, setManualHeaders] = useState('');
  const [saveMessage, setSaveMessage] = useState<{ ok: boolean; message: string } | null>(null);

  const handleParseSnippet = async () => {
    if (!snippet.trim()) return;
    const parsed = await props.onParseSnippet(snippet);
    if (parsed.baseUrl) setBaseUrl(parsed.baseUrl);
    if (parsed.apiKey) setApiKey(parsed.apiKey);
    if (parsed.authStyle) setManualAuth(parsed.authStyle);
    if (parsed.model) setManualModel(parsed.model);
    if (Object.keys(parsed.headers).length > 0) {
      setManualHeaders(JSON.stringify(parsed.headers, null, 2));
    }
    setShowSnippet(false);
  };

  const handleAutoDetect = async () => {
    if (!baseUrl.trim()) {
      setSaveMessage({ ok: false, message: 'Enter a base URL first.' });
      return;
    }
    setDetecting(true);
    setResult(null);
    setSaveMessage(null);
    try {
      let extraHeaders: Record<string, string> | undefined;
      if (manualHeaders.trim()) {
        try {
          extraHeaders = JSON.parse(manualHeaders) as Record<string, string>;
        } catch {
          setSaveMessage({ ok: false, message: 'Custom headers must be valid JSON.' });
          setDetecting(false);
          return;
        }
      }

      const res = await props.onAutoDetect({
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        extraHeaders,
      });
      setResult(res);
      setBaseUrl(res.normalizedBaseUrl);
      if (res.ok) {
        if (res.protocol) setManualProtocol(res.protocol);
        if (res.authStyle) setManualAuth(res.authStyle);
        if (res.sampleModels[0] && !manualModel) setManualModel(res.sampleModels[0]);
        if (res.extraHeaders) setManualHeaders(JSON.stringify(res.extraHeaders, null, 2));
        if (!name.trim()) {
          try {
            setName(new URL(res.normalizedBaseUrl).hostname);
          } catch {
            setName('Custom Provider');
          }
        }
      }
    } finally {
      setDetecting(false);
    }
  };

  const handleSave = async () => {
    const cleanUrl = baseUrl.trim();
    const cleanModel = manualModel.trim() || result?.sampleModels[0] || 'default';
    if (!cleanUrl) {
      setSaveMessage({ ok: false, message: 'Base URL is required.' });
      return;
    }
    let extraHeaders: Record<string, string> | undefined;
    if (manualHeaders.trim()) {
      try {
        extraHeaders = JSON.parse(manualHeaders) as Record<string, string>;
      } catch {
        setSaveMessage({ ok: false, message: 'Custom headers must be valid JSON.' });
        return;
      }
    }
    await props.onSaveDetected({
      name: name.trim() || 'Custom Provider',
      baseUrl: cleanUrl,
      protocol: result?.ok && result.protocol ? result.protocol : manualProtocol,
      authStyle: result?.ok && result.authStyle ? result.authStyle : manualAuth,
      apiKey: apiKey.trim() || undefined,
      model: cleanModel,
      extraHeaders,
    });
    setSaveMessage({
      ok: true,
      message: result?.ok
        ? 'Provider saved and connected.'
        : 'Provider saved (marked Not connected until a connection test succeeds).',
    });
  };

  const handleCopyDetails = async () => {
    if (!result?.details) return;
    await navigator.clipboard.writeText(result.details);
  };

  return (
    <div className="wizard-wrap" data-testid="custom-wizard">
      <div className="wizard-intro">
        <div>
          <h3>Connect Any Third-Party Provider</h3>
          <p className="muted">
            Enter just a base URL and API key. Omni-Code normalizes the URL, probes OpenAI, Anthropic, Gemini, and Ollama endpoints, and detects the auth style automatically.
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setShowSnippet((v) => !v)}
          data-testid="wizard-snippet-toggle"
        >
          <Terminal size={13} />
          <span>Paste curl / JSON</span>
        </button>
      </div>

      {showSnippet && (
        <div className="snippet-box">
          <textarea
            rows={4}
            className="mono"
            placeholder={'curl https://api.example.com/v1/chat/completions -H "Authorization: Bearer sk-..." -d \'{"model":"my-model"}\''}
            value={snippet}
            onChange={(e) => setSnippet(e.target.value)}
            data-testid="wizard-snippet-input"
          />
          <div className="form-actions">
            <span className="muted" style={{ fontSize: '11.5px' }}>
              Extracts URL, headers, auth style, and model locally. Secrets are never logged.
            </span>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleParseSnippet()}
              data-testid="wizard-snippet-parse"
            >
              Extract fields
            </button>
          </div>
        </div>
      )}

      <div className="settings-grid">
        <div className="field">
          <label htmlFor="wiz-url">Base URL</label>
          <input
            id="wiz-url"
            type="text"
            className="mono"
            placeholder="https://api.example.com/v1"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            data-testid="wizard-url-input"
          />
        </div>

        <div className="field">
          <label htmlFor="wiz-key">API key (optional for local servers)</label>
          <input
            id="wiz-key"
            type="password"
            className="mono"
            placeholder="sk-…"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            data-testid="wizard-key-input"
          />
        </div>
      </div>

      <div className="form-actions">
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setShowAdvanced((v) => !v)}
          data-testid="wizard-advanced-toggle"
        >
          {showAdvanced ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span>Advanced</span>
        </button>

        <button
          type="button"
          className="btn-primary"
          disabled={detecting}
          onClick={() => void handleAutoDetect()}
          data-testid="wizard-autodetect-btn"
        >
          <Wand2 size={14} />
          <span>{detecting ? 'Detecting…' : 'Auto-detect'}</span>
        </button>
      </div>

      {result && (
        <div
          className={`diagnosis-card ${result.ok ? 'ok' : 'err'}`}
          role="status"
          data-testid="wizard-diagnosis"
        >
          <div className="diagnosis-header">
            {result.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
            <strong>{result.ok ? 'Connected' : 'Not connected'}</strong>
          </div>
          <p className="diagnosis-text">{result.diagnosis}</p>
          {!result.ok && result.suggestion && (
            <div className="diagnosis-suggestion">
              <AlertTriangle size={13} />
              <span><strong>Suggested fix:</strong> {result.suggestion}</span>
            </div>
          )}

          <div className="attempts-list mono">
            {result.attempts.map((a, i) => (
              <div key={`${a.url}-${i}`} className="attempt-row">
                <span className={a.outcome === 'ok' ? 'ok-text' : 'muted'}>
                  {a.protocol}/{a.authStyle}
                </span>
                <span className="muted">{a.message}</span>
              </div>
            ))}
          </div>

          {result.details && (
            <div className="details-wrap">
              <button
                type="button"
                className="link-btn"
                onClick={() => setShowDetails((v) => !v)}
              >
                {showDetails ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                <span>Details</span>
              </button>
              {showDetails && (
                <div className="details-box">
                  <button
                    type="button"
                    className="icon-btn details-copy"
                    title="Copy details"
                    onClick={() => void handleCopyDetails()}
                  >
                    <Copy size={12} />
                  </button>
                  <pre className="mono">{result.details}</pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {showAdvanced && (
        <div className="advanced-box" data-testid="wizard-advanced-panel">
          <div className="settings-grid">
            <div className="field">
              <label htmlFor="wiz-name">Display name</label>
              <input
                id="wiz-name"
                type="text"
                placeholder="My Provider"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="wiz-model">Default model ID</label>
              <input
                id="wiz-model"
                type="text"
                className="mono"
                placeholder="e.g. gpt-4o-mini"
                value={manualModel}
                onChange={(e) => setManualModel(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="wiz-proto">Protocol</label>
              <select
                id="wiz-proto"
                value={manualProtocol}
                onChange={(e) => setManualProtocol(e.target.value as RegistryProtocol)}
              >
                <option value="openai">OpenAI-compatible</option>
                <option value="anthropic">Anthropic Messages</option>
                <option value="gemini">Google Gemini</option>
                <option value="ollama">Ollama native</option>
                <option value="azure">Azure OpenAI</option>
                <option value="bedrock">AWS Bedrock</option>
                <option value="custom">Custom HTTP</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="wiz-auth">Auth style</label>
              <select
                id="wiz-auth"
                value={manualAuth}
                onChange={(e) => setManualAuth(e.target.value as RegistryAuthStyle)}
              >
                <option value="bearer">Authorization: Bearer</option>
                <option value="x-api-key">x-api-key header</option>
                <option value="api-key">api-key header</option>
                <option value="query">Query param (?key=)</option>
                <option value="none">None</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="wiz-headers">Extra headers (JSON, optional)</label>
            <textarea
              id="wiz-headers"
              rows={2}
              className="mono"
              placeholder='{"X-Custom-Header": "value"}'
              value={manualHeaders}
              onChange={(e) => setManualHeaders(e.target.value)}
            />
          </div>
        </div>
      )}

      {saveMessage && (
        <div className={`feedback-banner ${saveMessage.ok ? 'ok' : 'err'}`} role="status">
          {saveMessage.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
          <span>{saveMessage.message}</span>
        </div>
      )}

      <div className="form-actions">
        <span className="muted" style={{ fontSize: '12px' }}>
          <Sparkles size={12} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
          API keys are encrypted locally via OS keychain.
        </span>
        <button
          type="button"
          className="btn-primary"
          disabled={!baseUrl.trim()}
          onClick={() => void handleSave()}
          data-testid="wizard-save-btn"
        >
          Save provider
        </button>
      </div>
    </div>
  );
}
