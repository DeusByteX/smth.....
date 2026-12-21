import { redactSecrets, type ProviderKind } from '@omni/engine';
import type {
  FetchedModelItem,
  ModelAccessStatus,
  ProviderKeyDiagnostics,
  ProviderTestResult,
  VerifyAccessProgress,
  VerifyAccessResult,
} from '../shared/desktopTypes';
import {
  classifyModel,
  isChatCapable,
  PREFERRED_CHAT_MODELS,
} from '../shared/modelClassifier';
import {
  buildUrlVariants,
  classifyProviderError,
  diagnoseProviderError,
  inspectKeyShape,
  isAccountUnavailableModelError,
  isDegradedModelError,
  maskSensitiveIds,
  maskUrlQuery,
  normalizeProviderUrl,
  sanitizeApiKeyStrict,
  type RequestAttemptLog,
} from './diagnosis';

export type AuthStyle = 'bearer' | 'x-api-key' | 'api-key' | 'query';
export { sanitizeApiKeyStrict as sanitizeApiKey, inspectKeyShape };

export const DEFAULT_CHAT_TIMEOUT_MS = 45_000;

function getHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

function buildAuthHeaders(
  authStyle: AuthStyle | 'none',
  apiKey: string | undefined,
  kind: ProviderKind,
  orgId?: string,
  customHeaders?: Record<string, string>
): { headers: Record<string, string>; headerUsed: string } {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  let headerUsed = 'none';

  if (kind === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
  }
  if (orgId && kind !== 'anthropic') {
    headers['OpenAI-Organization'] = orgId;
  }
  if (apiKey) {
    if (authStyle === 'bearer') {
      headers['Authorization'] = `Bearer ${apiKey}`;
      headerUsed = 'Authorization: Bearer';
    } else if (authStyle === 'x-api-key') {
      headers['x-api-key'] = apiKey;
      headerUsed = 'x-api-key';
    } else if (authStyle === 'api-key') {
      headers['api-key'] = apiKey;
      headerUsed = 'api-key';
    } else if (authStyle === 'query') {
      headerUsed = 'query:?key=';
    }
  }
  if (customHeaders) {
    for (const [k, v] of Object.entries(customHeaders)) {
      const key = k.trim();
      if (!key || /[\r\n]/.test(key) || /[\r\n]/.test(v)) continue;
      headers[key] = v;
    }
  }
  return { headers, headerUsed };
}

