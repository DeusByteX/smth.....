import { redactSecrets } from '@omni/engine';
import type { RegistryAuthStyle, RegistryProtocol } from '../shared/registrySchema';

export interface AutoDetectAttempt {
  protocol: RegistryProtocol;
  authStyle: RegistryAuthStyle;
  url: string;
  status?: number;
  outcome: 'ok' | 'auth-error' | 'not-found' | 'rate-limited' | 'bad-request' | 'error';
  message: string;
}

export interface AutoDetectResult {
  ok: boolean;
  normalizedBaseUrl: string;
  protocol?: RegistryProtocol;
  authStyle?: RegistryAuthStyle;
  extraHeaders?: Record<string, string>;
  modelsFound: number;
  sampleModels: string[];
  diagnosis: string;
  suggestion?: string;
  attempts: AutoDetectAttempt[];
  details?: string;
}

export interface ParsedSnippet {
  baseUrl?: string;
  apiKey?: string;
  authStyle?: RegistryAuthStyle;
  model?: string;
  headers: Record<string, string>;
}

const SUFFIXES_TO_STRIP = [
  /\/v1\/chat\/completions\/?$/i,
  /\/chat\/completions\/?$/i,
  /\/v1\/messages\/?$/i,
  /\/messages\/?$/i,
  /\/v1\/models\/?$/i,
  /\/models\/?$/i,
  /\/api\/tags\/?$/i,
];

export function normalizeBaseUrl(raw: string): { ok: true; url: string; stripped: boolean } | { ok: false; error: string } {
  let text = raw.trim();
  if (!text) return { ok: false, error: 'Base URL is required.' };
  if (!/^https?:\/\//i.test(text)) {
    text = `https://${text}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return { ok: false, error: 'Enter a valid http:// or https:// URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are supported.' };
  }

  let pathname = parsed.pathname.replace(/\/+$/, '');
  let stripped = false;
  for (const rx of SUFFIXES_TO_STRIP) {
    if (rx.test(pathname)) {
      const keepV1 = /^\/v1\//i.test(pathname.match(rx)?.[0] ?? '');
      pathname = pathname.replace(rx, keepV1 ? '/v1' : '');
      stripped = true;
      break;
    }
  }
  pathname = pathname.replace(/\/+$/, '');
  return {
    ok: true,
    url: `${parsed.origin}${pathname}`,
    stripped,
  };
}

export function parseProviderSnippet(raw: string): ParsedSnippet {
  const text = raw.trim();
  const headers: Record<string, string> = {};
  let baseUrl: string | undefined;
  let apiKey: string | undefined;
  let authStyle: RegistryAuthStyle | undefined;
  let model: string | undefined;

  if (!text) return { headers };

  // JSON snippet mode
  if (text.startsWith('{')) {
    try {
      const obj = JSON.parse(text) as Record<string, unknown>;
      const rawUrl = obj.baseUrl ?? obj.base_url ?? obj.url ?? obj.endpoint;
      if (typeof rawUrl === 'string') {
        const norm = normalizeBaseUrl(rawUrl);
        if (norm.ok) baseUrl = norm.url;
      }
      const rawKey = obj.apiKey ?? obj.api_key ?? obj.key ?? obj.token;
      if (typeof rawKey === 'string' && rawKey.trim()) {
        apiKey = rawKey.trim();
      }
      if (typeof obj.model === 'string' && obj.model.trim()) {
        model = obj.model.trim();
      }
      if (obj.headers && typeof obj.headers === 'object' && !Array.isArray(obj.headers)) {
        for (const [k, v] of Object.entries(obj.headers as Record<string, unknown>)) {
          if (typeof v === 'string') headers[k] = v;
        }
      }
      return { baseUrl, apiKey, authStyle, model, headers };
    } catch {
      // Fall through to curl regex extraction
    }
  }

  // curl command extraction
  const urlMatch = text.match(/https?:\/\/[^\s'"\\]+/i);
  if (urlMatch) {
    const norm = normalizeBaseUrl(urlMatch[0]);
    if (norm.ok) baseUrl = norm.url;
  }

  const headerRegex = /(?:-H|--header)\s+['"]([^'"]+)['"]/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headerRegex.exec(text)) !== null) {
    const line = hMatch[1];
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const hName = line.slice(0, colon).trim();
    const hVal = line.slice(colon + 1).trim();
    const lower = hName.toLowerCase();
    if (lower === 'authorization' && /^bearer\s+/i.test(hVal)) {
      apiKey = hVal.replace(/^bearer\s+/i, '').trim();
      authStyle = 'bearer';
    } else if (lower === 'x-api-key') {
      apiKey = hVal;
      authStyle = 'x-api-key';
    } else if (lower === 'api-key') {
      apiKey = hVal;
      authStyle = 'api-key';
    } else if (lower !== 'content-type') {
      headers[hName] = hVal;
    }
  }

  const modelMatch = text.match(/"model"\s*:\s*"([^"]+)"/);
  if (modelMatch) model = modelMatch[1].trim();

  return { baseUrl, apiKey, authStyle, model, headers };
}

function makeAuthHeaders(
  authStyle: RegistryAuthStyle,
  apiKey: string | undefined,
  extraHeaders?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) {
    if (authStyle === 'bearer') headers['Authorization'] = `Bearer ${apiKey}`;
    else if (authStyle === 'x-api-key') headers['x-api-key'] = apiKey;
    else if (authStyle === 'api-key') headers['api-key'] = apiKey;
  }
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (k.trim() && !/[\r\n]/.test(k) && !/[\r\n]/.test(v)) {
        headers[k.trim()] = v;
      }
    }
  }
  return headers;
}

function extractModels(json: unknown): string[] {
  if (!json || typeof json !== 'object') return [];
  const obj = json as Record<string, unknown>;
  const out = new Set<string>();
  const add = (item: unknown) => {
    if (!item || typeof item !== 'object') return;
    const rec = item as Record<string, unknown>;
    const raw = rec.id ?? rec.name;
    if (typeof raw === 'string' && raw.trim()) out.add(raw.trim());
  };
  if (Array.isArray(obj.data)) obj.data.forEach(add);
  if (Array.isArray(obj.models)) obj.models.forEach(add);
  return Array.from(out);
}

async function probeOnce(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<{ status?: number; body: string; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    const body = await res.text().catch(() => '');
    return { status: res.status, body };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { body: '', error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function probeWithSafeRetry(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<{ status?: number; body: string; error?: string }> {
  const first = await probeOnce(url, headers, timeoutMs);
  // Never retry HTTP 400 or 401
  if (first.status === 400 || first.status === 401 || first.status === 403 || first.status === 404 || first.status === 200) {
    return first;
  }
  // Retry once on transient errors (network, 408, 429, 5xx)
  const isTransient = !first.status || first.status === 408 || first.status === 429 || first.status >= 500;
  if (isTransient) {
    return probeOnce(url, headers, timeoutMs);
  }
  return first;
}

export async function autoDetectProvider(input: {
  baseUrl: string;
  apiKey?: string;
  extraHeaders?: Record<string, string>;
  timeoutMs?: number;
}): Promise<AutoDetectResult> {
  const norm = normalizeBaseUrl(input.baseUrl);
  if (!norm.ok) {
    return {
      ok: false,
      normalizedBaseUrl: input.baseUrl.trim(),
      modelsFound: 0,
      sampleModels: [],
      diagnosis: norm.error,
      suggestion: 'Enter a full URL starting with https:// or http://.',
      attempts: [],
    };
  }

  const base = norm.url;
  const apiKey = input.apiKey?.trim() || undefined;
  const secrets = apiKey ? [apiKey] : [];
  const timeoutMs = input.timeoutMs ?? 6000;
  const attempts: AutoDetectAttempt[] = [];
  const hasV1 = /\/v1(?:beta)?$/i.test(base);
  const altV1Base = hasV1 ? base : `${base}/v1`;
  const rootNoV1 = base.replace(/\/v1$/i, '');

  const probes: Array<{
    protocol: RegistryProtocol;
    authStyle: RegistryAuthStyle;
    url: string;
    resolvedBase: string;
    headers: Record<string, string>;
    extraHeaders?: Record<string, string>;
  }> = [
    // OpenAI-compatible probes
    {
      protocol: 'openai',
      authStyle: apiKey ? 'bearer' : 'none',
      url: `${base}/models`,
      resolvedBase: base,
      headers: makeAuthHeaders(apiKey ? 'bearer' : 'none', apiKey, input.extraHeaders),
    },
    ...(!hasV1
      ? [
          {
            protocol: 'openai' as const,
            authStyle: (apiKey ? 'bearer' : 'none') as RegistryAuthStyle,
            url: `${altV1Base}/models`,
            resolvedBase: altV1Base,
            headers: makeAuthHeaders(apiKey ? 'bearer' : 'none', apiKey, input.extraHeaders),
          },
        ]
      : []),
    // Anthropic-style probe
    {
      protocol: 'anthropic',
      authStyle: 'x-api-key',
      url: `${base}/models`,
      resolvedBase: base,
      headers: makeAuthHeaders('x-api-key', apiKey, {
        'anthropic-version': '2023-06-01',
        ...(input.extraHeaders ?? {}),
      }),
      extraHeaders: { 'anthropic-version': '2023-06-01' },
    },
    // Azure-style api-key header probe
    ...(apiKey
      ? [
          {
            protocol: 'openai' as const,
            authStyle: 'api-key' as const,
            url: `${base}/models`,
            resolvedBase: base,
            headers: makeAuthHeaders('api-key', apiKey, input.extraHeaders),
          },
        ]
      : []),
    // Gemini query-param probe
    ...(apiKey
      ? [
          {
            protocol: 'gemini' as const,
            authStyle: 'query' as const,
            url: `${base}/models?key=${encodeURIComponent(apiKey)}`,
            resolvedBase: base,
            headers: makeAuthHeaders('query', undefined, input.extraHeaders),
          },
        ]
      : []),
    // Ollama native probe
    {
      protocol: 'ollama',
      authStyle: 'none',
      url: `${rootNoV1}/api/tags`,
      resolvedBase: base,
      headers: makeAuthHeaders('none', undefined, input.extraHeaders),
    },
  ];

  let sawAuthError = false;
  let sawNetworkError = false;
  let rawDetails: string[] = [];

  for (const probe of probes) {
    const res = await probeWithSafeRetry(probe.url, probe.headers, timeoutMs);
    const safeUrl = redactSecrets(probe.url, secrets);

    if (res.status === 200) {
      let models: string[] = [];
      try {
        models = extractModels(JSON.parse(res.body));
      } catch {
        // Response was 200 but not JSON list — keep checking next probe
        attempts.push({
          protocol: probe.protocol,
          authStyle: probe.authStyle,
          url: safeUrl,
          status: 200,
          outcome: 'error',
          message: 'Returned HTTP 200 but response was not a JSON models list.',
        });
        continue;
      }

      attempts.push({
        protocol: probe.protocol,
        authStyle: probe.authStyle,
        url: safeUrl,
        status: 200,
        outcome: 'ok',
        message: `Detected ${models.length} model(s).`,
      });
      return {
        ok: true,
        normalizedBaseUrl: probe.resolvedBase,
        protocol: probe.protocol,
        authStyle: probe.authStyle,
        extraHeaders: probe.extraHeaders,
        modelsFound: models.length,
        sampleModels: models.slice(0, 12),
        diagnosis: `Connected using ${probe.protocol} protocol (${probe.authStyle} auth). Found ${models.length} model${models.length === 1 ? '' : 's'}.`,
        attempts,
      };
    }

    if (res.status === 401 || res.status === 403) {
      sawAuthError = true;
      attempts.push({
        protocol: probe.protocol,
        authStyle: probe.authStyle,
        url: safeUrl,
        status: res.status,
        outcome: 'auth-error',
        message: `Rejected credentials (HTTP ${res.status}).`,
      });
      rawDetails.push(`${safeUrl} -> HTTP ${res.status}: ${redactSecrets(res.body.slice(0, 200), secrets)}`);
    } else if (res.status === 404) {
      attempts.push({
        protocol: probe.protocol,
        authStyle: probe.authStyle,
        url: safeUrl,
        status: 404,
        outcome: 'not-found',
        message: 'Models endpoint not found (HTTP 404).',
      });
      rawDetails.push(`${safeUrl} -> HTTP 404`);
    } else if (res.status === 429) {
      attempts.push({
        protocol: probe.protocol,
        authStyle: probe.authStyle,
        url: safeUrl,
        status: 429,
        outcome: 'rate-limited',
        message: 'Rate limited (HTTP 429).',
      });
    } else if (res.status === 400) {
      attempts.push({
        protocol: probe.protocol,
        authStyle: probe.authStyle,
        url: safeUrl,
        status: 400,
        outcome: 'bad-request',
        message: 'Bad request (HTTP 400).',
      });
      rawDetails.push(`${safeUrl} -> HTTP 400: ${redactSecrets(res.body.slice(0, 200), secrets)}`);
    } else {
      sawNetworkError = true;
      attempts.push({
        protocol: probe.protocol,
        authStyle: probe.authStyle,
        url: safeUrl,
        status: res.status,
        outcome: 'error',
        message: redactSecrets(res.error ?? `HTTP ${res.status}`, secrets),
      });
      rawDetails.push(`${safeUrl} -> ${redactSecrets(res.error ?? `HTTP ${res.status}`, secrets)}`);
    }
  }

  let diagnosis = 'Could not automatically detect the protocol at this URL.';
  let suggestion = 'Open Advanced settings to choose the protocol, auth style, and model ID manually.';

  if (sawAuthError) {
    diagnosis = 'This URL answered, but rejected the API key or auth header.';
    suggestion = 'Check your API key, or switch the auth style under Advanced settings.';
  } else if (sawNetworkError) {
    diagnosis = 'Could not reach the server at this URL.';
    suggestion = 'Verify the server is running and the host/port are spelled correctly.';
  }

  return {
    ok: false,
    normalizedBaseUrl: base,
    modelsFound: 0,
    sampleModels: [],
    diagnosis,
    suggestion,
    attempts,
    details: redactSecrets(rawDetails.join('\n'), secrets),
  };
}