function humanizeModelId(id: string): string {
  const leaf = id.split('/').pop() ?? id;
  return leaf.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function parseModelsResponse(json: unknown): FetchedModelItem[] {
  const itemsById = new Map<string, FetchedModelItem>();
  if (!json || typeof json !== 'object') return [];
  const obj = json as {
    data?: Array<{
      id?: string;
      name?: string;
      display_name?: string;
      type?: string;
      pricing?: { prompt?: string | number; completion?: string | number };
    }>;
    models?: Array<{ id?: string; name?: string; displayName?: string; type?: string }>;
  };

  const add = (rawId: string, rawName?: string, apiType?: string, locked?: boolean) => {
    const id = rawId.trim();
    if (!id) return;
    const { modelType, inferred } = classifyModel(id, apiType);
    itemsById.set(id, {
      id,
      displayName: rawName?.trim() || humanizeModelId(id),
      modelType,
      inferred,
      locked: locked || undefined,
      accessStatus: locked ? 'unavailable' : 'unverified',
      accessSource: locked ? 'metadata' : undefined,
    });
  };

  if (Array.isArray(obj.data)) {
    for (const item of obj.data) {
      if (typeof item?.id === 'string') {
        const pIn = Number(item.pricing?.prompt ?? 0);
        const pOut = Number(item.pricing?.completion ?? 0);
        const locked =
          item.pricing !== undefined &&
          !Number.isNaN(pIn) &&
          !Number.isNaN(pOut) &&
          (pIn > 0 || pOut > 0) &&
          !item.id.includes(':free');
        add(item.id, item.display_name ?? item.name, item.type, locked);
      }
    }
  }
  if (Array.isArray(obj.models)) {
    for (const item of obj.models) {
      const id = item?.id ?? item?.name;
      if (typeof id === 'string') add(id, item.displayName ?? item.name, item.type);
    }
  }
  return Array.from(itemsById.values()).sort((a, b) => a.id.localeCompare(b.id));
}

function buildCandidates(
  fetched: FetchedModelItem[],
  requestedModel: string,
  kind: ProviderKind,
  limit = 5
): string[] {
  const preferred = PREFERRED_CHAT_MODELS[kind.toLowerCase()] ?? [];
  const chatIds = fetched
    .filter((m) => isChatCapable(m.modelType ?? 'chat') && !m.locked)
    .map((m) => m.id);
  const ordered: string[] = [];
  if (requestedModel.trim()) ordered.push(requestedModel.trim());
  for (const pref of preferred) {
    if (chatIds.includes(pref) && !ordered.includes(pref)) ordered.push(pref);
  }
  for (const id of chatIds) {
    if (!ordered.includes(id)) ordered.push(id);
  }
  return ordered.slice(0, limit);
}

function isAbortOrTimeout(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  return e.name === 'AbortError' || /abort|timeout|timed out/i.test(e.message ?? '');
}

async function probeChatModel(input: {
  url: string;
  headers: Record<string, string>;
  model: string;
  timeoutMs: number;
  signal?: AbortSignal;
  secrets: string[];
}): Promise<{
  status?: number;
  accessStatus: ModelAccessStatus;
  body: string;
  contentType: string;
  elapsedMs: number;
  error?: string;
}> {
  const t0 = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  const onParentAbort = () => controller.abort();
  if (input.signal) {
    if (input.signal.aborted) controller.abort();
    else input.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const res = await fetch(input.url, {
      method: 'POST',
      headers: input.headers,
      body: JSON.stringify({
        model: input.model,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'ping' }],
      }),
      signal: controller.signal,
    });
    const elapsedMs = Date.now() - t0;
    const body = await res.text().catch(() => '');
    const contentType = res.headers.get('content-type') ?? '';

    if (res.ok) {
      const isHtml =
        contentType.toLowerCase().includes('text/html') || body.toLowerCase().includes('<html');
      return {
        status: res.status,
        accessStatus: isHtml ? 'unknown' : 'available',
        body,
        contentType,
        elapsedMs,
      };
    }

    const classified = classifyProviderError({
      status: res.status,
      body,
      contentType,
    });
    return {
      status: res.status,
      accessStatus: classified.modelAccessStatus,
      body,
      contentType,
      elapsedMs,
      error: classified.category === 'model_degraded' ? 'Model degraded on provider servers' : undefined,
    };
  } catch (err) {
    const elapsedMs = Date.now() - t0;
    const timedOut = isAbortOrTimeout(err);
    const error = redactSecrets(err instanceof Error ? err.message : String(err), input.secrets);
    return {
      accessStatus: timedOut ? 'slow' : 'unknown',
      body: '',
      contentType: '',
      elapsedMs,
      error: timedOut ? `Timed out after ${input.timeoutMs}ms` : error,
    };
  } finally {
    clearTimeout(timer);
    if (input.signal) input.signal.removeEventListener('abort', onParentAbort);
  }
}

export async function verifyModelsAccess(input: {
  baseUrl: string;
  kind: ProviderKind;
  apiKey?: string;
  orgId?: string;
  customHeaders?: Record<string, string>;
  models: string[];
  cap?: number;
  concurrency?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: VerifyAccessProgress) => void;
}): Promise<VerifyAccessResult> {
  const base = normalizeProviderUrl(input.baseUrl);
  const key = sanitizeApiKeyStrict(input.apiKey);
  const secrets = key ? [key] : [];
  const style: AuthStyle | 'none' = key ? (input.kind === 'anthropic' ? 'x-api-key' : 'bearer') : 'none';
  const { headers } = buildAuthHeaders(style, key, input.kind, input.orgId, input.customHeaders);
  const endpoint = `${base}${input.kind === 'anthropic' ? '/messages' : '/chat/completions'}`;
  const cap = Math.max(1, input.cap ?? 50);
  const concurrency = Math.max(1, Math.min(2, input.concurrency ?? 2));
  const timeoutMs = input.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  const targets = input.models.slice(0, cap);

  const statuses: Record<string, ModelAccessStatus> = {};
  let index = 0;
  let done = 0;
  let cancelled = false;

  const worker = async () => {
    while (index < targets.length) {
      if (input.signal?.aborted) {
        cancelled = true;
        return;
      }
      const modelId = targets[index++];
      const res = await probeChatModel({
        url: endpoint,
        headers,
        model: modelId,
        timeoutMs,
        signal: input.signal,
        secrets,
      });
      if (input.signal?.aborted) {
        cancelled = true;
        return;
      }
      statuses[modelId] = res.accessStatus;
      done += 1;
      input.onProgress?.({
        done,
        total: targets.length,
        currentModel: modelId,
        status: res.accessStatus,
      });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));
  const counts = Object.values(statuses).reduce(
    (acc, st) => {
      if (st === 'available') acc.available += 1;
      else if (st === 'needs-credits') acc.needsCredits += 1;
      else if (st === 'unavailable') acc.unavailable += 1;
      return acc;
    },
    { available: 0, needsCredits: 0, unavailable: 0 }
  );
  const summary = `${counts.available} available, ${counts.needsCredits} need credits, ${counts.unavailable} unavailable`;
  return { cancelled, statuses, summary, checkedAt: Date.now() };
}

export async function testProviderConnection(input: {
  baseUrl: string;
  model: string;
  kind: ProviderKind;
  apiKey?: string;
  orgId?: string;
  customHeaders?: Record<string, string>;
  chatTimeoutMs?: number;
  signal?: AbortSignal;
}): Promise<ProviderTestResult> {
  const started = Date.now();
  const normalizedBase = normalizeProviderUrl(input.baseUrl);
  const urlVariants = buildUrlVariants(normalizedBase);
  const key = sanitizeApiKeyStrict(input.apiKey);
  const secrets = key ? [key] : [];
  const keyShape = inspectKeyShape(key);
  const host = getHost(normalizedBase);
  const chatTimeoutMs = input.chatTimeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
  const attempts: RequestAttemptLog[] = [];
  let attemptNo = 0;

  const authOrder: Array<AuthStyle | 'none'> = key
    ? input.kind === 'anthropic'
      ? ['x-api-key', 'bearer', 'api-key', 'query']
      : ['bearer', 'x-api-key', 'api-key', 'query']
    : ['none'];

  // STEP 1: Probe GET /models
  let modelsOk = false;
  let fetchedItems: FetchedModelItem[] = [];
  let workingBase = normalizedBase;
  let workingAuth: AuthStyle | 'none' = authOrder[0];
  let modelsSummary = 'Not checked';
  let modelsStatus: number | undefined;
  let modelsErrBody = '';

  for (const candidateBase of urlVariants) {
    const modelsUrl = `${candidateBase}/models`;
    const { headers } = buildAuthHeaders(workingAuth, key, input.kind, input.orgId, input.customHeaders);
    attemptNo += 1;
    const t0 = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(modelsUrl, { method: 'GET', headers, signal: controller.signal });
      const text = await res.text().catch(() => '');
      attempts.push({
        attempt: attemptNo,
        method: 'GET',
        url: maskUrlQuery(modelsUrl),
        headerNames: Object.keys(headers),
        status: res.status,
        elapsedMs: Date.now() - t0,
      });
      modelsStatus = res.status;
      modelsErrBody = text;
      if (res.ok) {
        fetchedItems = parseModelsResponse(JSON.parse(text));
        modelsOk = true;
        workingBase = candidateBase;
        modelsSummary = `OK, ${fetchedItems.length} models`;
        break;
      } else if (res.status === 404) {
        modelsSummary = 'Failed (HTTP 404)';
      } else {
        modelsSummary = `Failed (HTTP ${res.status})`;
        break;
      }
    } catch (err) {
      const msg = redactSecrets(err instanceof Error ? err.message : String(err), secrets);
      attempts.push({
        attempt: attemptNo,
        method: 'GET',
        url: maskUrlQuery(modelsUrl),
        headerNames: Object.keys(headers),
        elapsedMs: Date.now() - t0,
        error: msg,
      });
      modelsSummary = `Failed (${msg})`;
      break;
    } finally {
      clearTimeout(timer);
    }
  }

  // STEP 2: If /models succeeded, test up to 5 chat-capable candidates (concurrency 2)
  const endpointPath = input.kind === 'anthropic' ? '/messages' : '/chat/completions';
  const modelStatuses: Record<string, ModelAccessStatus> = {};

  if (modelsOk) {
    const candidates = buildCandidates(fetchedItems, input.model, input.kind, 5);
    const { headers, headerUsed } = buildAuthHeaders(workingAuth, key, input.kind, input.orgId, input.customHeaders);
    const chatUrl = `${workingBase}${endpointPath}`;

    let winner: { model: string; status: number; elapsedMs: number } | null = null;
    let lastBody = '';
    let lastStatus: number | undefined;
    let lastCreditsBody = '';
    let lastCreditsStatus: number | undefined;
    let sawSlow = false;
    let sawUnavailable = false;
    let sawNeedsCredits = false;
    let sawAuthError = false;
    let nextIdx = 0;

    const runWorker = async () => {
      while (nextIdx < candidates.length && !winner && !sawAuthError && !input.signal?.aborted) {
        const candidateModel = candidates[nextIdx++];
        const myAttempt = ++attemptNo;
        const probe = await probeChatModel({
          url: chatUrl,
          headers,
          model: candidateModel,
          timeoutMs: chatTimeoutMs,
          signal: input.signal,
          secrets,
        });
        attempts.push({
          attempt: myAttempt,
          method: 'POST',
          url: maskUrlQuery(chatUrl),
          headerNames: Object.keys(headers),
          status: probe.status,
          elapsedMs: probe.elapsedMs,
          error: probe.error,
        });
        modelStatuses[candidateModel] = probe.accessStatus;
        if (probe.body) lastBody = probe.body;
        if (probe.status) lastStatus = probe.status;

        if (probe.accessStatus === 'available') {
          winner = { model: candidateModel, status: probe.status ?? 200, elapsedMs: probe.elapsedMs };
          return;
        }
        if (probe.status === 401) {
          sawAuthError = true;
          return;
        }
        if (probe.accessStatus === 'slow') sawSlow = true;
        if (probe.accessStatus === 'needs-credits') {
          sawNeedsCredits = true;
          lastCreditsBody = probe.body;
          lastCreditsStatus = probe.status;
        }
        if (probe.accessStatus === 'unavailable') sawUnavailable = true;
      }
    };

    await Promise.all(Array.from({ length: Math.min(2, candidates.length) }, () => runWorker()));

    if (winner) {
      const w = winner as { model: string; status: number; elapsedMs: number };
      const switched = w.model !== input.model ? w.model : undefined;
      const adjusted = workingBase !== normalizedBase ? workingBase : undefined;
      return {
        ok: true,
        authStyleUsed: workingAuth,
        adjustedBaseUrl: adjusted,
        switchedDefaultModel: switched,
        modelStatuses,
        steps: {
          models: { ok: true, count: fetchedItems.length, summary: modelsSummary },
          chat: {
            ok: true,
            model: w.model,
            summary: switched
              ? `OK (switched from ${input.model}, ${w.elapsedMs}ms)`
              : `OK (${w.elapsedMs}ms)`,
          },
        },
        attempts,
        message: switched
          ? `Connected using ${w.model} (${input.model} was not enabled for your account).`
          : `Connected via ${workingAuth} auth (HTTP ${w.status}) in ${Date.now() - started}ms`,
        diagnostics: { ...keyShape, headerUsed, baseUrlHost: host, status: w.status },
        latencyMs: Date.now() - started,
      };
    }

    const safeRaw = maskSensitiveIds(redactSecrets(lastBody.slice(0, 600), secrets));

    if (sawAuthError) {
      const diag = diagnoseProviderError({
        status: lastStatus,
        body: lastBody,
        attempts,
      });
      return {
        ok: false,
        cause: diag.cause,
        modelStatuses,
        steps: {
          models: { ok: true, count: fetchedItems.length, summary: modelsSummary },
          chat: { ok: false, model: input.model, summary: `failed, HTTP ${lastStatus ?? 'err'}` },
        },
        message: diag.message,
        suggestion: diag.suggestion,
        attempts,
        rawDetails: safeRaw,
        diagnostics: { ...keyShape, headerUsed, baseUrlHost: host, status: lastStatus },
        latencyMs: Date.now() - started,
      };
    }

    if (sawNeedsCredits && !sawUnavailable) {
      const classified = classifyProviderError({
        status: lastCreditsStatus ?? lastStatus,
        body: lastCreditsBody || lastBody,
        providerId: input.kind,
      });
      return {
        ok: true,
        cause: 'no_credits',
        modelStatuses,
        billingUrl: classified.billingUrl,
        steps: {
          models: { ok: true, count: fetchedItems.length, summary: modelsSummary },
          chat: { ok: false, model: input.model, summary: 'needs credits' },
        },
        message: `Connected. ${fetchedItems.length} models fetched. ${classified.message}`,
        suggestion: classified.suggestion,
        attempts,
        rawDetails: safeRaw,
        diagnostics: { ...keyShape, headerUsed, baseUrlHost: host, status: lastStatus },
        latencyMs: Date.now() - started,
      };
    }

    if (sawSlow && !sawUnavailable) {
      return {
        ok: false,
        cause: 'timeout',
        modelStatuses,
        steps: {
          models: { ok: true, count: fetchedItems.length, summary: modelsSummary },
          chat: { ok: false, model: input.model, summary: 'slow or queued (timed out)' },
        },
        message: 'Key works, but models were slow to respond; try again or pick another model.',
        suggestion: 'Increase the chat timeout under Advanced or retry in a moment.',
        attempts,
        rawDetails: safeRaw,
        diagnostics: { ...keyShape, headerUsed, baseUrlHost: host, status: lastStatus },
        latencyMs: Date.now() - started,
      };
    }

    if (sawSlow) {
      return {
        ok: false,
        cause: 'timeout',
        modelStatuses,
        steps: {
          models: { ok: true, count: fetchedItems.length, summary: modelsSummary },
          chat: { ok: false, model: input.model, summary: 'some unavailable, others slow' },
        },
        message: 'Key works, but tested models were either unavailable or slow; try again.',
        suggestion: 'Run Verify access to scan the full list and find enabled chat models.',
        attempts,
        rawDetails: safeRaw,
        diagnostics: { ...keyShape, headerUsed, baseUrlHost: host, status: lastStatus },
        latencyMs: Date.now() - started,
      };
    }

    return {
      ok: false,
      cause: 'account-model-unavailable',
      category: 'model',
      modelStatuses,
      steps: {
        models: { ok: true, count: fetchedItems.length, summary: modelsSummary },
        chat: { ok: false, model: input.model, summary: 'not enabled for your account' },
      },
      message: 'Your key works, but none of the tested models are enabled for your account. Run Verify access to scan the full list or check your account at the provider.',
      suggestion: 'Click Verify access to find which models are enabled on your account.',
      attempts,
      rawDetails: safeRaw,
      diagnostics: { ...keyShape, headerUsed, baseUrlHost: host, status: lastStatus },
      latencyMs: Date.now() - started,
    };
  }

  // /models failed — fallback across URL variants and auth styles (retrying once on 502/503/504/408)
  let lastFallbackStatus: number | undefined;
  let lastFallbackBody = '';
  let lastFallbackContentType = '';
  let lastFallbackHeader = 'none';
  let lastFallbackError: string | undefined;
  let lastFallbackAccess: ModelAccessStatus = 'unknown';

  for (const candidateBase of urlVariants) {
    for (const style of authOrder) {
      const baseEndpoint = `${candidateBase}${endpointPath}`;
      const rawUrl =
        style === 'query' && key
          ? `${baseEndpoint}?key=${encodeURIComponent(key)}`
          : baseEndpoint;
      const { headers, headerUsed } = buildAuthHeaders(style, key, input.kind, input.orgId, input.customHeaders);
      lastFallbackHeader = headerUsed;

      let direct = await probeChatModel({
        url: rawUrl,
        headers,
        model: input.model,
        timeoutMs: chatTimeoutMs,
        signal: input.signal,
        secrets,
      });
      attempts.push({
        attempt: ++attemptNo,
        method: 'POST',
        url: maskUrlQuery(rawUrl),
        headerNames: Object.keys(headers),
        status: direct.status,
        elapsedMs: direct.elapsedMs,
        error: direct.error,
      });

      // Retry once on transient errors (408, 502, 503, 504)
      if (direct.status === 408 || direct.status === 502 || direct.status === 503 || direct.status === 504) {
        direct = await probeChatModel({
          url: rawUrl,
          headers,
          model: input.model,
          timeoutMs: chatTimeoutMs,
          signal: input.signal,
          secrets,
        });
        attempts.push({
          attempt: ++attemptNo,
          method: 'POST',
          url: maskUrlQuery(rawUrl),
          headerNames: Object.keys(headers),
          status: direct.status,
          elapsedMs: direct.elapsedMs,
          error: direct.error,
        });
      }

      lastFallbackStatus = direct.status;
      lastFallbackBody = direct.body;
      lastFallbackContentType = direct.contentType;
      lastFallbackError = direct.error;
      lastFallbackAccess = direct.accessStatus;

      if (direct.accessStatus === 'available') {
        const adjusted = candidateBase !== normalizedBase ? candidateBase : undefined;
        return {
          ok: true,
          authStyleUsed: style,
          adjustedBaseUrl: adjusted,
          modelStatuses: { [input.model]: 'available' },
          steps: {
            models: { ok: false, count: 0, summary: modelsSummary },
            chat: { ok: true, model: input.model, summary: `OK (${direct.elapsedMs}ms)` },
          },
          attempts,
          message: `Connected via ${style} auth (HTTP ${direct.status ?? 200})${adjusted ? ` (using ${adjusted})` : ''}`,
          diagnostics: { ...keyShape, headerUsed, baseUrlHost: host, status: direct.status },
          latencyMs: Date.now() - started,
        };
      }

      if (direct.status === 404) break; // Try next URL variant
      if (direct.status !== 401 && direct.status !== 403) break;
    }
    if (lastFallbackError) break;
    if (lastFallbackStatus !== 404) break;
  }

  const diag = diagnoseProviderError({
    status: lastFallbackStatus ?? modelsStatus,
    body: lastFallbackBody || modelsErrBody,
    contentType: lastFallbackContentType,
    networkError: lastFallbackError,
    attempts,
  });

  const diagnostics: ProviderKeyDiagnostics = {
    ...keyShape,
    headerUsed: lastFallbackHeader,
    baseUrlHost: host,
    status: lastFallbackStatus ?? modelsStatus,
  };

  return {
    ok: false,
    cause: diag.cause,
    modelStatuses: { [input.model]: lastFallbackAccess },
    steps: {
      models: { ok: false, count: 0, summary: modelsSummary },
      chat: { ok: false, model: input.model, summary: lastFallbackError ?? `failed, HTTP ${lastFallbackStatus ?? 'err'}` },
    },
    message: diag.message,
    suggestion: diag.suggestion,
    attempts,
    rawDetails: maskSensitiveIds(redactSecrets((lastFallbackError ?? lastFallbackBody ?? modelsErrBody).slice(0, 600), secrets)),
    diagnostics,
    latencyMs: Date.now() - started,
  };
}

export async function fetchProviderModels(input: {
  baseUrl: string;
  kind: ProviderKind;
  apiKey?: string;
  orgId?: string;
  customHeaders?: Record<string, string>;
}): Promise<{ ok: boolean; models: string[]; items: FetchedModelItem[]; error?: string }> {
  const base = normalizeProviderUrl(input.baseUrl);
  const key = sanitizeApiKeyStrict(input.apiKey);
  const secrets = key ? [key] : [];
  const style: AuthStyle | 'none' = key
    ? input.kind === 'anthropic'
      ? 'x-api-key'
      : 'bearer'
    : 'none';
  const { headers } = buildAuthHeaders(style, key, input.kind, input.orgId, input.customHeaders);

  const itemsById = new Map<string, FetchedModelItem>();
  let cursor: string | undefined;
  let pagesFetched = 0;
  const maxPages = 25;

  try {
    while (pagesFetched < maxPages) {
      pagesFetched += 1;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      let res: Response;
      try {
        const url = cursor
          ? `${base}/models?after=${encodeURIComponent(cursor)}`
          : `${base}/models`;
        res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const diag = diagnoseProviderError({
          status: res.status,
          body: text,
          contentType: res.headers.get('content-type') ?? '',
          attempts: [],
        });
        return {
          ok: false,
          models: [],
          items: [],
          error: redactSecrets(`${diag.message} ${diag.suggestion}`, secrets),
        };
      }

      const json = (await res.json()) as {
        has_more?: boolean;
        last_id?: string;
        next_page_token?: string;
      };
      for (const item of parseModelsResponse(json)) {
        itemsById.set(item.id, item);
      }

      const nextCursor = json.has_more ? json.last_id ?? json.next_page_token : undefined;
      if (!nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
    }

    const items = Array.from(itemsById.values()).sort((a, b) => a.id.localeCompare(b.id));
    return { ok: true, models: items.map((m) => m.id), items };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const diag = diagnoseProviderError({ networkError: raw, attempts: [] });
    return {
      ok: false,
      models: [],
      items: [],
      error: redactSecrets(`${diag.message} ${diag.suggestion}`, secrets),
    };
  }
}
